# R2：传统音视频剪辑核心 + 专用媒体服务 +（+AI）助手技术设计（Mondo）

> 对应需求：[requirements.md](requirements.md) · 调研：[research.md](research.md) · 任务：[tasks.md](tasks.md) · 专用语音服务：[speech-services.md](speech-services.md)  
> 状态：总体规划设计（实现前按 R2-0 可行性结果冻结关键选型与 schema 字段）。  
> 边界：传统视频剪辑是主体、可离线手动完成；ASR/TTS 等专用媒体服务独立配置；`+AI` 助手只调用系统已具备能力，不拥有媒体模型，不把视频生成等媒体 AI 服务包装成助手。

## 1. 设计目标与硬约束

1. **在现有 Electron + React + Zustand + Web Audio/AudioWorklet 引擎上演进**，不从零重写；音频、MIDI/乐谱/演奏、效果、事务、AI 工具和工程格式继续复用。
2. **传统剪辑核心先成立**：视频/图像/音频轨道、时间线编辑、画面变换/裁剪/变速/关键帧/转场/滤镜/调色/蒙版、字幕、音频混音与导出均不依赖任何 AI 服务或助手，断网也可用。
3. **视频预览/导出与音频同源同步**：视频是有时间轴的流媒体（视频流 + 可选音频流）；有音频时以音频时钟为主时钟，视频帧按时间线渲染；离线导出使用同一时间线/参数/关键帧求值。
4. **视频→音频无缝桥接**：视频内嵌音频可非破坏关联，也可提取为独立音频源/音频片段进入现有 DAW 工作区；提取音频与视频入点/速度/分段对齐，共用 AudioEngine/效果链/自动化/离线 Bounce。
5. **不把大视频、大音频塞进 renderer/工程 JSON**：媒体文件由主进程流式管理；renderer 只持有轻量路径/元数据、按需解码缓冲与合成纹理。
6. **GPU 合成优先、可降级**：WebGL2 合成器；缺失硬件加速时回退软件 Canvas/CPU 路径并给出性能提示；预览/导出共享合成定义。
7. **三层 AI 明确分离**：
   - 专用媒体服务（ASR/TTS/翻译/视觉/生成）通过独立 provider 类别与 adapter 接入，直接作为系统工具/面板，不依赖 LLM；
   - `+AI` 助手（LLM）通过现有工具注册/预览/撤销/Provenance/Skills 调用系统功能，是可选增强；
   - 媒体生成服务是独立媒体能力线，不属于助手范围。
8. **每次工程结构变化必须显式 schema 版本与迁移**；旧 v1–v11 fixture 持续回归；每个阶段的切片独立可验收。
9. **安装包红线延续**：编译运行时 + 明确资源/工具链；不含源码、测试、文档；FFmpeg/模型资源单独声明许可与大小。

## 2. 总体架构

```text
┌────────────────────────────── Renderer（React 工作区） ──────────────────────────────┐
│ 工作区：剪辑 / 音频(现有) / 调色 / 字幕 / 分镜画板 / 助手(可选)                         │
│  ├─ MediaBin / Timeline / PreviewCanvas / Inspector / CaptionEditor / Storyboard      │
│  ├─ PreviewCompositor(WebGL2 + Canvas2D text)  ← PreviewClock(AudioContext / rAF)     │
│  ├─ AudioEngine（现有 Web Audio 图 + 视频内嵌音频/提取音频接入）                       │
│  ├─ ExportCoordinator（ExportPlan → 音频离线 Bounce + 视频帧渲染 → 主进程编码 mux）     │
│  ├─ +AI Assistant / Skills（LLM 工具调用/预览事务/Provenance；调用系统能力，无模型托管） │
│  └─ SpeechService UI（ASR/TTS 独立配置/识别校对/配音；不依赖助手）                      │
├────────────────────────────── 状态与能力层 ──────────────────────────────┤
│ ProjectDocument（schema v12+） · EditorContext · UserConfig · Jobs/Preview/Asset cache │
│ CapabilityRegistry（video/caption/audio/speech/color/export/ai:*） · TransactionService │
│ SourceMediaService（媒体目录、引用、缺失、缓存键） · MediaAnalysisIndex                  │
├────────────────────────────── Electron Main / Core ──────────────────────────────┤
│ Window/IPC 安全白名单 · ProjectIO（媒体流式复制/原子 JSON） · Recovery（JSON+媒体策略）  │
│ MediaToolchain（ffmpeg/ffprobe 或替代后端） · MediaJobManager（探测/代理/提取/导出/ASR音频准备）│
│ SpeechServiceManager（ASR/TTS provider adapter/加密凭证/任务/归一化）                   │
│ MediaAiServices（独立类别：翻译/视觉/生成；可选，不属 +AI 助手）                         │
│ AiAssistantProxy（仅 LLM 请求/密钥隔离；不含 ASR/TTS/生成模型）                         │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 关键边界

- **Renderer**：交互、状态、合成、预览、导出帧渲染、AI/语音配置 UI。禁止直接把整个视频/媒体文件 ArrayBuffer 经 IPC 传主进程（大文件走主进程流式复制/任务，renderer 只传路径/任务参数）。
- **Main**：文件系统/对话框、媒体工具链子进程、项目目录管理、缓存目录、自包含媒体复制、原子保存、任务取消/进度事件、语音服务网络出口/凭证加密、LLM 代理（独立配置）、媒体 AI 服务（独立配置）；renderer 只通过受控 API/事件访问。
- **MediaToolchain**：封装 `ffprobe`/`ffmpeg` 命令与参数，不暴露任意用户输入 shell；路径参数数组传递（非字符串拼接）避免注入。R2-0 评估并选定具体可分发二进制与许可。
- **AudioEngine**：现有实时播放/调度/效果链；视频内嵌/提取音频统一接入；离线 Bounce 继续由 Renderer/Engine 负责音频混音结果（WAV），视频导出时主进程/编码管线合入。
- **SpeechServiceManager**：ASR/TTS 的 provider 适配、配置/密钥、能力元数据、分块/异步轮询、取消、结果归一化；与 LLM 配置/工具代理完全分离（详见 speech-services.md）。
- **+AI Assistant**：只持有 LLM 配置/会话/工具调用；实际功能由系统工具执行，必要时调用已配置的 SpeechService/MediaAi service；不得直接持有媒体模型凭证。

## 3. 数据模型与 Schema 演进

### 3.1 版本路线

| 版本 | 阶段 | 内容（草案，R2-0 后冻结字段） |
|---|---|---|
| v11（现有） | R1 完成 | SourceMedia 音频 + Project.media；音频/MIDI clips |
| **v12** | R2-A | SourceMedia 扩展（kind/video/image 元数据）；Project.canvas/sequence；视频/图片轨与片段；视频内嵌音频/链接/变换基础；迁移 v11→v12 |
| **v13** | R2-B | 关键帧/曲线、转场/滤镜/基础调色、蒙版/色度键基础、复合片段预留、提取音频关系/链接；多视频轨/变速/画面参数；迁移 v12→v13 |
| **v14** | R2-C/D | 文本/字幕完整片段与样式/动画、转写文档、音频/字幕链接、完整调色/调整层、多序列/分镜/生成资产最小来源元数据（语音服务配置与密钥始终在应用级，不入工程） |

原则：每个大版本必须有 `migrateVxxToVyy`、v1–最新 fixture 加载矩阵、v11 工程不被破坏；小切片尽量只加可选字段/独立子结构，schema 版本在字段语义真正变化时递增。

### 3.2 运行时/持久化类型草案

```ts
// SourceMedia：v11 已有 id/name/file/duration/sampleRate/channels/bitDepth/checksum
// v12 扩展（向后兼容默认值）
export type SourceMediaKind = 'audio' | 'video' | 'image'

export interface VideoMediaInfo {
  width: number
  height: number
  rotation?: 0 | 90 | 180 | 270
  pixelAspectRatio?: number
  frameRate?: number          // 源近似帧率（VFR 标记）
  variableFrameRate?: boolean
  codec?: string
  container?: string
  color?: { primaries?: string; transfer?: string; matrix?: string }
  hasAudio?: boolean
  audioStreamIndex?: number
}

export interface SourceMediaV12 extends SourceMedia {
  kind: SourceMediaKind
  video?: VideoMediaInfo
  /** 存储策略：managed=工程内 media/；linked=外部引用（相对/绝对路径+重链） */
  storage?: 'managed' | 'linked'
  linkedPath?: string
  /** 校验算法版本：v11 音频 FNV-1a 双路；视频建议 sha256 流式 */
  checksumAlgo?: 'fnv1a32x2' | 'sha256'
  /** 生成资产可选来源（应用级 Provenance 之外的最小记录） */
  origin?: { kind: 'imported' | 'recorded' | 'generated'; provider?: string; model?: string; createdAt?: number }
}

export interface CanvasSettings {
  width: number
  height: number
  frameRate: number            // 24/25/30/50/60 或分数 fps
  sampleRate: 48000             // 音频导出统一 48k 起步
  colorSpace: 'sRGB'            // R2 先 SDR/sRGB
  background: string           // #RRGGBB / transparent（后续）
}

export interface VideoClip {
  kind: 'video'
  id: string
  trackId: string
  mediaId: string
  name: string
  startTime: number            // 序列秒；视频轨事务层按帧网格对齐
  duration: number
  sourceIn: number             // 源媒体入点（秒/帧）
  sourceOut: number
  speed: number                // 1=正常；负值倒放（后续可拆 reverse）
  transform: ClipTransform     // x/y/scale/rotation/anchor/crop
  opacity: number
  blendMode?: BlendMode
  audio?: { gain: number; muted?: boolean; fadeIn?: number; fadeOut?: number; linkedAudioClipId?: string }
  animations?: AnimationTrack[]
  masks?: MaskLayer[]
  effects?: VideoEffectInstance[]
  color?: ColorAdjustments
  transitionIn?: TransitionRef
  transitionOut?: TransitionRef
  colorTag?: string
  locked?: boolean
}

export interface ImageClip { /* kind:'image'; 同上无源时间/音频，duration 为静态时长 */ }

export interface TextClip {
  kind: 'text'
  id: string
  trackId: string
  name: string
  startTime: number
  duration: number
  text: string
  captionId?: string           // 与字幕/转写段关联
  style: TextStyle            // font/size/weight/color/outline/shadow/bg/align/lineHeight/safeArea...
  layout: { x: number; y: number; width?: number; height?: number; anchor?: 'tl'|'tc'|'center'|... }
  animations?: AnimationTrack[]
  colorTag?: string
  locked?: boolean
}
```

`Track` 统一化建议：

- 保留现有 `id/kind/name/color/locked/hidden/muted/solo` 与音频专有字段（`gain/pan/armed/inputDeviceId/effects/sends/automation/instrument/sampler/drumKit`）。
- 新增 `video`/`text`/`adjustment` 类型；渲染顺序：`tracks` 中音频轨与视频轨分开管理，**视频轨道索引越小越靠前（前景）**，合成时从后往前绘制；在 UI 与导出计划中显式记录 `videoLayerOrder` 避免歧义。
- 持久化 v12 将现有音频 clip 与 MIDI clip 纳入统一 `tracks[].clips`（每个 clip 带 `kind`）或保留 `midiClips` 并在运行时归一；**R2-0 决定**：推荐统一为 `tracks[].clips`（单选区/多时间线/合成遍历更干净），迁移器把 `midiClips` 合并回对应轨道；现有 v11 读写通过迁移/兼容读层保持行为不变。所有读取旧字段的地方走 `normalizeProjectV12`。

### 3.3 时间与帧精度

- 工程时间线仍以秒（number）为 API 单位，便于复用现有音频/命令；**视频轨道**所有开始/结束由事务层对齐到序列帧网格：`frame = round(t * fps)`，`t = frame / fps`；duration 以帧数推导（至少 1 帧）。
- 源素材可 VFR/任意 fps：`sourceFrameToSec` 以源时间戳/秒比例映射；导出按序列 fps 采样；对无法精确定位的 VFR 素材采用 `SourceMedia` 记录/重采样策略（R2-0 spike）。
- 任何 trim/split/move/resize 操作输出 `startFrame/durationFrames` 等价秒并保留校验；导出帧数 `ceil(sequenceDuration * fps)`，音频按实际采样数精确对齐/补静音，避免累积舍入。
- 关键帧时间：clip-local 秒或归一化 0..1；求值时用 `clipTime` 与插值函数，预览/导出共享纯函数 `sampleAnimation(track, t)`。

### 3.4 转写与字幕模型（v13）

```ts
export interface TranscriptWord { text: string; startSec: number; endSec: number; confidence?: number; speaker?: string }
export interface TranscriptSegment { id: string; startSec: number; endSec: number; text: string; words?: TranscriptWord[]; confidence?: number; speaker?: string }
export interface TranscriptDocument {
  mediaId: string
  language?: string
  provider?: string          // asr / imported / manual
  createdAt: number
  segments: TranscriptSegment[]
}
export interface CaptionClip extends TextClip { captionId: string; transcriptMediaId?: string; sourceSegmentIds?: string[]; keywords?: string[] }
```

- 转写文档可存工程内（支持离线重开/搜索/减依赖）或按大小存应用缓存；R2-C 先工程内存储可选（默认存工程，用户可清除），大文件仅存分段摘要 + 缓存全文。转写原文是用户数据，ASR/TTS 服务调用前明确显示发送内容。
- 转写编辑→时间线操作的纯函数（R2-C 核心）：

```ts
type TranscriptEditOp = { kind: 'keep'|'cut'; segmentId: string; wordRange?: [number, number] }
function buildTranscriptCutPlan(document, sourceClip, ops, opts): {
  sourceTimeRanges: Array<{ start: number; end: number }> // 保留区间（源时间）
  timelineOps: TimelineTransactionSpec[]                   // 对视频/内嵌音频/字幕/链接片段的波纹或非波纹裁剪
}
```

映射必须考虑源速度、片段 `sourceIn`/`offset`、剪前已有分割、多轨联动；生成计划先预览。

### 3.5 媒体流、视频轨与「提取音频」数据关系

- **视频是有时间轴的流**：`SourceMedia(kind:'video')` 描述源文件流信息；时间线上的 `VideoClip` 持有源入点/出点/速度/时长与变换；视频轨是按序列帧网格排布的时间轴流。可选内嵌音频流与视频同源但可独立静音/调音/提取。
- **两种消费方式**（不重复造媒体）：
  1. **关联内嵌音频（默认）**：`VideoClip.audio` 保存 gain/mute/fade/source 等关联；`AudioSourceResolver` 从视频内嵌音频缓存（提取 PCM/压缩中间格式）为 AudioEngine 提供音频源；不单独占音频 clip，时间线编辑仍随视频片段联动（移动/裁剪/分割/变速同步）。
  2. **提取为独立音频**：用户显式「提取音频」→ 纯函数/服务输出：

```ts
interface ExtractAudioRequest {
  videoClipIds: string[]
  mode: 'linked-copy' | 'split-independent' | 'audio-only'
  targetAudioTrackId?: string
  removeVideoAudio?: boolean   // 是否在原视频 clip 上静音/断开关联
  format?: 'wav-pcm16' | 'wav-pcm24' | 'flac' // 内部源优先无损
}
interface ExtractAudioResult {
  audioMediaIds: string[]       // 新建/复用的音频 SourceMedia（managed/缓存转正策略）
  audioClipIds: string[]
  linkGroupId?: string
  sourceVideoClipIds: string[]
}
```

  - 提取结果是一个**真实 `AudioClip`**（挂到现有/新建音频轨）与独立 `AudioSource`（若同一视频片段多处引用/多次提取，按策略复用提取源或按需独立；默认同一 SourceMedia+范围可缓存复用，变速/处理后的版本独立）。视频 clip 可保留静音/链接或按 `mode` 移除内嵌消费；操作单事务可撤销。
  - **时间映射**：提取音频源保留原始 media 时间轴（sourceIn/offset 一致），audio clip 的 `startTime/duration/sourceIn` 与所选视频片段在时间线上的可见范围一致；若涉及变速，提取源保持源时间基准，音频 clip 可按同 speed/音调策略映射（R2 先保证 speed=1 及常规变速一致，曲线变速/变调在 R2-B/D 明确规则）。
  - **格式/缓存**：由主进程 `media.extractAudio` 从原视频提取（优先 PCM WAV/FLAC 经 MediaToolchain 或 WebAudio 解码缓存）；提取缓存按 `mediaId+checksum+策略` 键控；「转正」为工程内受管媒体时保存/恢复与普通音频一致。长素材采用流式/分块策略（§5.3）。
  - **DAW 无缝**：提取后的音频片段在现有音频工作区显示波形，可裁剪/分割/效果/自动化/混音/批处理/离线 Bounce 与导出；视频导出时默认消费更新后的独立音频片段（若未独立则消费内嵌关联音频），避免双声。
- **内嵌音频与提取音频的 UI 说明**：片段/轨道右键/检查器提供「提取音频」「分离音频」「静音原视频音频」「链接/取消链接」；首选项显示缓存与保存时转正/保留策略；失败（无音轨/解码失败/空间不足）给出可读原因且不改工程。

## 4. 预览合成与播放时钟

### 4.1 播放时钟

- **有音频输出时**：`AudioContext.currentTime`（经过输出延迟补偿）为 master clock；`PreviewClock.currentTime` 由起始点 + 音频时钟差值推导，UI 播放头/视频帧跟随。音频通过现有 AudioEngine 调度；视频元素静音（`muted=true`），避免双声。
- **无音频/纯画面**：`performance.now()` 的帧时钟，按 rAF 累积，仍用统一 `PreviewClock` 接口；当出现音频轨，切换/对齐到音频时钟。
- **视频追帧**：
  - 每个活动视频片段（可见层）绑定/复用 `<video>` 池；`expectedSourceTime = clip.sourceIn + (timelineTime - clip.startTime) * speed`;
  - 播放：定期检查 `abs(video.currentTime - expected)`；若 > 0.5 帧则 seek 或短时微调 `playbackRate`（限幅±5%，仅在无需音轨且不破坏时间戳前提下）；到边界暂停/切换下一片段。
  - 暂停/拖动：立刻 `fastSeek`/`currentTime` 到精确帧（代理优先），`requestVideoFrameCallback` 触发一次合成；拖动时降频/丢掉过期帧。
  - 视频元素池上限（如 6–8 个活跃元素），按时间段预加载相邻 1 帧/下一片段；内存/解码器限制并记录运行时错误提示。
- **同步验收**：播放 1 分钟/10 分钟测试片，采样 `audio.currentTime` 与视频 `currentTime` 映射误差；导出帧首尾时间戳与音画起始测试音/画面色块对照。

### 4.2 WebGL2 合成器

- `PreviewCompositor` 与 `FrameRenderer` 共享同一 `renderFrame(projectSnapshot, timelineTime, targetResolution, options)` 生成 `ImageBitmap`/WebGL framebuffer。
- 渲染步骤：
  1. 解析当前时间可见片段/轨道（考虑 hidden、transition、z-order）。
  2. 每层：`HTMLVideoElement`/`ImageBitmap` 上传纹理（避免每帧重新分配；局部更新）；背景透明处理。
  3. 着色器链：变换（矩阵/旋转/缩放/锚点/裁剪）→ 混合模式 → 不透明度 → 颜色调整（基础/曲线 LUT/HSL/色轮）→ 蒙版（SDF/纹理羽化/反转）→ 效果（shader passes）→ 转场（两段纹理混合）。
  4. 文字/字幕/矢量：Canvas2D 离屏排版 → 纹理（按内容/样式缓存，变化才重绘）→ 合成；导出用相同字体/回退和分辨率比例。
  5. 输出：预览到画布/缩放适配；导出读取 framebuffer pixels（RGBA/RGB）到编码器。
- **色彩**：输入按 `VideoMediaInfo.color`/默认 sRGB 转为 linear 工作空间或统一 shader 约定；输出 sRGB；LUT 用 3D texture（32³/64³ 可配）；R2 只承诺 SDR 8-bit，HDR/10-bit 单独立项。
- **GPU 不可用回退**：Canvas2D/CPU 合成路径（功能子集可慢，明确性能提示）；导出始终以可验证路径为准。
- **关键帧/曲线**：`sampleAnimatedProperty(animation, localTime)` 纯函数同时供预览/导出；曲线支持 linear/step/bezier，颜色/数值类型统一求值器；禁止组件内各自实现插值。
- **转场**：两相邻片段/轨道层的重叠或边界 transition 由时间线求值器输出混合进度；先在 R2-B 支持基础转场（叠化/擦除/缩放/推拉），扩展注册表。

## 5. 媒体工具链与主进程媒体服务

### 5.1 R2-0 选型 Gate（必须先验证）

推荐候选：**打包 `ffmpeg` + `ffprobe` 作为本地媒体工具链**（主进程 `MediaToolchain` 调用，不暴露任意命令行），用于：

- `ffprobe`：真实探测容器/流/时长/帧率/旋转/声道/位深/色彩/是否 VFR；
- `ffmpeg`：代理生成、音频提取、失败格式转码/兜底、最终 MP4 mux、必要的帧解码校验。

R2-0 必须评估并记录：

| 问题 | 验证/门槛 |
|---|---|
| 许可与分发 | LGPL/GPL 构建差异、随安装包分发声明、源码/许可义务；如采用 GPL 编码器必须明确项目分发兼容策略，或改用系统/用户配置路径与 WebCodecs 方案 |
| 体积 | FFmpeg+ffprobe 安装包增量（压缩/解压），是否可接受在现有 ~81MB 安装包基础上增加 |
| 性能 | 1080p30/4K 代理生成速度、导出帧管线吞吐、取消/进程清理；与 WebCodecs 备选对比 |
| 稳定性 | 损坏文件/异常退出/无音轨 VFR/带旋转元数据/中文路径/长路径 |
| 安全 | 参数数组调用、临时文件命名、路径白名单/不得 shell 拼接、超时/资源限制 |

**导出后备路径**（若 FFmpeg 管线不达标）：Renderer `VideoEncoder`（WebCodecs H.264/AV1 等可验证支持的编码）+ JS/WASM muxer（如 mp4-muxer）产出视频轨/容器，音频由 WebAudio WAV 提供或 mux；必要时仍用 FFmpeg/独立工具做最终封装/转码。R2-0 用同一组测试片对比两条路径后冻结主路径，本设计后续以 **FFmpeg frame-pipe 为首选**描述，但接口保持 `ExportBackend` 可替换。

### 5.2 主进程服务接口（草案）

```ts
// 事件流模式：start -> progress* -> done/error/cancelled
media.probe(filePath): Promise<MediaProbeResult>
media.importToProject(projectDir, filePath, opts): Promise<{ mediaId, file, metadata, checksum, reused }>
media.extractAudio(mediaId, sourceFile, opts): Promise<{ cacheKey, sampleRate, channels, format }>
media.makeProxy(mediaId, opts): Promise<{ jobId }> // progress/cancel IPC
media.exportStart(plan): Promise<{ jobId }>         // 见 §7
media.cancelJob(jobId): Promise<void>
media.cleanupCache(policy): Promise<{ freedBytes }>
```

- **导入/媒体拷贝**：主进程 `fs.copyFile`/流式复制（带进度）+ 计算校验（音频沿用 FNV/或统一 sha256 流式；视频建议 sha256 流式）；复制到项目 `media/<mediaId>.<ext>` 时先写临时文件再 rename，失败删除临时；不覆盖源文件、不改写源媒体。
- **媒体ID分配**：沿用 R1-B `mediaId` 稳定/checksum 查重规则；视频相同内容复用已有 SourceMedia，否则基于安全名/校验摘要分配。`origin` 记录 imported/generated。
- **存储策略**：默认 managed copy（自包含）；linked 模式在 `SourceMedia.storage='linked'` + `linkedPath` 保存引用路径（保存/重开/移动工程缺失时走重链提示）；应用设置可切换默认策略，Save As 对 managed 媒体流式复制到新工程，绝不改写旧工程目录。
- **项目保存**：扩展 `project:save` 参数/文件契约（`mediaCopies: [{mediaId, sourcePath}]` + 音频 mediaBuffers 兼容），主进程先写全部新/更新媒体（流式/原子）→ 写 `project.json` 临时文件并 rename 提交；支持大文件进度事件；取消/失败保持旧 `project.json` 不被半写。
- **缓存**：所有代理/缩略图/波形/音频提取/转写/AI 临时结果写入 `app.getPath('userData')/cache/...`（或可配置目录），按 `mediaId + checksum` 键控；缓存清理不影响工程；`SourceMedia.file` 只指工程内受管媒体（或 linked 引用），不存缓存路径。
- **恢复快照**：R1-C 恢复目录 `.json` 只存轻量工程 JSON；媒体策略：
  - managed 媒体已在项目/恢复暂存目录或可引用原媒体路径；恢复 Snapshot 记录媒体清单与源路径/临时受管路径，不把大视频复制进恢复目录；
  - 启动恢复时缺失的媒体按 SourceMedia/mediaId 重链；恢复失败不覆盖原工程。
- **故障**：job 退出码/超时/stderr 摘要转换成用户可读中文错误（含文件路径/原因/建议），绝不让子进程挂死（kill tree/timeout）。

### 5.3 音频提取、视频内嵌音频与长素材

- **提取音频（视频→DAW 桥）**：
  - 导入/选中视频时先 probe 音频流；主进程 `media.extractAudio(mediaId)` 按需提取 PCM/WAV（或 FLAC）到缓存（保留源采样率/声道信息；混音时按 R1 采样率策略转换/重采样）；renderer 用 `AudioContext.decodeAudioData`（短/中素材）或流式策略（长素材）得到可播放源。
  - 提供「提取到音频轨」（`linked-copy`/`split-independent`/`audio-only`，见 §3.5）与「静音内嵌音频」；提取任务有进度/取消/失败可读；缓存按 `mediaId:checksum`；保存时：
    - 已独立到工程的提取源作为普通 `SourceMedia(kind:'audio')` 随工程保存/恢复；
    - 仅缓存的提取音频可保持缓存并在保存时按需转正（UI 显示占用/清理，不改变源视频）。
  - 提取结果必须能进入现有 AudioEngine/Audio workspace：波形/分割/裁剪/效果链/自动化/静音/solo/发送/离线 Bounce/导出；视频导出音频路径按“独立音频 clip 优先、否则内嵌关联”规则消费，确保不双声。
- **短期内存阈值**：短/中素材（阈值 R2-0 基准，例如 ≤10 分钟或音频内存预算内）：`decodeAudioData` 得到 AudioBuffer 并沿用现有 AudioEngine/离线 Bounce。
- **长素材/流式策略**：R2-A 明确对超长素材给出推荐阈值/提示；R2-G 实现流式/分块解码或仅导出走 FFmpeg/分块 AudioWorklet，避免 2 小时音频一次性 decode 导致内存爆炸。设计要求：`AudioSourceProvider` 不假设所有音频都是常驻 AudioBuffer；预览/离线两条读取路径可替换。
- **音画同步**：提取音频源保留源时间基准；视频裁剪/移动/分割/速度变化通过同一时间线映射计算音频片段/内嵌消费区间；变速曲线/音调保持策略在 R2-B/D 的测试矩阵中验证。

## 6. 时间线引擎与事务

- **纯函数模型层**（新 `src/video/timeline.ts` 等）：
  - `resolveTimelineSnapshot(project)`：视频/音频/文本可见片段、z-order、时长、帧网格、联动关系；
  - `trimClip/splitClip/moveClip/rippleDelete/duplicateClip/replaceClip` 等纯操作：输入 Project/选择/参数 → 新 Project + 编辑摘要（供撤销/Provenance）；不访问 DOM/窗口。
  - 传统剪辑操作全覆盖（按 R2-B/D 阶段实现）：视频/图片/文字/音频/字幕的移动、出入点裁剪、分割（播放头/选区）、删除/波纹删除/闭合空隙、复制/粘贴/重复/替换、复制属性、链接/取消链接、编组、锁定、轨道排序/静音/隐藏/solo、主轨磁吸/吸附；画面属性（位置/缩放/旋转/锚点/翻转/裁剪/不透明度/混合模式）与变速/定格/倒放、关键帧/曲线、转场/滤镜/调色/蒙版/色度键等参数操作全部经纯函数或事务 action 提交，不在 UI 内偷偷改 Project。
  - 所有操作通过现有 `runProjectTransaction` 单事务提交；连续拖动使用 coalesceKey（按操作/对象）与 `UNDO_COALESCE_MS` 策略；音频/MIDI 旧操作保持原 label/合并行为。
- **选择上下文**：扩展 EditorContext：视频轨/片段多选、当前帧、时间选区、字幕段选择、Caption 焦点、当前工作区；不写入工程 schema。
- **链接与联动**：视频 clip 与内嵌音频默认同生共死（移动/裁剪/删除同步）；“分离音频”生成独立 AudioClip 并保留 link group；链接关系作为可选 `linkGroupId`（v13）或由 clip 自身 audio part 统一求值。波纹编辑（ripple）要明确影响哪些轨道（主轨磁吸/所有解锁轨道联动，配置）。
- **吸附**：时间线吸附候选 = 帧边界、其他片段边缘、播放头、标记/节拍点、字幕起止；像素阈值换算秒；主轨磁吸/闭合空隙为视频工作区选项。
- **复合片段**：`CompoundClip` 持有子序列（或 child project fragment）与内部编辑入口；外部变换/时长作用于整体；渲染时递归求值（深度限制/环检测）。R2-D 之后实现，schema 先预留。
- **Diff/事务快照**：当前 `snapshotProject` 仅剥离 AudioBuffer；视频媒体不存 buffer，快照保留 id/元数据即可；确保视频帧/解码缓存绝不进入 history 快照。

## 7. 离线导出管线

### 7.1 ExportPlan

```ts
interface ExportPlan {
  sequenceId?: string
  range?: { startSec: number; endSec: number } | null
  video: {
    width: number; height: number; fps: number
    codec: 'h264' | 'hevc'?; bitrateMode: 'crf'|'vbr'|'cbr'; quality/bitrate
    pixelFormat: 'yuv420p'; colorSpace: 'bt709-sdr'
    hardwareAcceleration?: 'auto' | 'off' | 'prefer'
  }
  audio: { codec: 'aac'|'pcm_s16le'|...; sampleRate: 48000; channels: 2; bitrate: 192|320 }
  container: 'mp4' | 'mov' | 'wav' | 'mp3'
  subtitle?: { mode: 'none'|'burn'|'sidecar'; format?: 'srt'|'vtt' }
  outputPath: string
}
```

- 预览/导出共用 `renderFrame(project, time, size, options)` 与关键帧/颜色/蒙版求值函数；导出时冻结 Project 快照，编辑被禁止或导出独立快照（仍可继续 UI 浏览），避免导出中改动导致帧不一致。
- 帧数=序列/范围按 fps 精确取整；音频用现有离线 Bounce 生成 48k/16bit 或 24bit WAV（视频音轨 + 独立音频 + 内嵌音频统一混音），最后按视频时长裁剪/补静音；`-shortest` 仅作兜底，主进程按帧数/采样数控制。
- **FFmpeg 帧管线（首选）**：
  - 渲染器渲染每帧到 RGBA/目标格式，通过 `MessageChannelMain`/可转移 `ArrayBuffer`（或主进程本地回环流，R2-0 基准选定）送入主进程，`ffmpeg` 以 `rawvideo` 为 stdin，同时输入音频 WAV；参数示例：
    `-f rawvideo -pix_fmt rgba -s WxH -r fps -i pipe:0 -i audio.wav -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k -movflags +faststart -shortest out.tmp.mp4`
  - 背压：ffmpeg stdin 写满时暂停渲染（主进程感知 drain 后发窗口/credit），避免内存堆积；每帧/每秒发 progress（0..1、eta、当前帧/总帧）。
  - 取消：停止渲染、关闭 stdin、杀子进程树、删除临时文件；写入目标先 `.tmp` 再 rename，失败不覆盖已有目标。
  - 硬件编码可选（如 h264_nvenc/qsv/amf 可用并验证；默认 software libx264 保证可复现，用户可在首选项选择）；验证失败自动回退软件并告知。
  - 音频与视频并行：音频离线 Bounce 可先完成写临时 WAV，再视频帧渲染/编码；对长片可将音频先做减少等待。
  - 字幕：`burn` 方式由合成器绘制进帧（与预览一致）；`sidecar` 直接写 SRT/VTT。
- **导出扩展**：
  - 仍支持 WAV 16/24bit 44.1/48k、MP3、MIDI、MusicXML（回归现有 R1-D）；
  - 新增导出当前帧 PNG/JPG、音频分离轨（WAV/MP3）、批量导出多版本/多范围（队列并发可配，默认串行保证性能）；
  - `ExportQueue` 持久化到应用级“未完成导出”记录？至少作业状态在 session store 可查看/取消/重试；崩溃后清理临时文件。
- **验证**：`ffprobe` 断言容器/流/分辨率/fps/时长/码率/音频参数；抽帧 RGB/像素均值/哈希对比预期色块/文字区域；音频解码 RMS/频率/响度/时长；E2E 用真实落盘 MP4。

## 8. 音频与视频融合设计（含视频→DAW 提取桥）

- 现有 `AudioEngine` 扩展输入源：
  - `AudioClip` 仍从 SourceMedia 音频缓冲加载（包括由视频提取转正后的独立音频源）；
  - `VideoClip` 内嵌音频通过提取缓存解析为音频源，在 AudioEngine 中作为轨道效果链的一部分参与混音；
  - **实时**：视频元素静音，用提取/解码音频经 WebAudio 调度（保持音频时钟/效果/静音/solo/音量自动化/ducking 一致）；无音频流的视频不产生音频节点；
  - **离线**：`Bounce`/音频导出构建同一混音图，把视频 clip 内嵌音频（或独立提取的 AudioClip 优先）按 sourceIn/offset/speed/volume/effects/sends 渲染进 WAV；输出给导出 mux。
- **提取到 DAW 的完整流程**：
  1. 用户在视频片段/轨道选择「提取音频」→ 对话框选择模式（`linked-copy` 保留原视频音频并生成音频片段/`split-independent` 生成独立音频片段并把原视频内嵌音频静音/断开/`audio-only` 仅保留音频/隐藏视频等）；范围默认可见片段/所选时间线范围，可生成到现有/新建音频轨。
  2. 主进程提取/缓存（可复用已有提取缓存；不同视频片段共享同一 SourceMedia 时共享源，裁切/变速映射到 audio clip 参数）；事务生成 `AudioClip`/必要时新 `SourceMedia(kind:'audio')` 并维护 linkGroupId/来源；
  3. 界面自动切到/提示「音频工作区」，提取音频在现有波形编辑器/多轨/效果/混音/自动化/批处理中可编辑；编辑/保存/重开/撤销/重做正常；
  4. 导出视频时音频求值规则：若时间线存在独立/提取音频片段则消费该音频（原视频关联音频已静音/断开或按模式），否则消费视频内嵌关联音频；混音与现有 Bounce 完全同源；
  5. 失败（无音频流/解码/空间/取消）不影响原视频片段，提示可读；缓存可清理/转正；保存时未转正缓存的处理明确（建议自动转正到工程 media 或提示用户，R2-0/设计冻结）。
- **视频编辑音频参数**：视频 clip 的 `audio.gain`/muted/fade 与独立音频参数共享格式/自动化映射；不重复造第二套混音器。
- **性能**：短/中视频音轨提取/解码缓存；多个视频 clip 共用同一 SourceMedia 时共享缓存；音轨在长片中按需解码/流式策略（§5.3）。
- **响度/质量**：导出前可选响度分析/提示（集成 LUFS/true peak）；AAC 编码参数与 WAV 混音分离；不声称经过广播认证，仅显示监测值。
- **已有音频工具复用**：效果注册表/离线 Process/批处理/降噪/声道映射/硬件偏好继续沿用；视频导出音频路径必须调用同一离线混音算法，E2E 用 440Hz/噪声/多轨音量/声像/效果链做 golden 对齐。
- **提取后衔接验收**：E2E 必须有「导入含 440Hz 音轨的视频 → 提取音频到音频轨 → 在 DAW 中应用效果/改音量/裁剪 → Bounce 音频指标 → 导出视频断言视频音频一致且无原视频双声 → 保存重开/撤销」。

## 9. 字幕、文本与转写编辑设计

### 9.1 字幕工作流

1. **手动创建/编辑（默认核心，无需任何 AI/语音服务）**：文本片段或字幕轨添加；双击/右侧编辑文本；时间线拖动/裁切/拆分/合并；样式批量应用；安全区参考线；手动录入字幕/时间轴对齐始终可用。
2. **导入 SRT/VTT（本地解析，不联网）**：主进程读取文本（UTF-8/编码检测）、解析器纯函数 → 字幕片段（保留时间/文本，样式默认），作为单事务插入，可撤销；解析错误给出具体行号/原因。
3. **自动字幕（专用 ASR 服务，独立配置）**：用户在字幕/音频/视频面板显式触发（显示将发送的音频/时长/服务/模型；可先提取音频）；`SpeechServiceManager` 处理分块/异步/进度/取消/超时，返回分段/词级结果 → 可校对预览（文本/断句/时间/置信度/错误）→ 用户接受生成字幕片段 + TranscriptDocument；取消/拒绝不写工程；**不依赖 LLM/+AI 助手**。
4. **翻译/双语（可选翻译服务/LLM）**：翻译 provider 基于字幕/转写文本；保留时间对齐；生成第二字幕轨/双语双行样式；文本可编辑；不改变原字幕（可切换显示）；手动翻译/导入双语字幕始终可用。
5. **TTS 配音（专用 TTS 服务，独立配置）**：文本/字幕片段生成旁白/配音，选择 provider/音色/语言/语速等，先试听预览，接受后作为独立音频源/音频片段（可关联字幕）；批量逐句/逐段合成与替换/撤销；无 TTS 配置时仍可手动录音/导入配音。详细设计见 `speech-services.md`。
6. **字幕样式/包装**：样式预设（字体/字号/描边/阴影/背景/位置/安全区/关键词高亮规则）；高亮关键词可由本地规则（停用词/强调词/用户选择）或助手建议生成，接受后作为属性/文本范围记录；所有样式在导出与预览同源。

### 9.2 转写编辑（转写驱动剪辑）

- 源视频/音频先有转写：来源可为手动录入、导入 SRT/VTT、专用 ASR 服务结果（不是必须 LLM）；每个词有 start/end/confidence。
- 编辑操作（本地规则/手动，不依赖 +AI 助手）：
  - 用户选择删除词/句/区间，或使用本地规则检测“填充词/长停顿/重复/重说”候选列表逐项确认；
  - `TranscriptCutService` 将选中的源时间区间映射到时间线 clip（考虑已有分割/偏移/速度/变速/链接）；
  - 生成 `CutPlan`（保留区间集合、涟漪/闭合空隙、是否联动字幕/音频/视频、关键帧/字幕随动策略）；
  - 预览（可在临时/只读 overlay 或直接未提交 tracked preview）→ 接受为单事务（或拒绝）；撤销恢复全部联动片段；
  - 删除后字幕需重新对齐：保留 word timestamps 映射；被删字幕片段相应移除/缩短；外部导入字幕不强制联动但提示。
- **LLM 建议（可选 +AI）**：更语义化的删减/重排/重点建议由 LLM provider 生成带时间码候选列表，只作建议，经用户预览/接受，禁止自动改工程；未配置 LLM 时本地规则/手动完整可用。
- **自动解说/脚本粗剪**：输入脚本/主题或已有转写 → 生成场景/口播建议 → 匹配现有素材/字幕/配音（LLM/媒体服务可选）→ 生成故事板/时间线草稿；所有输出经预览/接受入轨。

## 10. 三层 AI 架构：专用媒体服务 / +AI 助手 / 生成服务

> 核心边界：**专用媒体服务不是助手的一部分；+AI 助手也不拥有媒体模型。** 传统编辑功能在无任何 AI 配置时完整可用。

### 10.1 专用语音服务（ASR/TTS）概述

详细字段、厂商 adapter、分块/异步、IPC 与 UI 见独立文档 [speech-services.md](speech-services.md)。设计要点：

- **独立设置页/配置模型**：`UserConfig.speechServices`（应用级，不写工程）按 `asr` / `tts` 分开配置 provider 条目；每条含 provider、label、enabled/default、region/workspace、endpoint、凭证引用（加密存储）、model、语言/默认音色/格式/采样率/超时/并发等；支持多 provider 与默认选择。
- **统一内部接口 + 厂商 adapter**：

```ts
interface SpeechAsrProvider {
  capability: {
    sync: boolean; async: boolean
    maxDurationSec?: number; maxFileBytes?: number
    inputFormats: string[]; localUpload: boolean; urlInput: boolean
    wordTimestamps: boolean; confidence: boolean; diarization?: boolean
    languages?: string[]; models?: string[]
  }
  testConnection(config): Promise<SpeechTestResult>
  recognize(request: AsrRequest, ctx: JobContext): Promise<NormalizedTranscript>
}
interface SpeechTtsProvider {
  capability: {
    formats: string[]; sampleRates: number[]; maxCharsPerRequest: number
    streaming?: boolean; clone?: boolean; voicesDynamic: boolean
  }
  testConnection(config): Promise<SpeechTestResult>
  listVoices?(config): Promise<VoiceInfo[]>
  synthesize(request: TtsRequest, ctx: JobContext): Promise<TtsAudioResult>
}
```

- **主进程统一执行**：`SpeechServiceManager` 负责凭证解密、请求签名/鉴权、限频/并发、同步/异步轮询、长音频分块与偏移合并、TTS 长文本按句/段拆分与拼接、临时 URL 立即下载、进度/取消/超时/错误映射、归一化 `TranscriptDocument`/音频 WAV/压缩源。
- **内置 adapter（按阶段）**：
  - 腾讯云 ASR：一句话（短音频同步，≤60s/≤3MB 等按官方限制）与录音文件识别（异步 CreateRecTask，长音频/轮询或回调）；SecretId/SecretKey（TC3 签名）配置/测试。
  - 腾讯云 TTS：基础 TextToVoice（短文本/音色/格式）、长文本 CreateTtsTask（≤10 万字符异步）；音色列表缓存/试听；按能力分块合并。
  - 阿里云百炼/千问 ASR：Qwen-ASR（同步/OpenAI 兼容或 DashScope）与文件转写异步；Endpoint/WorkspaceId/地域/API Key；按模型声明时长/大小限制。
  - 阿里云百炼/千问 TTS：Qwen-TTS/Qwen-Audio-TTS 等（音色/格式/最大长度随模型）；DashScope API Key/地域。
  - `openai-compatible-audio`（`/v1/audio/transcriptions`、`/v1/audio/speech`）与 `local-whisper`（用户自备本地服务）作为可扩展 adapter；不默认依赖。
- **不把不同厂商硬做同一 HTTP**：配置 UI 按 adapter 生成字段；adapter 暴露 capability 供 UI 限制/提示；例如长音频、TTS 文本长度超限由管理器按 provider 限制调分块策略。
- **直接功能入口（不依赖 LLM）**：字幕工作区「自动识别」/「文本合成语音」、音频面板「提取音频→识别/配音」、片段右键；结果预览/校对→接受落时间线/撤销；没有配置语音服务时显示原因/入口与手动替代（手打/SRT/VTT/导入音频/录音）。
- **隐私与安全**：`safeStorage`/DPAPI 或主进程密钥存储加密敏感字段；密钥只存应用级、掩码显示、不进入 renderer/工程/日志；调用前显示 provider/模型/将发送的音频/文本/费用提示；长音频分块上传需明确；临时下载缓存可清理；不自动重试收费调用。
- **与助手关系**：`+AI` 助手如已配置，可通过工具调用“已配置的 ASR/TTS”系统能力（例如“给这个视频自动字幕并生成配音”），但该工具执行仍走 SpeechServiceManager 的预览/确认；未配置 LLM 或禁用助手时，语音服务 UI 照常可用。

### 10.2 `+AI` 助理（LLM Agent，可选）

- 复用现有 Mondo 助手配置（OpenAI 兼容 LLM、系统提示、会话存储、工具注册表、AI 工具 preview/accept/reject、Provenance、Skills）。**不新增模型类别到该配置**，不把 ASR/TTS/视频生成 key 混入 LLM 配置。
- **工具面（扩展现有 Tool 框架）**：读取/修改既有系统能力，而非复制实现：

| 工具（草案） | 类型 | 行为/预览 |
|---|---|---|
| `video_get_timeline` | read | 时间线结构/选择/字幕/转写摘要 |
| `video_update_clip`/`video_trim_clip`/`video_split_clip`/`video_delete_range` | write-preview | 调用传统时间线纯函数；diff + 画面/时间线预览，单事务 |
| `video_set_playback_speed`/`video_set_transform`/`video_add_keyframe`/`video_add_transition`/`video_apply_filter` | write-preview | 画面/速度/转场/滤镜/关键帧系统能力 |
| `audio_extract_from_video` | write-preview/io | 触发提取音频到音频轨/模式选择；预览目标轨道与链接；接受单事务 |
| `audio_duck_bgm` | write-preview | 生成旁白闪避自动化曲线建议，预览后接受 |
| `caption_generate` / `caption_import` / `caption_edit` / `caption_translate` | write-preview/io | 若已配置 ASR/TTS/翻译服务则调用其管理器；草稿预览/校对/接受 |
| `speech_synthesize` | write-preview/io | 调用已配置 TTS 生成配音草稿试听→接受入轨 |
| `export_video`/`export_batch` | io | 生成导出计划摘要/确认，队列状态/取消；不得静默覆盖 |
| `storyboard_*`/`media_generate_asset` | write-preview/io | 若对应媒体服务已配置；生成草稿资产/分镜，先预览/成本/许可确认，不属于助手自身模型 |

- 所有写工具必须有 `manualPath`、`docsAnchor`、exposure、`requiresPreview`；扩展命令/工具审计/能力目录/帮助。
- **预览/安全事务**：试运行事务 + 时间线 diff/合成预览/字幕稿/试听；接受才提交（单事务 Ctrl+Z 回退）；拒绝/失败/取消/过期快照无副作用；需要收费媒体服务/覆盖文件/上传素材的操作必须明确用户确认。
- **Skills**：沿用 `~/.mondo/skills/<id>/SKILL.md` 与应用级用户技能机制；技能是流程/上下文提示，不携带密钥也不直接发网络；提供示例技能（口播精剪、横转竖、双语字幕、音乐卡点、批量导出）；本地创建/编辑/启停/导入导出，不做云商店。
- **降级**：无 LLM 时所有手工功能/专用语音服务正常；助手不可用时错误可读；模型输出不当作执行结果，仅工具调用结果更改工程。

### 10.3 媒体 AI 生成/翻译/视觉服务（独立类别，不属助手）

- 同一应用级「媒体服务」框架可承载独立类别：`translation`、`vision`（主体/场景/OCR/embedding）、`image-gen`、`video-gen`、`music/audio-gen`、`background-removal/upscale/interpolation`（按阶段评估）；**完全独立于 LLM 助手**，每类 provider/adapter/capability 独立配置与测试。
- 统一任务生命周期：提交/排队/进度/取消/超时/失败/下载校验/转存；输出先进入生成资产草稿区（带 provider/model/提示词摘要/成本/许可提示/临时文件），用户预览接受后才导入工程 SourceMedia；拒绝/取消清理临时资产。
- **媒体生成（R2-F，后置）**：图像/视频/音频/音乐生成 provider 适配；提示词可来自分镜/字幕/脚本；参考图/首尾帧等按 provider capability 声明；不内置付费服务凭证/素材库；不自动上传工程素材，若任务必须上传参考素材则明确列出并确认。生成内容来源/许可/水印/合规提示进 UI/应用日志。
- **视觉分析/超清/补帧/抠像/数字人/口型等**：作为后期独立 provider 类别评估，不影响传统剪辑/手动蒙版/色度键/关键帧/调色/音频能力；不提供未配置的假入口。

### 10.4 分镜画板与多版本（工作台，独立于助手）

- 数据模型草案（v14 或应用级草稿）：`StoryboardDoc { id, title, brief, cards: SceneCard[] }`，`SceneCard { id, order, scriptText, visualPrompt?, assetIds[], audioIds[], subtitleDraft?, durationHint?, status }`；分镜可手写，也可由 LLM/媒体服务辅助生成（可选）。
- 画板可保存为工程内可选 `storyboard` 或应用级草稿；每卡可绑定 SourceMedia/生成资产；`Send to timeline` 由纯函数生成预留片段（图/视频+文字/配音占位）组成单事务草稿，用户继续精修；脚本改动不静默覆盖已剪时间线，需明确“更新草稿/替换片段”。
- 生成资产缓存：`GeneratedAsset` 应用级记录（id, kind, file, provider, model, promptHash/可选原文, createdAt, costEstimate?, licenseNote?）；接受入工程时导入/复制为 SourceMedia 并写 `origin` 最小元数据；拒绝/删除可清理缓存。
- 多版本/批量/多序列/模板包设计见需求 WB1–WB5；不依赖助手，不强制媒体生成。

## 11. 工作区与 UI 设计

### 11.1 工作区模式（共享工程，不复制状态）

- 顶部/侧栏切换工作区（命令 `view:workspaceVideo`、`view:workspaceAudio`、`view:workspaceColor`、`view:workspaceCaptions`、`view:workspaceStoryboard`、`view:workspaceAssistant` 或等价）。
- **剪辑工作区**（R2-A 核心）：
  - 左：媒体库（项目媒体/本地导入/生成资产/音频）；中上：预览画布+传输条；右：属性/检查器（画面/音频/字幕/速度/关键帧/效果）；下：多轨时间线（视频轨在上、音频/字幕轨分区；缩略图/波形/字幕块；工具条选择/刀片/吸附/磁吸/缩放）；可折叠 AI 助手沿用现有面板。
  - 现有音频工作区（Arrange/Detail/Score/Performance/Mixer）保留；音频专有菜单/快捷键不回归。“剪辑工作区”复用同一时间线数据与选择模型，不为视频另起一套工程。
- **调色工作区**：预览+调色面板（基础/曲线/色轮/HSL/LUT/hsl）+可选示波器（后续）；调色预览/导出同一 shader。
- **字幕工作区**：预览+可编辑字幕表/时间线+手动文本编辑+样式面板+批量操作；独立「识别字幕（ASR）」「朗读/配音（TTS）」「翻译」按钮/设置入口；未配置服务提示配置入口且保留手打/SRT导入路径；不依赖助手面板。
- **分镜画板**：卡片/画布+脚本/生成/素材绑定+送入时间线；可完全手动，也可由 LLM/媒体服务辅助。
- **音频工作区联动**：从视频/剪辑工作区「提取音频」后自动选中该音频片段并可一键切到现有音频工作区（波形/效果/混音），保留返回剪辑/视频工作区入口；提取音频清晰显示来源视频/链接状态。
- UI 组件拆分：避免把现有 `ArrangeView` 改成巨型组件；新增 `VideoWorkspace` 或复用扩展的 `TimelineSurface`/`PreviewCanvas`/`Inspector`；通过能力注册表暴露命令与控件元信息。
- 命令/快捷键：`video:import`、`video:split`、`video:rippleDelete`、`video:toggleSnap`、`video:export`、`caption:add`、`caption:importSrt`、`color:applyLut` 等；确保与现有快捷键冲突检测、帮助锚点和菜单渐进披露一致。

### 11.2 首选项扩展（应用级）

- 视频：默认画布比例/分辨率/帧率、代理开关/分辨率/生成策略、硬件加速/编码器偏好、预览降分辨率策略、导出默认格式/码率/路径；
- 媒体：导入默认 managed/linked、提取音频缓存/转正策略、缓存上限/清理、恢复媒体策略；
- **语音服务（独立分页，与 AI 助手分开）**：
  - **ASR** 子页：provider 配置（腾讯云语音识别/阿里云百炼 Qwen-ASR/OpenAI 兼容/local Whisper/custom）、凭证（SecretId/Key 或 API Key，加密/掩码）、区域/Workspace/模型、默认语言/时间戳/标点、测试/配额提示；
  - **TTS** 子页：provider（腾讯云语音合成/阿里云 Qwen-TTS/OpenAI 兼容 TTS/local/custom）、凭证/区域/模型、默认音色（动态获取/试听）/语言/格式/采样率/语速、长文本分块提示、测试合成；
  - 未启用/未配置状态清晰；绝不把密钥写入工程或渲染器持久化明文；
- **AI 助理（LLM，独立分页/沿用现有）**：仅聊天/工具调用模型、超时/温度、允许工具/场景；不承载 ASR/TTS 凭证；
- **媒体 AI 服务（独立分页，可选）**：翻译/视觉/图像/视频/音频/音乐生成等 provider 单独类别、费用/隐私/能力/开关（按阶段）；配置不写工程 schema。

## 12. 存储、缓存、恢复与迁移

- **项目目录 v12+**：`project.json`（含 canvas/sequence/tracks/clips/name/version/media）；`media/`（受管音频/视频/图片；视频保留原扩展或规范容器）；`effects`/模板等如需要；代理/转写缓存不放工程（除非选择内嵌转写 JSON）。
- **Save As**：复制项目媒体（流式）；不修改原目录；冲突确认/失败可读错误（继承 R1-D）；大文件进度/取消。
- **原子性**：媒体先写临时再 rename，JSON 最后原子写；导出写 `.tmp` 再 rename；崩溃清理残留 `.tmp`。
- **恢复**：自动恢复快照保存 project JSON + 媒体引用清单/路径（不重复复制大媒体；managed 媒体在项目内已有/导入临时区），恢复后执行缺失媒体检测与重链；恢复/丢弃/正常退出合同继承 R1-C 并扩展视频/媒体。
- **缓存策略**：`userData/cache/{thumbs,proxies,waveforms,audio-extract,exports-tmp,ai-downloads}`；容量上限/LRU 清理；显示占用/清理按钮；素材校验变化使缓存失效。
- **旧工程兼容**：v1–v11 流程不变，打开时迁移到 v12 只在内存/保存时升级；旧音频 E2E 35 项/504 单测必须通过。

## 13. 性能、并发与稳定性

- **异步纪律**：媒体探测/复制/代理/提取/导出子进程全部主进程异步 job + 取消/进度；renderer 不 `await` 整文件同步读；大列表使用缩略图懒加载。
- **线程/进程**：FFmpeg jobs 并发默认 1–2（可配置）；导出与代理生成不能同时抢 CPU/GPU 导致预览崩溃；导出期间预览可选暂停/降级并在 UI 提示。
- **内存**：视频帧纹理池限制；视频元素池/解码缓冲上限；音频缓存预算（源音频/提取音频可 LRU 淘汰；导出按需逐个读取）；长期项目媒体仅元数据。
- **崩溃隔离**：渲染器/主进程错误日志沿用 R0-Y；导出/代理子进程崩溃不拖垮应用，任务失败可重试/清理；GPU context lost 重建或回退。
- **性能基准**：扩展 `tests/e2e/perf` 或新增 `perf-video`（R2-A 起）：代理预览帧率/内存、1080p 10s 导出时间、4K 素材代理时间、撤销快照 size/CPU；固定输出 `MONDO_PERF`/JSON 供回归。
- **R2-0 基准门**：先运行 FFmpeg frame-pipe、WebCodecs、Canvas/WebGL 小原型，冻结“支持机器范围与数值门槛”，避免先承诺不现实指标。

## 14. 测试与验收架构

1. **纯函数单测**：时间线操作/帧网格/吸附/波纹联动、关键帧插值与曲线、颜色/LUT/蒙版数学、字幕解析/序列化、ExportPlan→帧参数、转写区间映射、schema 迁移。
2. **Schema fixture**：`schemaHistory.test.ts` 扩到 v1–v12+，新增 v12/v13 fixture（含视频/图片/文字/内嵌音频/关键帧），旧 v11 SourceMedia 字段完整保留；迁移后保存往返；损坏/缺字段默认值。
3. **媒体工具链测试**：真实小视频 fixture（脚本生成：彩色/时间码/正弦音/无声/旋转/带音轨/损坏文件），验证 probe、提取、代理、导出；无 ffmpeg 时的错误/诊断；工具链缺失不崩 app。
4. **视频 golden**：固定序列（色块/帧号/文字/移动键帧/变速/叠化/音频 440Hz/880Hz/响度）导出 MP4 → ffprobe 断言流/帧率/时长/编码，抽取关键帧像素/颜色/文字区域或 frame hash、音频 WAV/PCM 指标；音频与既有 Bounce golden 对齐；确定性（同输入/软件编码结果可重复）。
5. **真实 Electron E2E**：每阶段新增垂直闭环（真实打开文件对话框、拖拽/命令面板/属性面板操作、等待导出落盘、ffprobe/产物断言、保存/重开/撤销/缺失重链/恢复/取消/错误路径、console/pageerror=0）；含安装版 smoke（R2-G）。
6. **专用 ASR/TTS 服务接入**：独立配置 UI/加密凭证、`SpeechServiceManager`/adapter 能力描述、同步/异步/分块/轮询、归一化/校对；provider 具体字段/限制/取消/错误见 `speech-services.md`；真实云只人工 opt-in。
7. **传统编辑与 +AI 助手隔离测试**：无 LLM/无语音配置时全部传统剪辑/字幕手动/SRT/音频提取/导出可通过；+AI 工具调用只产生预览/事务；不提议客户端持有 provider 密钥。
8. **性能/稳定性/安装**：基准、长时/大文件/并发导出取消、恢复/取消；NSIS 打包包含运行时工具链/许可/体积回归；安装版视频导入导出 smoke。

## 15. 风险与缓解

| 风险 | 影响 | 缓解/决策点 |
|---|---|---|
| 浏览器/Electron 编解码差异、H.264/AAC 支持与硬件差异 | 无法打开/导出某些素材或性能差 | R2-0 FFmpeg 侧车主路径 + WebCodecs 备选；真实 fixture/probe；明确支持格式与失败提示；软件回退 |
| FFmpeg 许可/安装包体积 | 分发合规/安装包变大 | R2-0 许可评估（LGPL/GPL）、仅打包必要二进制/文档/许可；必要时可配置外部路径；记录体积回归 |
| 视频帧传输/IPC 吞吐 | 导出慢/内存高/UI 卡 | 帧管线背压、编码压缩（WebCodecs）或原生滤镜直通、限制并发、导出期间降级预览；基准先行 |
| 音画同步与时间精度 | 漂移/口型不同步/导出时长错 | 音频时钟主导、帧网格事务、统一时间线求值、长短片同步测试、导出按帧/采样精确裁剪 |
| 长视频/大文件内存 | OOM/卡顿 | 代理、按需解码、提取缓存 LRU、长素材流式策略；R2-A 限制/提示，R2-G 再扩展 |
| GPU/驱动差异 | 预览错色/黑屏/崩溃 | WebGL 能力检测/上下文丢失恢复/CPU 回退；色彩 shader 测试；硬件矩阵人工验收 |
| Schema 膨胀/迁移回归 | 老工程打不开/数据丢失 | 每切片迁移测试、v1–v11 fixture 持续；不把缓存/转写临时状态写工程；R1 保存/恢复/缺失媒体回归 |
| ASR/TTS 服务/云端差异 | 配置复杂、限额、异步结果丢失、费用/隐私风险 | 专用 provider 管理/adapter 能力声明、分块/轮询/取消、密钥加密主进程、Mock 合同测试、真实云人工验证、明确上传范围/手动替代 |
| AI 助手与媒体服务边界混淆 | 功能耦合、空工具、错误期待 | 三层架构文档/任务隔离；无 AI 配置下传统功能/语音服务可独立可用；助手只调用已注册工具/已配置服务；生成服务单独阶段 |
| 音色克隆/数字人/生成版权 | 合规风险 | 显式授权确认；provider 条款透明；生成来源/许可提示；不内置无授权素材/音色；保留人工审核 |
| 范围爆炸/工期风险 | 每阶段不能验收 | 阶段垂直切片、每阶段退出条件、非目标明确、先 R2-A 可用闭环后 AI/专业能力；不把模型类增强当阻塞项 |

## 16. 目录与模块建议（实现期）

```text
src/
  video/                    # 纯模型：序列/时间线/片段操作/关键帧/颜色/蒙版/转场/ExportPlan
  video/__tests__/
  captions/                 # SRT/VTT 解析序列化、转写编辑映射、字幕样式
  state/                    # 现有 projectStore 扩展；jobs/preview/asset cache stores（不把缓存写工程）
  components/video/         # VideoWorkspace/Timeline/Preview/Inspector/Caption/Storyboard 组件
  ai/                       # 扩展现有 tools/toolRegistry/skills；provider 客户端/IPC 类型
electron/main/
  mediaToolchain.ts         # ffmpeg/ffprobe 封装、路径/日志/超时/错误
  mediaJobs.ts              # 探测/导入复制/代理/提取音频/导出作业与取消/进度
  projectIO.ts              # v12 保存/加载/流式媒体拷贝/原子提交（或扩展现有 index.ts 职责）
  speechServiceManager.ts   # ASR/TTS 配置/凭证加密/能力/任务/归一化
  speech/tencent.ts         # 腾讯云 ASR/TTS adapter
  speech/aliyunBailian.ts   # 百炼/千问 ASR/TTS adapter
  speech/openaiAudio.ts     # OpenAI 兼容音频 adapter（可选）
  mediaAiServices.ts        # 独立类别：翻译/视觉/生成（不属助手；按阶段）
  aiAssistantProxy.ts       # 仅 LLM 助手请求/密钥隔离/工具桥（不含 ASR/TTS/生成模型）
resources/media-tools/      # R2-0 选定后放入工具链（打包 extraResources，含许可文件）
resources/media-ai-models/  # 后续可选本地模型（不默认捆绑/下载）
tests/e2e/helpers/video.mjs # 测试视频生成/ffprobe/帧断言/音频断言
tests/e2e/video-*.e2e.mjs   # R2 垂直 E2E
tests/e2e/speech-mock-server.mjs # 可选本地 mock HTTP 服务验证 adapter/请求/取消
```

- 保持 `src/video` 纯函数、可单测；UI 只经命令/Store/事务；Main 不持有业务选择状态。
- 打包：`electron-builder.config.cjs` 增加媒体工具链/许可 extraResources（R2-0/F 冻结）；暂存守卫更新允许清单并继续禁止源码/测试进入 asar；安装包验证扩展视频导入导出。

## 17. 待 R2-0 冻结的决策项

1. FFmpeg/ffprobe 的具体来源、版本、许可（LGPL/GPL）与打包路径；备选 WebCodecs 主路径的基准结果。
2. 导入默认 managed copy vs linked 的策略默认值、目标用户磁盘预期、Save As 大文件策略。
3. 长音频提取/解码内存门槛与流式方案。
4. 视频导出主路径（FFmpeg frame-pipe vs WebCodecs + muxer）及 ICC/色彩工作流范围（R2 仅 sRGB 8-bit 先确认）。
5. schema v12 最终字段/统一 tracks 持久化形式与迁移影响面（需 R2-0 技术验证与 fixture 评审）。
6. 专用语音服务 adapter 首批范围/配置字段（腾讯云、百炼 Qwen、OpenAI 兼容/本地）与密钥加密方案；见 `speech-services.md`。
7. `+AI` 助手工具元数据/预览 diff/时间线上下文扩展；只做 LLM 工具调用，不把 ASR/TTS/生成模型放入助手。
8. 视频工作区交互细节（时间线复用 vs 新视图、轨道顺序/快捷键盘映射、提取音频按钮位置/切工作区流程）经用户可用性走查确认；传统剪辑各功能（变速/画面/滤镜/裁剪/调色/蒙版等）优先于 AI/生成线实现。
