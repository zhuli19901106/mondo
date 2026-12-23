# R2-C 文本/字幕与语音服务技术设计

> 状态：与实现同步冻结（2026-12-23）。范围：R2-C1 文本/字幕传统核心、R2-C2 语音服务框架/配置、R2-C3 ASR、R2-C4 TTS；R2-C5 转写编辑/翻译为可选后续。schema v14。

## 1. 数据模型（schema v14）
- `src/video/textModel.ts`：`TextStyle`（fontFamily/fontSize/fontWeight/italic/color/backgroundColor/backgroundOpacity/outlineColor/outlineWidth/shadow/shadowColor/shadowBlur/align/verticalAlign/lineHeight/letterSpacing/padding/boxWidth/safeMargin）、`TextClipData`、5 个预设与批量应用纯函数。
- `src/video/model.ts`：`VisualTrackKind='video'|'subtitle'`；`VisualClipKind='video'|'image'|'text'`；`VisualClip.text?: TextClipData`。
- `src/video/transcriptModel.ts`：`TranscriptWord`/`TranscriptSegment`/`TranscriptDocument`，规范化/去重/排序；`Project.transcripts?: TranscriptDocument[]` 可选持久化到工程 JSON（不存密钥/原始音频）。
- `src/project/schema.ts`：`PROJECT_SCHEMA_VERSION=14`，新增 `migrateV13ToV14`（规范化 visualTracks/文本样式/转写文档）；`toPersisted`/`fromPersisted` 与 v1–v13 fixture 矩阵保持兼容；音频媒体保存时合并 `project.media` 元数据（保留 `origin`/storage）。
- 音频生成来源：`SourceMedia.origin = { kind:'generated', provider, model, createdAt }`；TTS 生成的 WAV 作为普通受管音频媒体保存/重开。

## 2. 时间线纯函数（`src/video/timelineOps.ts`）
- 轨/片段：`addVisualTrack(kind)`、`addSubtitleClip`、`addVisualClip`（拒绝 subtitle 轨/text 片段）、`moveVisualClip`（校验字幕轨/非字幕轨兼容）、trim/split（文本 sourceIn=0）。
- 文本：`setTextClipContent`、`setTextClipStyle`、`applyTextStylePresetToClip`、`applyTextStyleToAllTextClips`、`mergeTextClips`（同轨多选按时间拼接文本，重叠校验）、`replaceTextClipContents`（全部未锁定文本查找替换）、`nudgeVisualClips`（按帧微调）。
- 字幕导入：`importSubtitleCues`（自动创建/复用字幕轨，按 cue 起止创建文本片段）。
- 所有操作不可变返回 `VisualEditResult`，失败返回 `changed:false + warning`；单事务由 Store `runVisualTimelineOp`/`acceptSpeechTranscript` 提交到统一撤销历史。

## 3. 同源渲染
- `src/video/evaluate.ts`：text 层 `sourceSize=canvas`、`missingMedia=false`、`sourceTimeSec=0` 并传播 text/style。
- `src/video/compositingPolicy.ts`：存在文本层强制 Canvas2D。
- `src/video/canvasCompositor.ts`：`drawTextLayerWithCanvas2D` 负责换行测量、背景、描边、阴影、对齐、安全区、转场 wipe 裁剪、filter/blend；预览 `renderFrameToCanvas2D` 与离线导出 `frameExport` 共用该函数；WebGL/预览运行时跳过 text 媒体源加载。
- Subtitle/文本不依赖媒体解码即可预览导出；清空/缺失媒体不产生“缺失媒体”警告。

## 4. 字幕解析/导出
- `src/video/subtitles.ts`：`parseSrt`/`parseVtt`/`parseSubtitleContent`（BOM/CRLF、SRT/VTT 时间戳、VTT NOTE/STYLE/REGION 跳过、WebVTT 头校验、错误数组）、`serializeSrt`/`serializeVtt`、`textClipsToSubtitleCues`、`inferSubtitleFormat`。
- `src/video/subtitleActions.ts`：UI/命令共用导入（`dialog:openSubtitle` → `importSubtitleContent`）与导出（`dialog:saveSubtitle` → `writeFile`）；导入错误/部分跳过通过通知反馈。
- IPC：`dialog:openSubtitle` / `dialog:saveSubtitle`（主进程对话框，返回文件内容或路径，不暴露任意文件系统能力）。

## 5. 语音服务框架（主进程）
- `src/api/speechApi.ts`：renderer/main 共享类型 `SpeechProviderKind`（mock/openai-compatible/tencent-cloud/aliyun-dashscope）、`SpeechProviderPublic`（无密钥原文，仅 has/masked/storage）、`SpeechProviderInput`、`SpeechAsrRequest/Result`、`SpeechTtsRequest/Result`。
- `electron/main/speechStore.ts`：`~/.mondo/speech.json`；provider 上限 16；默认 mock provider；密钥 `safeStorage` 可用时 `enc:`，否则明确 `plain:` 降级；公开视图 `apiKeyMasked/secretKeyMasked/secretIdMasked`；默认 ASR/TTS 互斥维护与停用清理；禁止所有 provider 被停用；旧/坏文件容错。
- `electron/main/speechService.ts`：
  - `openai-compatible`：`POST {base}/audio/transcriptions`（multipart，verbose_json）与 `POST {base}/audio/speech`（JSON，response_format=wav）。
  - `tencent-cloud`：主进程 TC3-HMAC-SHA256 签名，`SentenceRecognition`（2019-06-14，Data base64/WordInfo/SubServiceType）与 `TextToVoice`（2019-08-23，Codec=wav/SampleRate=16000）；Response.Error 错误映射；SecretId/SecretKey 缺失拒绝。
  - `aliyun-dashscope`：Bearer API Key + 可选 `X-DashScope-WorkSpace`，`/api/v1/services/aigc/multimodal-generation/generation`，Qwen ASR 音频 data URI 与 Qwen TTS（结果支持 base64 或临时 URL 下载校验 WAV）。
  - 通用：能力驱动上限（腾讯短音频 60s/150 字、阿里 300s/600 字、OpenAI/mock 300s/5000 字）、同步长音频按 provider 上限自动分块（16-bit PCM WAV 切片 + 全局时间戳偏移合并）、长文本 TTS 按标点/上限分段合成并拼接 16-bit PCM WAV（采样率/声道不一致时明确拒绝）、AbortSignal 取消、超时、HTTP 状态映射、错误/返回不含密钥、`SpeechProviderTestResult` 延迟与能力。
- `electron/main/speechIpc.ts`：`speech:list/save/delete/test/asr/tts/cancel`，按 jobId 管理 AbortController；密钥仅在主进程解密。
- 明确边界：当前为同步适配器实现（含同步长音频分块/长文本分段）；腾讯录音文件异步任务轮询、阿里异步文件转写、长文本异步 TTS、重试策略、动态音色列表、克隆音色授权、真实云人工验收为后续（C5/发布加固）。

## 6. 渲染端语音工作流
- `src/video/speechAudio.ts`：PCM WAV 裁剪 `slicePcmWav`；来源列表 `getSpeechAudioSources`（含音频的视频片段、音频片段）；`prepareSpeechAudioFromProject`（视频经 `extractEmbeddedAudio` 缓存 WAV 后按片段 sourceIn/duration/速度切片；音频片段从 AudioBuffer 编码后按 offset/duration 切片）；返回时长/采样率/片段起点偏移。
- `src/video/transcriptModel.ts` + Store：
  - `acceptSpeechTranscript`：`importSubtitleCues`（cue 按来源片段起点偏移）+ 追加 `TranscriptDocument`，同步更新 `visualSelection`，单次 `commit('接受语音转写')`。
  - `acceptSpeechTts`：renderer `decodeAudioData` → 生成受管 `SourceMedia`（`origin.kind='generated'`）、新建音频轨/片段、`getAudioEngine().setBuffer`，`runProjectTransaction('生成 TTS 配音')` 单事务提交。
- `src/components/SpeechWorkbench.tsx`：模态工作台（`useEscapeKey`/`useModalFocus`/Esc 关闭），ASR/TTS 两个页签；显式显示发送范围/服务/模型/离线或费用提示；ASR 结果表格可编辑文本/起止时间/删除行、接受/放弃/重新识别/取消；TTS 试听（不写工程）/再次播放/接受入轨/取消；无服务时显示配置指引且不阻断手动路径。
- `src/components/video/VideoWorkspace.tsx`：入口按钮「识别字幕…/文本配音…」；监听 `mondo:openSpeechWorkbench` 事件接收文本检查器「生成配音…」预选片段。
- `src/components/PreferencesDialog.tsx` + `SpeechServicePanel.tsx`：独立「语音服务」分类页，卡片/表单/测试/删除/刷新，密钥掩码与降级提示。

## 7. 测试与验证
- 单测：`r2cSubtitles.test.ts`（样式/预设/合并/查找替换/微调/SRT/VTT/文本渲染/schema v14 往返与转写文档）、`speechWorkflow.test.ts`（WAV 裁剪/转写规范化/来源列表/`acceptSpeechTranscript` 单事务与 undo/redo）、`electron/main/__tests__/speechService.test.ts`（配置加密降级/掩码/默认/清除；mock 端到端；OpenAI 本地 HTTP；腾讯 TC3 签名/阿里 Workspace/错误与密钥脱敏）、`qualityContract`/`modalEscapeContract`。
- E2E：`tests/e2e/video.e2e.mjs` 新增 R2-C1 字幕传统核心与 R2-C2/C3/C4 语音服务全链路（首选项测试连接 → ASR 视频内嵌音频识别/校对/接受/undo/redo → 保存断言转写文档与 schema v14 → TTS 试听/接受 → 音频轨保存 origin=generated → MP4 导出音频流非静音）。
- 人工开放项：真实腾讯/阿里账号 opt-in 验收、真实云长音频/异步/长文本 TTS；R2-A/R2-B 人工体验验收继续开放。

> 2026-12-23 补全：新增/扩展 `textModel.ts`（动画/双语/关键词/模板包）、`transcriptEdit.ts`、`fontAvailability.ts`、`TranscriptWorkspace.tsx`、`ColorGradingPanel.tsx`（R2-D1 另见 block4）；语音服务新增 `preferAsync`/腾讯云异步任务与动态音色 `speech:listVoices`；导出新增 `burnText`/sidecar；详见执行记录 §8 与 block4 文档。
