# 专用语音服务（ASR / TTS）接入技术设计

> 对应需求：[requirements.md](requirements.md) §2.2 SR；总体设计：[design.md](design.md) §10.1。  
> 定位：ASR/TTS 是**专用模型/API 服务**，直接成为系统功能（字幕、转写、配音），不是 `+AI` 助手的内置模型，也不要求用户配置 LLM。  
> 状态：设计草案，R2-C 实现前在 R2-0/原型中验证并冻结 adapter 字段。

## 1. 目标与非目标

### 目标

1. 用户在首选项「语音服务」中分别配置 ASR 和 TTS provider（可配多个、选择默认）；像配置大模型一样填凭证/区域/模型/音色，测试连接/试识别/试听后调用。
2. 对上层提供统一、能力感知的接口：同一套 UI/字幕/配音流程可切换腾讯云、阿里云百炼/千问、OpenAI 兼容音频接口、本地 Whisper/用户自建服务等。
3. 正确处理厂商差异：认证签名、同步/异步任务、本地文件/Base64/URL、音频时长/大小限制、TTS 文本长度、音色/格式/采样率、轮询/取消/限频、费用/错误。
4. 结果先进入可校对/试听状态，用户接受后才写入工程；拒绝/取消/失败无副作用；所有调用有可读错误/进度。
5. 凭证仅主进程持有并加密/掩码；不写工程、不打印日志；明确显示将上传的数据/服务/模型。
6. 字幕/配音功能在未配置任何语音服务时仍有完整手工路径（手打、SRT/VTT、导入音频/录音、手动调整时间）。

### 非目标（本模块）

- 不做通用 LLM 聊天/工具调用（属于 `+AI` 助手）；不把 LLM key 当作 ASR/TTS key。
- 不做视频/图像/音乐生成（独立媒体 AI 服务类别）。
- 不内置任何厂商密钥/免费额度；不保证各厂商服务始终可用/免费/有某音色。
- 不默认上传/发送用户媒体；不实现云存储/回调服务器（R2 使用轮询，回调仅记录为可选后续）。
- 不做实时流式字幕（R2 先批量识别/合成；实时 WebSocket 作为后续增强）。

## 2. 应用级配置模型

存储：`~/.mondo/speech-services.json`（非敏感字段）+ 系统安全存储加密的 credentials（Windows 使用 Electron `safeStorage`，若不可用则明确告知仅本机加密可用性；绝不写入项目目录/工程 schema）。

```ts
export type SpeechServiceKind = 'asr' | 'tts'

export interface SpeechProviderConfig {
  id: string                    // 本地配置 id，如 'asr_tencent_default'
  kind: SpeechServiceKind
  provider: 'tencent-cloud' | 'aliyun-bailian' | 'openai-audio' | 'local-whisper' | 'custom-http'
  label: string                 // 用户可读名称
  enabled: boolean
  default?: boolean             // 同 kind 默认 provider（唯一）
  endpoint?: string             // 可选自定义 endpoint；内置 provider 允许区域/Workspace 组合
  region?: string               // 腾讯云地域 / 阿里云地域
  workspaceId?: string          // 阿里云百炼业务空间 ID（如需要）
  model?: string                // 厂商模型/引擎
  language?: string             // 默认语言（zh/en/auto…）
  credentialsRef?: string       // 指向加密密文/系统凭据的引用（值不在此明文存）
  options?: Record<string, unknown> // provider 特定非敏感参数
  // TTS 默认参数
  defaultVoice?: string
  defaultFormat?: string
  defaultSampleRate?: number
  defaultSpeed?: number
  timeoutMs?: number
  concurrency?: number
  lastTest?: { at: number; ok: boolean; message?: string }
}

export interface SpeechServicesConfig {
  version: 1
  asr: SpeechProviderConfig[]
  tts: SpeechProviderConfig[]
  defaultAsrId?: string
  defaultTtsId?: string
  polish?: { showCostHint?: boolean; confirmBeforeSend?: boolean }
}
```

- **不共享 LLM 凭据**：`+AI` 助手配置保持独立文件/字段；ASR/TTS key 不注入 LLM 请求。
- **凭证字段按 adapter 声明**：UI 由 adapter 的 `credentialSchema` 渲染（例如腾讯 `secretId/secretKey`、阿里云 `apiKey/workspaceId/region`、OpenAI 兼容 `apiKey/baseUrl`、本地 `baseUrl` 可选 `apiKey`）。字段支持密码输入、显示切换（仅 input 类型）、保存掩码。
- **保存/测试**：保存前不自动联网；点击「测试连接」由主进程发最小请求（ASR 可生成/内置极短测试音 0.5s 或用户试听样本；TTS 合成「你好」试听），显示延迟/结果/错误码，不写工程。
- **费用/限额提示**：配置页和调用前显示是外部计费服务/需注意配额；不自动重试收费任务（超时可询问重试或用户手动）。

## 3. Provider Adapter 接口与能力元数据

```ts
export interface SpeechAsrCapabilities {
  sync: boolean
  async: boolean
  maxDurationSec?: number       // 单次请求/单文件上限；未声明由 adapter 定义
  maxFileBytes?: number
  inputFormats: string[]        // ['wav','mp3','m4a',...]
  localUpload: boolean          // 支持直接上传本地音频
  urlInput: boolean             // 支持公网 URL
  wordTimestamps: boolean
  punctuation?: boolean
  diarization?: boolean
  languages?: string[]
  models?: string[]
  notes?: string[]              // 例如「>60s 走异步/需分块」
}

export interface SpeechTtsCapabilities {
  formats: string[]             // ['wav','mp3','pcm','opus']
  sampleRates: number[]
  maxCharsPerRequest?: number
  longTextAsync?: boolean
  streaming?: boolean
  cloneVoices?: boolean
  voicesDynamic?: boolean
  languages?: string[]
  models?: string[]
}

export interface SpeechProviderAdapter {
  provider: SpeechProviderConfig['provider']
  label: string
  credentialSchema: SpeechCredentialField[]
  asr?: {
    capabilities(cfg: SpeechProviderConfig): SpeechAsrCapabilities
    test(cfg, ctx): Promise<SpeechTestResult>
    recognize(audio: PreparedSpeechAudio, request: AsrRequest, ctx: JobContext): Promise<NormalizedTranscript>
  }
  tts?: {
    capabilities(cfg: SpeechProviderConfig): SpeechTtsCapabilities
    test(cfg, ctx): Promise<SpeechTestResult>
    listVoices?(cfg, ctx): Promise<VoiceInfo[]>
    synthesize(chunks: PreparedTtsText[], request: TtsRequest, ctx: JobContext): Promise<SpeechAudioResult>
  }
}
```

- **能力驱动 UI**：最大时长/大小、支持的格式/采样率/音色/字符数、是否支持克隆等直接由 adapter 提供；不让用户填了才在调用时爆炸。
- **统一结果**：

```ts
export interface NormalizedTranscript {
  language?: string
  provider: string
  model?: string
  segments: Array<{
    startSec: number; endSec: number; text: string
    confidence?: number; speaker?: string
    words?: Array<{ text: string; startSec: number; endSec: number; confidence?: number }>
  }>
  rawMeta?: { requestId?: string; usage?: unknown }
}

export interface SpeechAudioResult {
  audio: ArrayBuffer             // 规范化/保存的音频文件（优先转 WAV/PCM16；或原始 mp3 等）
  format: string; sampleRate: number; channels: number
  durationSec?: number
  wordTimestamps?: Array<{ text: string; startSec: number; endSec: number }>
  provider: string; model?: string; voice?: string
}
```

## 4. 主进程任务管线

```text
UI（字幕/音频面板） → IPC speech:asr:start / speech:tts:start
  → SpeechServiceManager 选择 provider、校验配置/能力/凭据
  → 准备输入：
      ASR：从时间线/音频源取范围 → MediaToolchain/缓存提取为符合 provider 格式的临时音频
            （长音频按 provider 上限分块或走异步大文件；分块保留全局时间偏移）
      TTS：文本清洗/按句或段切分（不超过 maxCharsPerRequest）→ 保留段/字偏移
  → Adapter 调用（主进程网络/签名；超时/取消/限频并发；异步轮询）
  → 归一化结果/下载临时 URL 音频/缓存（按 provider+配置哈希+输入哈希）
  → IPC 进度/结果 → UI 预览/校对/试听 → 用户接受 → 单事务写入音频/字幕源
```

### 4.1 ASR 细节

- **输入来源**：当前视频 clip 内嵌音频/整轨、音频 clip/音频轨、音频媒体文件、时间范围；默认只发送所选范围对应的音频，不发送整工程。
- **音频准备与切片**：
  - 短素材（provider 同步支持且在上限内，如 ≤60s/≤3MB）→ 单次请求；
  - 超限/长素材：按 adapter 能力选择异步文件转写（若有），或由 `SpeechAudioPreparer` 切成满足格式/时长/大小限制的片段（带重叠/边界策略，默认按语音静音/句子边界优先，兜底固定窗口 + 200–500ms 重叠），并行度遵守 provider 限频/用户配置；合并时按片段起始偏移还原全局时间戳、处理重叠词去重/边界冲突；
  - 临时音频写 `userData/cache/speech/tmp/<jobId>`，结束/取消清理；不覆盖工程音频源；长音频避免一次性大内存，MediaToolchain 分块处理。
- **请求参数**：语言（auto 或指定）、模型/引擎、词级时间戳（如支持）、标点/数字转换、说话人分离（仅支持时提供且 UI 标注）、热词/上下文（如有能力）；超出能力的选项在 UI 禁用并说明。
- **结果归一化**：厂商返回的分段/词/句子/时间戳/置信度/标点映射为 `NormalizedTranscript`；时间戳单位/原点/小数/缺失处理（无词级时间戳时只提供分段并标记 `wordTimestamps:false`，UI 不显示逐词编辑精度）。
- **预览/校对 UI**：列表按时间排列，显示文本（可编辑）、起止（可微调）、置信度（低置信度高亮，如有）、说话人（如有）、错误/警告；提供全选/取消、重试失败块、试听片段；接受后生成/更新字幕轨与 `TranscriptDocument`（单事务/可撤销），拒绝/关闭不写工程（临时缓存按策略保留短时可复用或清理）。
- **缓存**：相同 provider/model/语言/参数 + 音频内容哈希命中缓存（默认可配置 TTL/仅当前工程）；用户可强制重新识别；音源变更/裁剪后按哈希失效。

### 4.2 TTS 细节

- **输入文本**：字幕片段/文本片段/自由文本；支持选择逐句/逐条字幕批量合成，保留字幕 id/段偏移映射。
- **长文本分块**：按 provider `maxCharsPerRequest`/`maxChars` 规则按句/标点/段落切分；合并/拼接时按顺序保持音频连续；如需要字幕时间戳（`wordTimestamps` 支持的模型或估算 + 对齐）标注精度来源；不伪造词级精确时间（无返回时只提供段级/总时长）。
- **格式与规范化**：按 provider 能力请求 wav/mp3/pcm；主进程下载/转存并校验时长/头；为工程内混音优先转为 PCM WAV（48k/目标采样率，保留原始文件/来源），走普通媒体导入/缓存；不默认用低采样率 MP3 做混音源。
- **音色与试听**：动态 `listVoices`（若 API 支持）缓存应用级，展示名称/语言/性别/风格/模型；支持试听短句（样本缓存）；不支持动态列表的 provider 可配置手填 voice + 提供说明/官方列表链接（不硬编码所有音色，避免过期）。
- **批量/逐句**：队列与限速/并发、失败定位到段、可重试失败；接受后生成 `AudioClip(s)`（默认放新建/选定配音轨，关联原字幕 id；可逐句片段或合并连续段，策略由用户/默认选择）；原音频不变；可撤销。
- **克隆/自定义音色**：显式显示“需授权/可能产生费用/上传样本”；只在 provider 支持且用户确认后进行；样本与结果不跨账号上传；不内置未授权声音。

### 4.3 任务、取消、重试与错误

- `SpeechJob`：`{id, kind:'asr'|'tts', providerConfigId, status:'queued'|'running'|'awaiting'|'done'|'error'|'cancelled', progress?, stage, message?, result?}`；事件 `speech:jobUpdated` 推送进度/阶段（准备音频/上传/识别/轮询/下载/归一化）。
- 取消：AbortController/标记 + 中止 fetch/停止轮询（若厂商异步任务无法取消，记录并忽略后续结果，不写工程）；子进程/临时文件清理。
- 超时：连接/请求/总任务超时（按 provider 默认+用户配置）；长异步轮询有间隔/上限；失败映射可读（鉴权/余额/限流/文件过大/时长超限/格式/网络/解析/服务内部）。
- 重试：仅对幂等/明确的网络临时错误自动有限重试（默认 0–1 次，可在设置调整）；收费任务重试需用户确认或明确显示；已提交异步任务轮询失败可按任务 id 恢复查询（若 adapter 保存任务元数据）。
- 并发：同类默认并发 2、队列串行/可配；避免同时大量上传；与媒体导出/代理竞争资源时提示/排队。

## 5. 首批集成：内置 adapter 字段与官方能力（R2-C 首批）

### 5.1 腾讯云语音识别 / 语音合成

- **ASR**
  - 凭证：`SecretId` / `SecretKey`（API 3.0 TC3-HMAC-SHA256 签名，主进程实现；部分接口需要 APPID/Region）；
  - 引擎/模型：`EngineModelType`（通用/大模型等，按官方与用户账号可用性；默认提供常用通用/中英模型，允许用户配置模型值）；
  - 入口：短音频（一句话识别：≤60s、≤3MB、HTTP 同步）与长音频（录音文件识别 `CreateRecTask` 异步，支持更多格式/时长；轮询/查询结果）；
  - 参数：`WordInfo` 词级时间戳、`FilterDirty/FilterModal/FilterPunc/ConvertNumMode` 等若支持则在高级选项中暴露；
  - 失败：签名/密钥/余额/额度/引擎/格式/大小错误映射；后台任务 ID 保留。
- **TTS**
  - 凭证：`SecretId` / `SecretKey`（TTS API 3.0 签名）；
  - 基础 `TextToVoice`：短文本（官方当前限制中文≤150 汉字/英文≤500 字母），`VoiceType`、`Codec`（wav/mp3/pcm）、`SampleRate`（8/16/24k，具体按声音可用）、`Speed/Volume`、可选 `EnableSubtitle`（若账号/接口可用则获取时间戳；否则按段/句估算或仅时长）；
  - 长文本 `CreateTtsTask`（异步，最多 10 万字符，轮询 `DescribeTtsTaskStatus`，临时结果下载）；超长文本按句/段分块；默认单次合成失败/超限回退分块；
  - 音色列表：配置页可手填/选择常用 `VoiceType`，可选静态内置示例或官方列表缓存（不保证全）；提供“测试合成”返回试听并校验时长。
- **注意事项**：腾讯云不同产品/接口（通用 TTS vs 长文本 vs TRTC 实时）模型/音色/鉴权不同，R2 先接通用 ASR（一句话/录音文件）+ TTS（基础/长文本），实时流式后续；具体字段/限制随官方 API 版本更新，adapter 需记录 capability 版本与测试时间。

### 5.2 阿里云百炼 / 千问（DashScope / Qwen）

- **ASR**
  - 凭证：`DASHSCOPE_API_KEY`（Bearer）+ 地域 + 业务空间 `WorkspaceId`（按官方当前 API 要求；配置页明示区域与 endpoint 对应关系）；
  - 模型：Qwen-ASR 同步（如 `qwen3-asr-flash`，OpenAI 兼容或 DashScope）与异步文件转写（`qwen3-asr-flash-filetrans` / Qwen-Audio-ASR Filetrans 等，按官方模型列表配置）；
  - 能力由 adapter 按模型声明：同步/异步、时长/大小上限（官方文档示例：同步 5 分钟/10MB；文件转写更大）、是否词级时间戳、语言/ITN/上下文选项；
  - 请求/轮询/结果下载（异步任务返回 JSON/结果 URL 时立即下载并归一化）；
  - 输入上传：本地音频按 provider 支持方式（Base64/Data URI/文件上传/本地可访问路径说明）；不要求用户自建公网 URL；超限自动分块/切换异步或提示。
- **TTS**
  - 凭证同上；
  - 模型：Qwen-TTS / Qwen-Audio-TTS 系列（按账号可用模型列表配置；不同模型支持长度/格式/采样率/参数不同）；
  - 输入长度/格式由 capability 声明；同步/SSE 流式可选；R2 先非流式/按段落请求；返回 Base64 音频/临时 URL 立即下载转存校验；
  - 音色列表动态能力（如接口提供）；内置示例/用户配置；长文本分块与时间戳；不支持的特性明确提示，不假装支持。
- **注意**：阿里云 DashScope/DashScope Qwen-ASR/Qwen-TTS API 在 2026 年仍在快速演进（OpenAI 兼容/多地域/模型命名/限制），adapter 不得硬编码过时模型/字段；R2-0 做一次官方文档对照与最小真实调用验证（需测试账号，不在 CI）。

### 5.3 可选兼容 adapter

- **OpenAI 兼容音频接口**：配置 `baseUrl`、`apiKey`、ASR model（multipart `/v1/audio/transcriptions`，支持 language/response_format/word timestamps 若兼容）、TTS model/voice/format（`/v1/audio/speech`）；用于用户自建代理/兼容云或本地服务；能力按配置声明，不假设所有兼容端点支持词级时间戳/时间戳（无则分段/句级）。
- **本地 Whisper/自建服务**：用户运行本地 Whisper/faster-whisper HTTP 服务（需用户自备，非 R2 捆绑模型）；配置 baseUrl/可选 key/模型/语言；适配器按 OpenAI-compatible 或自定义 JSON 协议；
- **Custom HTTP（后续）**：通过 JSON 模板/用户脚本不是 R2 首要；先只做受控 adapter，避免任意脚本/网络调用绕过安全/审核；需要时独立设计。

## 6. IPC / API 契约（草案）

```ts
// 所有凭证只在主进程；renderer 只见掩码/是否存在
speech.listProviders(): Promise<{ asr: SpeechProviderConfigMasked[]; tts: SpeechProviderConfigMasked[]; capabilities: ... }>
speech.saveProvider(input: SpeechProviderConfigInput): Promise<{ id: string }>
speech.deleteProvider(id: string): Promise<void>
speech.setDefault(kind: 'asr'|'tts', id: string): Promise<void>
speech.testProvider(id: string, draftCredential?: string): Promise<SpeechTestResult>
speech.listVoices(id: string): Promise<VoiceInfo[]>
speech.asrStart(request: { providerId?: string; source: SpeechAudioSource; language?: string; options?: AsrOptions }): Promise<{ jobId: string }>
speech.ttsStart(request: { providerId?: string; textItems: TtsTextItem[]; voice?: string; format?: string; sampleRate?: number; speed?: number; options?: TtsOptions }): Promise<{ jobId: string }>
speech.cancelJob(jobId: string): Promise<void>
speech.getJob(jobId: string): Promise<SpeechJob>
// 主→渲染事件: speech:jobUpdate(job)
```

- `SpeechAudioSource` 可以是时间线范围/音频 clip id/视频 clip id/已提取音频缓存/本地音频路径（由主进程校验路径与存在性）；UI 不直接传密钥/大二进制；worker 音频准备由主进程读源或通过已提取 PCM 缓存。
- 所有 renderer 调用走现有 preload `contextBridge` 白名单与 `MondoApi` 类型；不暴露 Node/fs/fetch 原语。
- 结果接受：UI 用统一事务接口写入字幕/音频 clip；若 TTS 音频需保存为 SourceMedia，调用既有媒体登记/导入或新的 `media.registerGeneratedAudio`（主进程校验/命名/缓存转正）。

## 7. UI/交互流程

### 7.1 首选项「语音服务」

- 页签/卡片：
  - **语音识别（ASR）**：现有配置列表 + 添加；每条卡片显示 provider/区域/模型/默认状态/上次测试（通过/失败原因）/启用；新增表单按 adapter schema；测试按钮（上传内置/用户短样本或最小合成测试音频；显示耗时/文本）；可设默认。
  - **语音合成（TTS）**：provider/区域/模型/凭证；`获取音色`/下拉选择/试听；默认格式/采样率/语速；「测试合成」播放短样本；可设默认。
  - **AI 助理（LLM）**：与上述分开的页签/卡片（沿用现有设置）；不展示/不要求 ASR/TTS key。
  - **媒体 AI 服务**：后续独立分组。
- 未配置状态：在字幕/音频面板显示「未配置语音识别/语音合成 → 去配置」入口（可点击打开首选项对应页）；不阻塞其他功能。

### 7.2 字幕/音频面板调用

- 源视频/音频片段右键/工具栏/字幕工作区：
  - 「自动识别字幕…」→ 选择 provider（默认/下拉）、语言/范围/时间戳选项 → 显示将上传音频范围/服务/预计大小/费用提示 → 开始 → 进度/取消 → 校对预览 → 接受/替换/取消。
  - 「从文本生成配音…」/字幕列表「合成配音」→ 选择 provider/音色/格式/语速 → 试听 → 生成到音频轨/替换已有配音 → 接受/撤销。
  - 文本片段/字幕编辑区「朗读/试听」可选使用默认 TTS，结果缓存不写工程；接受才入轨。
- 进度/取消在应用内弹窗/面板内可见（非阻塞/可继续基础 UI）；Esc/取消合同遵循现有 modal 规则；错误保留原因与「去配置/重试/切换 provider」。

## 8. 缓存、来源与清理

- `userData/cache/speech/{asr,tts}/<providerId>/<hash>/...`：内容哈希+参数哈希+模型/语言；记录非敏感 metadata JSON（时间/名称/大小/过期）；LRU/大小上限/手动清理；不写工程目录（除非用户接受后转为工程媒体）。
- 接受后转正：TTS 生成的音频复制/登记为 `SourceMedia(kind:'audio', origin:{kind:'generated', provider, model})`（可选最小来源记录）；ASR 转写文档按工程策略保存/可清除；应用级调用日志只保存任务摘要/耗时/模型/用量（不含原文/密钥/完整音频）。
- 失败/拒绝：临时结果清理（保留极短 TTL 以便重试需明确）；不写工程、不修改已有字幕/音频。

## 9. 安全、隐私与合规

- 密钥：`safeStorage`/DPAPI 加密存储（若系统不可用，UI 明确告知；仍不写工程/不写日志）；只在主进程解密后用于请求；错误/调试信息脱敏（去掉 headers/query/key/audio buffer）。
- 网络：固定/可配置 endpoint 校验（HTTPS 默认；本地服务允许 localhost HTTP；禁止 file/任意协议；防 SSRF/重定向到非预期主机限制）；用户配置 custom endpoint 时显眼提示。
- 数据最小化：只上传用户选择的音频片段/文本；调用前明确服务/模型/范围/是否云端；不后台自动识别/自动合成；不上传整个工程；TTS 克隆/数字人需要独立授权确认与样本提示。
- 费用：界面标注外部计费/额度风险；长音频分块数量估算/提示；重试收费请求可配置确认；不保证不限量。
- 许可/条款：用户使用自有云账号，遵守各厂商服务条款/隐私/数据地域；应用不提供绕过实名/配额/内容安全的能力；生成/识别结果人工核对提示。
- 卸载/清理：应用级配置可删除/重置；缓存清理不删除工程中的已接受媒体。

## 10. 测试与验收

1. **Adapter 合同/mock 测试**（默认 CI，离线）：
   - 本地 `tests/e2e/speech-mock-server` 或 Vitest mock fetch/HTTP：模拟腾讯/阿里风格的成功、鉴权失败、限流、超时、取消、异步轮询/失败、畸形 JSON、长音频分块、TTS 临时 URL/Base64/失败等；验证签名/headers 构造与归一化（不真实请求云）。
   - 配置存储：明文不进 JSON/log；掩码字段；测试连接；默认 provider 选择；未配置错误。
2. **输入准备/分块**：短/长音频按 provider 能力切分（边界/重叠/合并时间戳无重复漏词）；TTS 字符上限切分（句子边界/中文/emoji/长英文单词）；取消清理临时文件；缓存命中/失效。
3. **真实 Electron E2E（mock/local HTTP provider）**：首选项配置 ASR/TTS → 导入含 440Hz/测试语音视频 → 识别字幕预览/校对/接受→字幕轨、时间线撤销；TTS 试听→生成配音→音频轨→保存重开→播放/导出；失败/未配置/取消路径；**不配置 LLM/助手仍全部可用**。
4. **真实云人工验收（opt-in，需用户账号/网络）**：腾讯云/阿里云百炼各至少 ASR（短/长）与 TTS（短/合成试听）一次；记录区域/模型/时间/结果/限制；不把真实密钥/音频提交仓库。
5. **回归**：无语音服务时现有手动字幕/SRT/VTT/音频/视频剪辑/导出全部回归；+AI 助手未配置时不阻断；`pnpm verify`/coverage/audit/打包。

## 11. 边界与未决项

- 腾讯/阿里云 API 具体字段、区域/模型命名/配额/音色/时戳返回以官方当前文档和测试账号为准；R2-0/R2-C 实现前做一次官方对照。
- 长音频精确分块（按静音/说话人切分更优但需 VAD；初版按时间/大小窗口+重叠合并，VAD 可后续）。
- TTS 与字幕精确词级对齐依赖模型能力；不支持的 provider 只给段级/估算并明确标注。
- 回调服务器 vs 轮询：R2 仅轮询/同步；回调需要公网服务，不在本地优先范围。
- 实时流式 ASR/TTS、本地大模型打包、数字人/口型同步：后续独立评估，不阻塞 R2-C。
