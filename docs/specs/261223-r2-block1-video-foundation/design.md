# R2 第 1 大块：传统视频剪辑底座（R2-0 + R2-A）详细技术设计

> 日期：2026-12-23。状态：规划/设计，未启动研发。  
> 关联：[本块需求与验收](requirements.md) · [本块任务拆解](tasks.md) · [R2 总体设计](../261222-r2-ai-video-studio-master-plan/design.md)  
> 说明：本块只覆盖 R2-0 地基与 R2-A 传统视频剪辑 MVP；字幕/语音服务/多轨专业工具/助手等不在此实现，但接口/数据结构留扩展位。

## 1. 设计目标与关键决策

### 1.1 目标

1. 离线完成视频/图片/音频导入、视觉时间线基础剪辑、基础画面变换、同步预览、MP4 导出、保存重开/撤销/缺失媒体/恢复。
2. 打通「视频内嵌音频→提取音频到音频轨→现有 DAW 工作区」最小闭环，视频导出音频与 Mondo 离线混音一致且不双声。
3. 以最小风险接入现有 Mondo：不重写音频/MIDI/乐谱/效果/事务/导出/恢复模块。
4. R2-0 先用原型冻结工具链、导出/同步/性能/许可，再进入 R2-A 全面实现。

### 1.2 本块采用/待 R2-0 冻结的决策

| 主题 | 本块建议方案 | R2-0 验证门 |
|---|---|---|
| 工具链 | 主进程打包/定位 `ffmpeg` + `ffprobe`（extraResources，LGPL/GPL/体积/许可记录），封装 `MediaToolchain`；不暴露 shell | 许可/体积/失败/取消/中文路径/安全调用通过；否则冻结替代/外部配置方案 |
| 导出主路径 | `ExportBackend` 接口；首选 FFmpeg rawvideo frame-pipe（主进程 stdin + WAV 合入），备选 WebCodecs+muxer | 1080p30 10s 三层/音频基准达到预算且取消/背压/清理稳定 |
| 媒体存储 | 默认工程自包含 managed（导入流式复制到 staging，保存/另存复制到工程 media）；可选 linked（提示风险）；缓存独立 | 大文件复制/取消/原子性/安装包/权限验证 |
| 视觉数据域 | schema v12 新增独立 `visualTracks/visualClips/canvas`，保留旧音频/MIDI `tracks/clips` 不合并；共享时间线服务/事务/预览时钟 | schema 迁移 fixture/往返/旧行为回归评审 |
| 预览解码 | HTMLVideoElement + WebGL2 合成 + 音频主时钟；代理可切换 | 同步 ≤1 帧/1080p 代理帧率/内存达标 |
| 提取音频 | 默认 `split-independent`：独立 AudioClip 并把原视频内嵌音频静音/断开关联；可选 `linked-copy` 保留原音频；按需提取 PCM/WAV 缓存并转正 | 提取-编辑-Bounce-视频导出一致性 E2E 原型 |
| 长素材 | R2-A 明确短/中素材阈值与超限提示/仅缓存策略；长视频流式留 R2-G | 记录内存/时长阈值 |
| 色彩 | R2 起步 SDR sRGB 8-bit；HDR/10-bit/ICC 不承诺 | 画布/色彩字段/RGB 合成/导出测试 |

## 2. 总体架构（本块切片）

```text
┌──────────────────────── Renderer ────────────────────────┐
│ VideoWorkspace（选择现有 Arrange 兼容思路，新增视频视图）    │
│  MediaBinVisual | PreviewCanvas | VisualInspector          │
│  VisualTimeline（视频轨）+ 现有音频/MIDI轨可视化/兼容         │
│  PreviewClock / PreviewCompositor(WebGL2) / ExportCoordinator│
│  AudioEngine（现有）+ embedded audio preview / offline Bounce│
├──────────────────── State / Capability ────────────────────┤
│ projectStore 扩展：canvas/visualTracks/visualClips/media     │
│ visualSelection/visualClipboard/导出任务状态/预览偏好          │
│ video:* 命令 / 右键/快捷键 / 帮助锚点 / 审计                  │
├──────────────────── Electron Main ────────────────────────┤
│ MediaToolchain（probe/ffmpeg 封装）                        │
│ MediaJobManager（import/thumbnail/proxy/extract/export）    │
│ ProjectIO v12（atomic save/load、media manifest、Save As）  │
│ MediaProtocol（mondo-media:// 流/range + 授权 token）        │
│ Recovery（轻量快照 + staging 媒体引用）                      │
└─────────────────────────────────────────────────────────────┘
```

### 2.1 与旧模块的隔离

- **保留**：`Project.tracks`/`Project.clips`（音频/MIDI）与现有 DAW/乐谱/效果/导出行为不变；`fromPersisted`/`toPersisted` v12 只新增字段与默认值。
- **新增**：`Project.canvas`、`Project.visualTracks`、`Project.visualClips`、`Project.media` 扩展元数据；Renderer `src/video/*` 纯模型/合成/导出；Main `mediaToolchain/mediaJobs/projectIO/mediaProtocol`。
- **共享**：同一个 Project 快照/事务撤销/保存恢复；同一时间轴秒/帧网格；同一个 AudioEngine/离线 Bounce；同一个视频导出范围与音频范围（帧精确对齐）。

## 3. Schema v12 与数据模型

### 3.1 版本与兼容（R2-0 已冻结并实现）

- `PROJECT_SCHEMA_VERSION = 12`。
- **运行时 vs 持久化形状**：
  - 运行时 `Project`：`canvas`、`visualTracks`（仅轨元数据/层级顺序，索引 0 最上层）、`visualClips`（扁平规范源，每个片段含 `trackId`）；旧 `tracks/clips/midiClips` 独立不变。
  - 持久化 `PersistedProject`：`canvas`、`visualTracks: PersistedVisualTrack[]`（片段嵌套在所属轨道的 `clips` 内）。`toPersisted` 按 `visualTracks + visualClips` 分组写回；`fromPersisted` 迁移后扁平化为运行时形状。
- `migrateV11ToV12(p)`（已实现）：
  - `canvas` 缺省填默认 `{ width:1920,height:1080,frameRate:30,sampleRate:48000,colorSpace:'sRGB',background:'#000000' }`；
  - 现有 `media` 每项补 `kind:'audio'`/`checksumAlgo:'fnv1a32x2'`（保留已有字段；v12 数据也会再次规范化容错）；
  - `visualTracks` 缺省 `[]`；不改变旧 `tracks[].clips`/`midiClips` 结构；`version:12`。
- `fromPersisted`：v1→…→v12 迁移后再构建运行时 `Project`；`toPersisted` 写 v12。旧 v1–v11 fixture 与 v12 视觉/媒体 fixture 见 `src/project/__tests__/schemaHistory.test.ts`。
- 实现位置：`src/video/model.ts`（视觉域类型/规范化）、`src/project/mediaModel.ts`（SourceMedia 规范化/引用/清理）、`src/project/schema.ts`（迁移/编解码）。

### 3.2 类型（R2-0 冻结，与实现一致）

```ts
// src/video/mediaInfo.ts / model.ts
export type MediaKind = 'audio' | 'video' | 'image'
export type MediaChecksumAlgo = 'fnv1a32x2' | 'sha256'
export type MediaStorage = 'managed' | 'linked'
export interface MediaOrigin {
  kind: 'imported' | 'recorded' | 'generated' | 'extracted'
  provider?: string
  model?: string
  createdAt?: number
}

export interface VideoMediaInfo {
  width: number
  height: number
  rotation?: 0 | 90 | 180 | 270
  pixelAspectRatio?: number
  frameRate?: number
  variableFrameRate?: boolean
  container?: string
  videoCodec?: string
  audioCodec?: string
  hasAudio: boolean
  durationSec: number
  bitDepth?: number
  colorPrimaries?: string
  colorTransfer?: string
  colorMatrix?: string
}
export interface ImageMediaInfo {
  width: number
  height: number
  format?: string
  hasAlpha?: boolean
}

// src/audio/Clip.ts（SourceMedia 增加 v12 字段；旧音频字段语义不变）
export interface SourceMedia {
  id: string
  kind: MediaKind                 // v12 必填；旧 v11 迁移为 'audio'
  name: string
  file: string                    // audio: media/<id>.wav；video/image: media/<id>.<ext>
  duration: number                // 音频/视频秒；图片 0
  sampleRate: number              // 音频/视频内嵌音频流；图片/无音轨 0
  channels: number                // 图片/无音轨 0
  bitDepth?: number
  checksum?: string
  checksumAlgo?: MediaChecksumAlgo // 规范化后：audio=fnv1a32x2；video/image=sha256（可显式覆盖）
  video?: VideoMediaInfo          // 仅 kind=video
  image?: ImageMediaInfo          // 仅 kind=image
  storage?: MediaStorage          // 缺省按 managed 处理；linked 才保存 linkedPath
  linkedPath?: string
  origin?: MediaOrigin
}

export interface CanvasSettings {
  width: number                   // 偶数 16..7680
  height: number                  // 偶数 16..7680
  frameRate: number               // 1..240，保留 3 位小数；默认 30
  sampleRate: number              // 8000..192000；默认 48000
  colorSpace: 'sRGB'
  background: string              // #rrggbb 小写；默认 #000000
}

export interface CropRect {
  left: number                    // 源画面四边向内裁剪比例 0..0.95；left+right ≤ 0.98
  top: number
  right: number
  bottom: number
}

export interface ClipTransform {
  x: number                       // 相对画布中心像素偏移（+x 向右，+y 向下）
  y: number
  scale: number                   // 相对 fit 适配后尺寸的缩放（0.01..100；1=基础适配）
  rotation: number                // 角度，-3600..3600（正值顺时针）
  anchorX: number                 // 源基准矩形锚点 0..1（默认 0.5/0.5）
  anchorY: number
  opacity: number                 // 0..1
  crop: CropRect
  flipX: boolean
  flipY: boolean
  fit: 'contain' | 'cover'        // R2-A 默认且仅暴露 contain
}

export interface VisualAudioSettings {
  muted: boolean                  // 默认 false
  gain: number                    // 0..8，默认 1
  fadeIn?: number
  fadeOut?: number
}

export interface VisualClip {
  id: string
  trackId: string
  kind: 'video' | 'image'         // R2-B+ 扩展 text 等
  name: string
  mediaId: string
  startTime: number               // 秒（秒级存储；时间线操作为帧网格）
  duration: number                // 秒；图片默认 4s（规范化缺省）
  sourceIn: number                // 源入点秒；图片 0
  transform: ClipTransform
  audio?: VisualAudioSettings     // video 规范化后必有；image 无
  speed?: number                  // 可选；R2-A 固定按 1 求值，R2-B 再启用
  linkedAudioClipId?: string      // 提取音频后的来源关联，仅记录/不强制联动
  locked?: boolean
  color?: string
}

// 运行时 Project：visualTracks 仅轨元数据（无 clips）；visualClips 扁平规范源
export interface VisualTrack {
  id: string
  kind: 'video'
  name: string
  color?: string
  hidden?: boolean
  locked?: boolean
}

// 持久化形状：每个轨道下嵌套 clips
export interface PersistedVisualTrack extends VisualTrack {
  clips: VisualClip[]
}
```

**画布/变换语义（R2-A 预览/导出统一实现）**：
- 画布坐标原点左上、单位像素，X 向右/Y 向下；层级按 `visualTracks` 索引 0 最上层，渲染自底向上绘制；隐藏轨/隐藏片段跳过。
- 片段原始画面先应用 `crop`（归一化左/上/右/下向内裁剪）、`flipX/flipY`；`fit:'contain'` 基准缩放 = `min(canvasW/srcW, canvasH/srcH)`（`cover` 为 `max`），再乘 `transform.scale`；`x/y` 为相对画布中心的像素偏移；以 `anchor`（源基准矩形归一化点）为旋转中心；`opacity` 线性乘色；超出画布自然裁剪。预览与导出共用同一求值/矩阵函数（`computeLayerMatrix`），不允许两套公式。
- 初始 `fit:'contain', x:0, y:0, scale:1` 保证完整可见、居中；完整变换规范化/裁剪规则见 `src/video/model.ts`。
- 图片默认时长 4s（`DEFAULT_IMAGE_DURATION_SEC`），源 `duration=0`；片段 `duration` 独立。
- 视觉 clip 规范化：`video` 始终带 `audio:{muted,gain,...fades}`（默认 false/1）；`image` 无 audio；`duration` 缺失时图片回退 4s、视频回退 1ms 下限（时间线操作再吸附到帧网格）；`visualTracks[].clips` 在加载时以所属轨道为权威修正 `trackId`，持久化时丢弃无对应轨道的孤儿片段。

**辅助音频片段（提取）**：
- 提取音频生成的是原 `AudioClip`（`Project.clips` 中 kind:'audio'，属现有音频轨）还是新 kind? **直接用现有 AudioClip + 现有/新 AudioTrack**，以便 DAW 全部能力复用；其 `filePath` 为已登记/缓存音频 mediaId。`VideoClip.audio.muted = true`（split-independent 模式），`VideoClip.linkedAudioClipId = newAudioClip.id`；audiolip 记录可选 `linkedVisualClipId`? 现有 AudioClip `filePath/name` 无字段；可在 AudioClip 扩展可选 `linkedVisualClipId` 或仅通过 VideoClip 反向 link；R2-A 用 VideoClip.linkedAudioClipId + 按 mediaId/来源识别；撤销恢复由快照。
- 提取音频若缓存而非立即转正，`SourceMedia(kind:'audio', storage:'managed', file:'media/<id>.wav')` 需要运行时路径；设计统一媒体解析器处理 staging/缓存路径。为简化 R2-A：提取音频在事务内生成/复用**缓存 WAV 文件**并通过 `media:adoptExtractedAudio` 转为工程/会话受管音频源（写 staging/项目），生成 AudioClip；保存时按普通 managed 音频流式复制。缓存只用于未转正/预览提取。
- 提取源媒体命名：`<video media name>_audio_<shortId>.wav`，id 稳定 `m_<...>_audio_<hash8>`（同一视频媒体+音频流/相同提取范围可复用；若已有独立媒体且校验相同复用；不同提取范围/后续处理新 id 或切片规则 R2-B）。
- 对 `linked-copy` 模式（保留原视频音频同时复制一份）：生成新独立 AudioClip/SourceMedia，但原视频 `audio.muted=false`；UI 明确警告导出会双声，用户自行静音/调音量；或限制 R2-A 默认只做 split-independent +「复制音频（不静音原片）」高级选项。
- 提取时间映射：R2-A speed=1，`clip.sourceIn` 与时间线 `startTime/duration`；提取音频源为完整音频流/所需范围 WAV，AudioClip 的 `offset`/`duration`/`startTime` 对齐：`audioClip.startTime=videoClip.startTime`，`offset=videoClip.sourceIn`（或从提取缓存起点映射），`duration=videoClip.duration`；若视频裁剪后起点/源入点变化一致；音频源完整时长供后续拖动/裁剪。若视频媒体音频起点偏移/编辑列表（FFmpeg start_time）probe/提取时归一化到0与视频流对齐；VFR 音频时间戳策略在 R2-0 夹具验证。

### 3.3 帧/时间工具（纯函数）

```ts
// src/video/timebase.ts
frameOf(sec, fps) = Math.round(sec * fps)         // 事务/显示吸附使用；避免累积：以 frame 运算再转 sec
secOf(frame, fps) = frame / fps
snapToFrame(sec, fps)
clipFrames(clip, fps) -> { startFrame, durationFrames, endFrame }
sourceInSecForClip...
```

- 视觉片段操作全部以 frame 整数计算（先转 frame，再回写秒）；`sourceIn` 仍为秒但由帧网格/源 fps 推导（源可能不同 fps）。
- `duration` 至少 1 帧；裁剪/移动不允许负时长/负 start。
- 导出范围：默认 `[0, maxVisual/Audio/Midi end]` padded? R2-A 明确：导出整序列到最大结束时间（视觉/音频/MIDI），尾部不自动加 2s；若用户期望既有音频 Bounce 尾部规则，MP4 导出使用精确时间线结束（不额外静音尾；但 R1-D 的 Bounce to WAV 现有 +2s 行为不变）。R2-0 冻结并在 UI 预览显示预计时长。
- 关键帧/变速/字幕等后续扩展；R2-A 公式保留 `speed=1` 检查。

## 4. 媒体服务与主进程

### 4.1 `MediaToolchain`（R2-0 原型，R2-A 落地）

- 位置/打包：
  - 首选将 `ffmpeg.exe`/`ffprobe.exe` 放入打包资源（例如 `resources/media-tools/win32-x64/` + 许可/版本文件），electron-builder `extraResources`；构建脚本下载/校验/复制；安装包守卫允许白名单。
  - 开发/测试可通过环境变量 `MONDO_FFMPEG_PATH`/`MONDO_FFPROBE_PATH` 或首选项路径覆盖（安全提示）；生产优先内置。
  - 许可：R2-0 评估具体构建（LGPL/GPL）、编码器（libx264/AAC）；许可文件随包；若采用需 GPL 合规或改为可选外部路径，由 ADR 冻结。
- 调用：`spawn(bin, args, {windowsHide:true, stdio:...})` 参数数组；不拼接 shell；中文/空格/长路径；超时/取消（kill tree / taskkill）；stderr 截断摘要；输出错误归一化。

```ts
interface MediaToolchain {
  probe(filePath: string, signal?: AbortSignal): Promise<MediaProbe>
  extractAudio(input: string, outputWav: string, opts: { range?: {startSec,endSec}; sampleRate: 48000; channels: 2 }, onProgress?, signal?): Promise<void>
  makeProxy(input: string, output: string, opts: ProxyOptions, onProgress?, signal?): Promise<void>
  // 导出编码器命令/管道由 ExportBackend 使用
}
interface MediaProbe {
  kind: 'video' | 'image' | 'audio'
  durationSec: number
  sampleRate?: number; channels?: number; bitDepth?: number
  video?: VideoMediaInfo
  image?: ImageMediaInfo
  raw?: { formatName; streamsSummary } // 不传敏感
  warnings?: string[]
}
```

- 支持格式矩阵 R2-0 冻结并写帮助；不支持/损坏返回可读错误（`不支持的文件格式/编码：…`），不产生半条媒体/片段（导入事务只在 probe+复制成功后提交）。
- 代理生成选项：默认 720p/540p H.264 CRF 26-28/短 GOP? `/g 15`? 为 seek 使用 `-g 15 -keyint_min 15 -sc_threshold 0`？或更适中；保持源 fps/时长/rotation 归正；无音频或保留音频预览不消费（嵌入音频走提取音频缓存）；代理路径缓存 `userData/cache/proxies/<mediaId>/<preset>/<hash>.mp4`。
- 缩略图：主进程导出单帧 JPEG/PNG（0.2s 或 10%）缓存 `cache/thumbs/<mediaId>/<hash>.jpg`；异步队列。
- 音频提取：`ffmpeg -i video -vn -acodec pcm_s16le -ar 48000 -ac 2`（R2-A 统一48k stereo/16bit；源声道映射 downmix 规范：保留/平均到 stereo，需测试 mono/stereo/5.1 标准 downmix 或默认 ffmpeg；长素材暂只支持到阈值/提示）到 `cache/audio-extract/<mediaId>/<hash>.wav`；也可以按片段范围提取但 R2-A 优先完整流/按需。缓存按 mediaId+checksum+提取参数键控/LRU/清理。
- 媒体 URL 协议：`mondo-media://`（已有 privileged scheme）注册 `mediaProtocol.ts`：主进程维护 token->本地文件映射（导入/加载后登记，token 不透明、绑定生命周期/项目），`protocol.handle` 返回流式 `Response`，支持 `Range`（206 Content-Range）给 HTMLVideoElement 拖动；禁止任意路径/目录穿越；linked 媒体需路径校验；缺失返回 404 可读；logout/卸载/清理释放 token。
- 安全性：probe 通过临时路径/外部输入不执行 shell；导出路径避让系统目录仅用户选；下载/生成文件限制大小/时间。

### 4.2 导入/存储策略

```ts
interface ImportMediaRequest {
  filePath: string
  projectContext: 'unsaved' | 'project'
  projectDir?: string
  storagePolicy?: 'managed' | 'linked'
  kindHint?: 'video'|'image'|'audio'
  generateProxy?: boolean
}
interface ImportMediaResult {
  media: SourceMediaV12
  runtimePath: string        // 实际可读路径（staging 或 project/media 或 linked）
  reused: boolean
  proxy?: { status: 'queued'|'ready'|'none'; path?: string }
}
```

- **Staging**：未保存工程导入时 managed 复制到 `userData/media-staging/<sessionId>/<mediaId>.<ext>`（或可配置缓存）流式 temp+rename；SourceMedia 逻辑 `file:'media/<id>.<ext>'`，运行时解析到 staging；已保存工程直接复制到 `<projectDir>/media/<id>.<ext>`（经 staging 临时文件再 rename）。
- **Save**：`project:save` 扩展 media manifest：`{ mediaId, relativeFile, sourceRuntimePath, linkedPath? }[]`；主进程逐项流式复制（若目标==源路径跳过；临时文件同目录+rename），全部完成后写 `project.json.tmp` rename 提交；支持大文件负载不进入 renderer。保存成功后 staging 媒体可清理/迁移引用。
- **Save As**：目标新目录流式复制所有 managed 引用媒体（源为当前项目/staging）；原目录不变；若目标已有工程覆盖确认（R1-D 行为）；失败/取消清理目标临时文件/旧文件不被半改；锁定防并发写同目标。
- **Linked**：`storage:'linked'` 记录 `linkedPath`（绝对路径）并 `file` 仍可用缺省占位；加载时验证存在/校验；缺失重链。UI 显示“链接（不自包含）”；打包/移动工程风险提示。
- **Checksum/去重**：图片/音频小文件可全文件 FNV/sha256；视频大文件流式 sha256（`checksumAlgo:'sha256'`）；查重已有 Project.media 同 kind+checksum+size 时可复用 mediaId（复用需确认来源仍可用）；不跨工程全局库。
- **崩溃/恢复**：导入复制成功后才更新 Project/事务；失败清理 staging/tmp；staging 清理策略（未引用/过期）与回收；恢复快照记录 media manifest 与 managed 源路径（staging/工程）；恢复时若 staging 仍存在可载入，否则缺失 warning/重链；不将大媒体复制进恢复目录。

### 4.3 缺失媒体/重链（视觉）

- 检测：`SourceMedia(kind:'video'|'image')` 对应文件不存在/不可读/linked路径缺失，或视觉 clip 的 mediaId 不在 media 表；`missingVisualMedia` 列表（mediaId/name/kind/clipIds/path）。
- UI：打开/恢复后非阻塞 warning（含缺失数量/名称摘要），媒体库标缺失；扩展 `MissingMediaDialog` 支持视觉类型（接受视频/图片文件，re-probe 校验同类型；图片允许替换图片；视频替换文件更新 SourceMedia 元数据/时长/checksum；引用 clip 的 `sourceIn/duration` 按新时长钳制并保留 offset；保留 mediaId）。
- 重链前文件缺失/损坏不写工程；成功后单事务更新/可撤销；保存写回媒体（若 managed 复制新文件到工程 media 覆盖原被引用路径；原磁盘旧媒体不静默删除）。Esc/取消无改动。
- 保存时缺失媒体：保留 media 条目/引用，不写坏 JSON/不把占位当有效视频；状态提示；重开继续提示。

## 5. 时间线引擎（视觉域纯函数 + 事务）

### 5.1 状态与上下文

```ts
// 运行时 Project 增加
interface ProjectStateV12 {
  project: Project & {
    canvas: CanvasSettings
    visualTracks: VisualTrack[]
    visualClips: VisualClip[] // 从 tracks 派生的扁平索引/或作为规范 runtime 表示
  }
  visualSelection: { clipIds: string[]; currentClipId: string | null; trackId: string | null }
  visualClipboard: { clips: VisualClip[]; anchorTime: number } | null
}
```

- 选择域独立于现有音频/MIDI `selectedClipIds`，但点击时间线时同步“活动域”供命令启用/右键目标；复制粘贴保留媒体引用/相对位置（跨项目当前不粘贴媒体？只引用已有 media 或简单同轨/播放头粘贴）。
- 事务：视觉修改与现有 `runProjectTransaction`/`commit` 同一撤销历史（按时间顺序混合音频/MIDI/视频操作都可 Ctrl+Z）。新增 `commitVisual` 仍调用统一 `commit(label)`；快照 `snapshotProject` 需对 `visualTracks/visualClips` 做不可变/深拷贝（不能只浅拷贝被后续变异），但只保存元数据无媒体 buffer；`rehydrateProject` 不处理视频缓冲（由 PreviewCompositor/媒体解析负责）。

### 5.2 纯函数操作（`src/video/timelineOps.ts`）

所有函数输入不可变 `VisualTimelineState`（canvas/visualTracks/visualClips/playhead/selection/options），返回新状态 + 描述（label/affectedIds/beep?），UI 只在 action 中调用：

- `addVisualClip({mediaId, trackId, startFrame, durationFrames?, sourceInSec=0, transform defaults})`：视频默认 duration 取 `min(sourceDuration - sourceIn, maxAllowed)` 或按媒体总时长；图片默认 `defaultImageDurationSec`（4s）转帧；自动建轨/选轨（若 trackId null 可新建）。
- `moveVisualClip(clipId, targetFrame, targetTrackId?)`：帧吸附；跨轨时保证目标 kind/轨；改变轨道数组内位置；同轨保持 z 与列表排序（按 startTime 排序，重叠只允许同轨通过层级/后续防重叠策略：R2-A 建议同轨不允许重叠——移动/裁剪后重叠则覆盖/截断或阻止，需冻结策略；**建议：同轨画面片段不重叠：移动吸附到临近边缘/阻挡，裁剪产生重叠拒绝/钳制**，多轨用于叠加；R2-B 仍保持。实现 `resolveOverlap` 纯函数）。
- `trimVisualClipStart(clipId, newStartFrame)` / `trimVisualClipEnd(clipId, newEndFrame)`：最小 1 帧；视频源边界限制（sourceIn>=0, sourceIn+timelineDur <= sourceDuration）；图片源无限但至少1帧/上限；左裁同时 `startTime/sourceIn` 同步；右裁只时长；与相邻片段重叠钳制/拒绝。
- `splitVisualClip(clipId, atFrame)`：在片段内部帧处分成左/右两个；右新 id；`sourceIn` 同步偏移；保持媒体/变换/链接关系策略（内嵌音频关联拆/relink 规则：R2-A 拆分时分别保留原 transform/audio，若已有提取音频链接仅保持左/右的 link? 明确新右 id/linkedAudio 需要重映射；暂不自动拆分已提取 audio，提示/或按时间切分对应音频片段；R2-A 可限制对已提取音频的视频片段的分割策略，见设计决定：拆分视频片段若 `linkedAudioClipId` 存在，也自动将关联独立 AudioClip 在相同时间拆分以保持同步，事务可撤销）。
- `deleteVisualClips(ids, mode:'delete'|'ripple')`：delete 留空；ripple 删除后同轨后续片段左移总删除时长（多选/跨轨 ripple 规则：R2-A 仅当前轨/同一片段起始差；避免破坏其他轨；明确只对选中片段所在轨 ripple，音频/MIDI 不同步移动，后续联动/磁吸在 R2-B）。
- `duplicateVisualClips(ids, offsetFrames?)` / `copyVisual`/`pasteVisual`：媒体引用不复制 media；新 clip id；同轨找不重叠位置/播放头；粘贴保留相对位置。
- `replaceVisualClipMedia(clipId, newMediaId)`（同类型，更新 source/duration 钳制）。
- `copyVisualClipProperties(ids, sourceClipTransform/audio)`。
- `snapVisualFrame(rawFrame, candidates, thresholdFrames)`：候选帧集合（0、片段边、播放头、音频/MIDI clip edge、帧网格）；返回 `{frame, snapType, snapped}`。
- `addVisualTrack/remove/rename/reorder/toggleHidden/toggleLocked`（至少保留规则：可删除空/至少一轨？视频轨可删后无视频轨合法，但至少有一视频轨时插入/删除规则；锁定轨不允许编辑片段；隐藏轨不渲染但保留）。
- `setVisualClipTransform(clipId, patch)` / `resetVisualTransform`；拖动时 coalesce key `transform:<clipId>:<prop>` 在 `UNDO_COALESCE_MS` 内合并。
- `extractAudioFromVisualClip` 事务动作（调用主进程准备后提交，见 §6）。
- `maxVisualEndFrame`、`sequenceEndFrame`（max visual/audio/MIDI; R2-A 用于导出/时间线标尺）。
- 所有 clamp 规则/错误返回可读原因（如“源视频剩余长度不足”）；失败不提交。

### 5.3 时间线 UI 交互（R2-A）

- 时间线复用现有 `arrange` 网格/缩放/滚动基础？实现建议：
  - 新 `VideoTimeline` 组件负责视觉轨 + 可显示现有音频/MIDI轨道对照（可先只读展示音频轨/波形或用现有 Arrangement 视图中扩展）。为避免重写现有音频时间线：`VideoWorkspace` 底部新组件渲染视频轨与音频/MIDI轨（音频轨道复用简化/现有 TrackLane 视觉），`ArrangeView` 保持原样用于音频工作区；两视图共享 Project/播放头/transport。
  - 视觉片段块：缩略图背景（每片段异步生成/缓存）、名称、选中边框、左右 trim handles、锁定/隐藏状态；拖动/裁剪/分割/删除/复制；右键菜单与命令。
  - 轨道头：名称/隐藏/锁定/删除/（视频轨上下插入）；顺序=层级，UI 标注上层在顶。
  - 标尺/播放头：时间刻度/帧率提示；点击/拖动 seek；播放头在预览/时间线同步；吸附提示线。
  - 空状态/无视频轨：引导“导入视频/图片”或拖入；错误/缺失占位。
  - 快捷键：空格播放/暂停、方向键逐帧（沿用/新增）、S 分割？R2-A 可点击按钮/命令面板为主，快捷键遵循现有冲突机制；所有按钮 title/aria。

## 6. 预览合成与音画同步（R2-A 核心实现）

### 6.1 PreviewClock

```ts
interface PreviewClock {
  readonly durationSec: number
  getTimeSec(): number
  play(fromSec?: number): Promise<void> | void
  pause(): void
  seek(sec: number): void
  isPlaying(): boolean
}
```

- **实现**：
  - 有任意 audible 音频源（现有音频/MIDI/内嵌音频）：使用 AudioContext 作为母时钟（现有 AudioEngine 播放/调度或扩展的预览调度）。`playStartAudioCtxTime`, `startTimelineSec`；`getTime = startTimeline + (ctx.currentTime - startCtx) * rate`；输出延迟补偿（现有 `AudioEngine` 输出延迟口径）用于显示/视频对齐（±1帧内）。
  - 无音频/纯图片/静音：`performance.now()`/rAF 帧时钟，暂停/seek 更新；视频追帧同接口。
  - 在切换模式或轨道静音/音频加入时重同步，不跳帧丢音。
- **视音频同步循环**：
  - rAF 每帧计算 timelineTime；对每个可见视频片段计算 `sourceTime = sourceIn + (timelineTime - startTime) * speed`，找到池中 `<video>`（同一 mediaId/节点池复用，最多 N=4-6 活跃，其余释放）；设置 `muted=true` 防双声；播放时确保 `video.play()`（若播放失败可读提示/回退静帧）；若 `abs(video.currentTime - expected) > 0.5/fps` 执行 `video.currentTime = expected`/`fastSeek`（拖动/大跳时暂停解码等待 `seeked`）；小漂移仅记录/可选 `playbackRate` 微调±3% 后续；暂停时暂停所有 video 并 seek 到精确帧，等待 `requestVideoFrameCallback`/`seeked` 再绘制。
  - 视频边界：片段开始前预加载/seek 到 sourceIn；结束暂停/归池；源结束后显示最后帧/黑（按 clip 边界）。
  - 帧率/垂直同步：rAF 按显示刷新，合成在 `requestVideoFrameCallback` 或定时刷新（无视频帧新变化时只重绘变化层/缓存纹理，避免重复上传）；导出离线逐帧不受 rAF 影响。
- **预览资源清理**：组件卸载/工程切换/失败释放 video 元素、textures、ImageBitmap、Object URL；代理/原片切换重建；WebGL context lost 监听重建或回退并提示。

### 6.2 WebGL2 合成器

```ts
interface PreviewCompositor {
  resize(canvas: HTMLCanvasElement | OffscreenCanvas, w,h, dpr)
  render(snapshot: {project, timeSec, previewScale, useProxy}, resources: MediaResources): void
  dispose(): void
}
```

- 图层顺序：`visualTracks` 数组**索引 0 为最上层**（top/foreground），渲染从最后一个到索引 0（或显式 z）；隐藏轨/隐藏 clip 跳过；锁定不影响渲染。
- 每层 mesh：源画面（crop/flip 后）按 `computeLayerTransform` 生成矩阵；`contain` 基准尺寸（见 §3.2）；旋转围绕 anchor；输出到画布中心偏移；背景色画布先填充（`#000000` 默认）；边界自然裁剪（scissor/viewport 或全屏 quad 带 UV；透明/超出画布不泄露）。
- 源纹理：视频元素每帧更新纹理（texImage2D 只在新帧/尺寸变化时）；图片用 ImageBitmap/HTMLImageElement 缓存；未就绪/缺失时绘制占位（棋盘/深灰+错误小标；预览不崩）；视频首帧未就绪保持黑/上一帧直到 ready。
- 基础 shader：`u_tex`、矩阵、`u_opacity`、flip/crop UV（crop 可在 UV 变换实现，或预裁剪）；sRGB/直接显示；R2-A 不做调色/蒙版/混合复杂 shader，但接口允许 layer pass/effect slots（为 R2-B/D 预留）。Canvas 2D 文本/图形占位仅内部后续；R2-A 不暴露文本。
- 预览缩放：画布 CSS 尺寸按容器/比例 letterbox；内部分辨率 = canvas 像素尺寸 * previewScale（1 / 0.5 / 0.25 / auto budget），渲染时按内部尺寸与 display 处理清晰度；预览与导出变换用同一 `computeLayerRect`（基于逻辑 canvas 像素）。
- CPU/Canvas2D 回退：检测 WebGL2/context 失败；用 Canvas2D drawImage 实现同一变换/裁剪/opacity/层级，性能提示但不丢功能；导出若有 WebGL 用 WebGL 读取帧，否则 CPU canvas 读取帧（确保同一函数/一致性测试）。
- 帧读取：导出使用 `readPixels`（RGBA8，unpremultiplied/颜色约定）或 `canvas.transferToImageBitmap`+2D 读回（R2-0 实测性能/翻转 Y 处理）；导出逻辑 canvas 尺寸=目标分辨率；确保 Y 方向/flip 与预览一致（测试固定色块/文字样张）。

### 6.3 预览 UI / 状态

- `PreviewCanvas` 显示当前帧；选中片段/时间线 seek 不自动播放；播放时时间线播放头/时间显示同步；结束停在终点可重播；错误/代理/缺失层提示非阻塞。
- WebGL 未就绪/编译失败：回退提示“硬件合成不可用，已回退兼容渲染（性能较低）”，不弹阻塞。
- 播放性能：rAF 仅更新时间/触发合成；与 React 渲染分离（使用 canvas/ref/自定义 store 订阅，避免每帧 setState 全局树；时间读数可节流/局部）。React 重渲染时不要重建 Video 元素/Context。

## 7. 音频融合与提取（R2-A 最小闭环）

### 7.1 数据流

- 视频内嵌音频不直接由 `<video>` 出声（始终 muted），而由 `AudioEngine`/预览音频调度从提取 PCM 缓存播放；现有 `AudioClip`/`MidiClip` 仍按现有路径。
- `EmbeddedAudioSource`：为可见视频片段 embed 音频提供 `AudioBuffer`（短/中素材）或后续流式源；按 `mediaId` 缓存 `AudioBuffer`（R2-A 阈值如 ≤10min/内存预算，超限提示仅导出/手动提取）；缓存 `userData/cache/audio-extract` 文件 + renderer decodeAudioData（每次加载/缓存 LRU）。
- 预览混音：扩展现有 AudioEngine 播放图/调度，在音频轨之外添加虚拟「视频内嵌音频」层（按片段 startTime/sourceIn/duration、gain/muted/fade 基础、轨道/主输出效果? R2-A 至少音量/静音/主输出；是否经过视频轨没有效果（视觉轨无音频效果）→ 路由到主输出/或关联到虚拟源；后续 R2-B 内嵌音频接入音频效果/轨道）。
- **离线音频混音**：新增 `renderTimelineAudio(projectSnapshot, { startFrame, endFrame, sampleRate:48000, channels:2 }) -> AudioBuffer/WAV`：
  - 在现有 Bounce 音频渲染逻辑上扩展，消费 `clips`（音频/MIDI）以及 `visualClips` 的内嵌音频（如果未被独立音频覆盖）/独立提取 AudioClip；
  - 其余 Mondo audio effects/sends/automation/master 不变；对齐起点为导出 range 起点（=0 相对）；输出精确采样数 `frames * sampleRate / fps`（四舍五入/补静音/裁剪）；确保与 WAV 导出/既有 Bounce 语义一致。
  - 如果 `VideoClip.linkedAudioClipId` 指向独立 AudioClip 且视频 audio.muted=true（默认提取后），仅消费独立 AudioClip；若用户取消静音视频内嵌且保留独立音频则按时间线实际混音（允许用户选择，但 UI 明确提示双声）。
- 现有 `bounceProjectToWav/Mp3` 兼容：旧纯音频工程/导出行为保持；视频工程音频导出通过新/共用统一函数；R1-D WAV/MP3/分轨 UI 行为不回归。

### 7.2 提取音频流程（R2-A 实现最小完整闭环）

1. UI：选中视频片段右键/检查器/工具栏「提取音频」（或命令 `video:extractAudio`）；默认模式 `split-independent`（生成独立音频片段并静音原视频音频）；提供复选框/选项「保留原视频音频（复制）」`linked-copy` 高级；目标轨：默认新建/已有音频轨（若同源已有可复用 track 规则）；弹出确认/进度如需。
2. 主进程：根据 video clip 媒体 `mediaId` 查 runtime path，`mediaToolchain.extractAudio` 提取完整音频流为 WAV 48k/stereo/16bit 到 staging/cache（若已缓存/同一媒体已提取复用 checksum 音频源）；失败（无音轨/不支持/空间/取消）返回可读错误，不改工程。
3. 主进程通过媒体导入/登记（`media:adoptExtractedAudio`）：生成/复用 `SourceMedia(kind:'audio')`（`origin.kind='extracted'`，名称/来源记录可选），写 staging（未保存）或 project media；返回 audio mediaId/runtime。
4. 事务（单次 undo）：新建/查 AudioTrack（kind audio）；创建 `AudioClip`：`id`, `trackId`, `mediaId key`, `name`, `filePath`（运行时约定 mediaId/缓存 key）, `startTime=clip.startTime`, `duration=clip.duration`, `offset=clip.sourceIn`（映射 audio source 原始时间），`gain=clip.audio?.gain ??1`; 若 clip 有 trim/offset 按源对齐；设置视频 `audio.muted=true`、`linkedAudioClipId=audioClip.id`（split-independent）；`linked-copy` 不改 video audio 仅链接/记录或独立；选择切到 audio clip/工作区提示；commit 单步撤销。
5. 时间对齐边界：音频源完整时长从 0 开始；video clip `sourceIn/sourceOut` 映射 `audioClip.offset/source`；视频片段后续移动/裁剪/删除与提取音频的联动（R2-A：移动/裁剪/删除视频片段时若 linked audio 存在，是否同步？最自然：默认提取后音频独立，但保持初始对齐；若视频移动/裁剪，提供联动规则/可重新对齐；R2-A 实现至少移动/裁剪时通过 linkGroup 同步 AudioClip start/offset/duration 或提示链接状态；`split-independent` 意味着独立，用户可能想分别剪辑。设计冻结：提取默认生成独立音频片段并断开自动跟随（仅记录来源 link/不联动），避免后续视频编辑悄悄改音频；UI 显示来源/可手动对齐；R2-B 再提供“链接跟随”选项。视频 `linkedAudioClipId` 仅记录来源/用于联动提示/拆分等策略，不强制联动。需在文件中明确。
   - 若视频片段被删除，独立音频保留（用户可保留提取音频）；撤销可恢复。若视频折叠/静音不影响独立音频。
6. 切到音频工作区：UI 按钮/自动切视图入口（`view:switchArrange`/音频工作区 + 选中 audioClip/当前轨）；现有 Detail 编辑器可打开音频波形、效果链、Bounce/导出。共享音轨时间轴/播放。
7. 导出规则：`renderTimelineAudio` 按时间线实际对象渲染（保存后/重开后 AudioClip 和媒体均可恢复；视频静音状态保留）；若用户手动取消视频静音且没删除独立音频则两路混音（用户显式选择，可提示潜在双声）；默认提取后不双声。
8. 缓存/转正/保存：提取的音频源在提取事务时即生成受管 `SourceMedia(kind:'audio', origin extracted)`（写 staging 或项目 media；保存随工程复制）；缓存副本可留作复用/清理；不把未转正缓存引用写入 project.json。

### 7.3 预览/导出一致性测试

- 440Hz 音轨视频（含立体声/单声道 fixture）：
  - 仅视频内嵌音频预览与导出音频主频 440Hz/时长；
  - 提取音频（split-independent）→ 原视频静音，独立音频增益/效果/裁剪 → 音频导出/离线 Bounce 与视频导出音轨指标一致；视频导出无原声重复（例如原声 880Hz + 提取后改音频? 可用双频 fixture 验证原声被静音，只留提取源修改后特征）。
  - 撤销提取：视频音频恢复、AudioClip 移除、单步。
  - 保存重开/恢复后仍一致。

## 8. MP4 导出管线

### 8.1 数据/接口

```ts
interface ExportPlanV1 {
  format: 'mp4'
  outputPath?: string // 由主进程保存对话框返回/校验
  range: { startFrame: number; endFrame: number } // 对齐帧网格；默认全序列
  video: {
    width: number; height: number; fps: number
    codec: 'h264'
    quality: { mode: 'crf'; crf: number } | { mode: 'bitrate'; bitrateKbps: number }
    pixelFormat: 'yuv420p'
    hardware: 'off' | 'auto' | 'prefer' // R2-A 默认软件保证可复现，硬件后续验证
  }
  audio: {
    mode: 'aac' | 'none' // 无音轨/静音序列默认 aac 静音轨或 none? R2-0 冻结；建议默认 aac 48k stereo，静音源则编码静音
    bitrateKbps: 192
    sampleRate: 48000
    channels: 2
  }
  includeAudio: boolean
  background: string
  fileNameHint: string
}
interface ExportTask { id, status, progress, stage, outputPath?, error?, startedAt, ...}
```

- `ExportBackend` 抽象：`start(plan, context): Promise<ExportHandle>`；`writeFrame(frame, index)`/`finish()`/`cancel()`。首选实现 `FfmpegFramePipeBackend`：
  - 主进程创建临时 WAV（`renderTimelineAudio` 得到的 PCM16/48k/stereo）→ 或先渲音频；启动 ffmpeg 参数（示例）：
    `-y -f rawvideo -pix_fmt rgba -s WxH -r fps -i pipe:0 -i audio.wav -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -r fps -c:a aac -b:a 192k -ar 48000 -ac 2 -movflags +faststart -shortest? (按精确帧数/时长不使用不可控 shortest) output.tmp.mp4`
  - 帧数固定 `frameCount = endFrame - startFrame`；渲染循环在 renderer 逐帧（`renderFrameAt(rangeStartFrame+i)`）→ RGBA buffer 翻转 Y 如需要 → 发往主进程（MessagePort/转移 buffer 或 R2-0 基准选定本地 HTTP stream），主进程写入 ffmpeg stdin（背压：credits/await drain）；音频 WAV 用 `-frames:v N`/精确输入；如果音频先完成可启动 ffmpeg 等待帧。
  - 进度：按已写帧/总帧 + ffmpeg 完成阶段；取消：abort 渲染、关闭 stdin、kill 进程树、删临时文件；超时/错误捕获 stderr 摘要返回可读错误（映射“编码器/磁盘/无权限/不支持”）；内存有界（不预渲染所有帧）。
  - 备选 WebCodecs backend（R2-0 若胜出）：renderer VideoEncoder + mp4 muxer（独立包），音频 PCM/AAC? 需要 R2-0 验证；接口不暴露给上层 UI。无论哪种，**渲染帧函数/音频渲染函数/导出计划同一**。
  - 原子落盘：目标 `output.tmp.mp4`（与目标同目录唯一后缀）→ 验证 ffmpeg exit 0/文件存在/可选 ffprobe 自检尺寸时长 → rename 到 outputPath；覆盖已有输出遵循对话框确认/主进程 rename 原子策略；取消/失败删除 tmp 不破坏原文件。
  - 导出任务与状态：Renderer store/主进程 job；允许切走工作区/最小化；关闭窗口/退出时询问或取消任务并清理 tmp（R2-A 基本：退出前取消/等完成，避免残留 ffmpeg；记录 PID 清理）。
  - 导出期间冻结 Project 快照（structuredClone 除 buffer 元数据）；预览可继续浏览但不能修改/或编辑照常但导出不受影响（快照）；建议 R2-A 导出时锁定编辑 UI 但允许取消/切换查看；定案：export uses snapshot，不阻塞不要求暂停 UI（性能允许时）。

### 8.2 音频/视频时长对齐

- 视频帧数 = `endFrame - startFrame`；输出时长 = frames/fps。
- 音频采样数 = `round(frames/fps * 48000)`；`renderTimelineAudio` 从 rangeStart 采样偏移取/混音，不足补静音，超长裁掉；ffmpeg 输入 WAV 应精确该采样数（必要时用 `-af apad -t frames/fps` 或截断 WAV 文件）；视频 `-frames:v N` 精确输出 N 帧；不要依赖 `-shortest` 造成漂移。
- 无音轨/全静音：仍可按默认编码静音 AAC 轨（播放器兼容）或 `audio:'none'`（首选项/计划），R2-0 验收统一默认（建议默认静音 AAC 音轨，保证导出结构一致，测试断言）；项目没有音频对象也允许导出。

### 8.3 预览/导出统一求值

- `src/video/evaluate.ts`：
  - `evaluateVisualLayers(project, frame, canvas): LayerRenderSpec[]`（层顺序、源帧时间、crop/flip/transform/opacity、visibility）；
  - `computeLayerRect(spec, sourceSize, canvas)`；
  - `evaluateTimelineAudio(project, startFrame, frames, sampleRate)` / `renderTimelineAudio` 使用同一 clip 时间映射。
- Preview/Export 都调用这些函数；golden 测试：同一 frame 的预览 canvas 像素/导出解码帧（缩放/颜色近似）验证；固定色块/帧号避免压缩误差过大/阈值适配。

## 9. 工作区/UI/命令/状态设计

### 9.1 视图与组件

- `Project.ui.view` 扩展 `'video'`? 现有 `UiState.view` 是 `'arrange'|'detail'|'score'|'performance'|'mixer'`；为避免 schema/UI 大改，R2-A 可新增独立 `workspace: 'audio'|'video'` 状态（应用/会话/或 `ui.view='video'` v12 可选）。建议：`ui.view` 增加 `'video'`（持久化，v12 默认旧值/arrange；View 菜单新增“视频剪辑/剪辑工作区”命令 `view:switchVideo`；现有视图菜单项保留）。运行 `App` 渲染 `ProjectVideoWorkspace` when view==='video'。
- 组件划分：
  - `src/views/VideoWorkspace.tsx`：布局容器/媒体库/预览/检查器/时间线；复用现有 `TransportBar`/通知/命令面板/全局 Modal。
  - `src/components/video/VisualMediaBin.tsx`：媒体库卡片/导入按钮/代理/缺失态；可从现有 MediaBrowser 扩展最小或新组件（避免破坏音频 MediaBrowser）。
  - `src/components/video/PreviewCanvas.tsx`：canvas + 播放控制/时间显示/状态/错误回退。
  - `src/components/video/VisualTimeline.tsx`：标尺/播放头/视觉轨/音频轨对照/工具栏/吸附；使用 `videoTimelineStore`/projectStore 订阅，避免 rAF 全局重渲染。
  - `src/components/video/VisualInspector.tsx`：基础变换/裁剪/翻转/重置/内嵌音频 mute/gain 基础；选中图片/视频共用；显示来源/媒体信息/提取音频按钮。
  - `src/components/video/VideoExportDialog.tsx`：范围/分辨率/fps/质量/输出/进度/取消/错误；`modal-backdrop` + `useEscapeKey` + `useModalFocus` + `ConfirmDialog`（不使用 alert/confirm；回退按钮/错误可读；按钮文本/aria）。
  - `MediaLibrary` 复用/拆分：现有 MediaBrowser 继续音频工作区；视频媒体库共享 media store/service。
- 状态：
  - `useProjectStore` 增加 `canvas/visualTracks/visualClips/media`（或扩展 project 内）；selection `visualSelection`（clipIds/currentClipId/trackId）；`visualClipboard`；`exportJob`/`previewPrefs`/`mediaProbeCache`（app-level/缓存，不写工程 schema/撤销历史）。
  - 撤销：视觉操作通过 `runProjectTransaction`/commit；coalesce key 拖动；撤销后 selection/clipboard/playhead 可保持/清理策略明确（快照不带 UI 选择；currentClip 不存在时清空）。
  - 预览播放 rAF 更新 `playhead` 独立轻量 store（`useTransportStore`/现有 currentTime）避免整树；确保现有 transport/音频播放逻辑复用或同步。
- 命令（草案，R2-0/实现前冻结计数；需审计/帮助锚点/菜单分组）：
  - `view:switchVideo`（视图菜单）
  - `video:importVideo`、`video:importImage`（或统一 `file:importVisual`? 与 R0 importAudio 区分）；文件对话框 filters 支持类型。
  - `video:addTrack`、`video:prepareExtractAudio`? 右键「提取音频」`video:extractAudio`
  - `video:splitAtPlayhead`、`video:delete`、`video:rippleDelete`、`video:duplicate`、`video:copy`/paste? 尽量复用现有 edit: cut/copy/paste/delete 或新建 visual context commands；需避免命令上下文冲突，明确 preserve 旧音频命令。
  - `video:export`
  - 播放/逐帧命令尽量复用现有 transport（不重复注册）。
- 菜单/右键/命令面板：File 导入子项/导出；View 工作区切换；Video 相关右键（视觉片段：裁剪/分割/删除/复制/提取音频/替换/属性）；工具栏/时间线按钮；快捷键冲突检测复用 bus/audit。
- 帮助锚点/隐私/许可：命令帮助说明、格式支持矩阵、提取音频/代理/导出/导入说明；新弹窗 Esc/焦点合同测试；qualityContract 保持。

### 9.2 首选项（应用级）

新增/扩展「视频」页（或首选项分类新增）：
- 画布/序列默认：1920×1080、30fps、背景色、图片默认时长、比例预设；
- 预览：代理开关/代理高度（720/540/auto）、自动/手动代理、预览分辨率预算/性能提示；
- 媒体：导入默认 managed/linked（风险确认）、缓存目录/上限/清理、staging 清理策略；
- 导出：默认分辨率/fps/质量/crf/码率/音频码率/软件编码（硬件加速选项标注实验/R2-0冻结）；
- 工具链：状态（ffmpeg/ffprobe 版本/路径/许可/不可用原因），可自定义路径（高级），测试按钮。
- 不写工程 schema；配置加密/路径/校验沿用 userStore/config。

## 10. 持久化/恢复/缺失媒体详细设计

### 10.1 Save/Save As/Revert

- `buildPersistencePayload` 扩展：
  - `projectJson` v12（包含 canvas/visualTracks/visualClips/media 元数据）。
  - `mediaBuffers`（现有音频/恢复兼容）+ `mediaFiles` manifest（视频/图片/提取音频的受管文件源路径/相对路径或 linked 引用；大文件不读入内存）。
  - Save 到当前工程目录：流式复制缺失/新/变更受管媒体（媒体源 = runtime resolved path；如已在目标目录同路径跳过），先写临时文件/rename；全部媒体就绪后写 project.json.tmp/rename；失败保持旧 project.json 和已存在内容不被半改。
  - Save As 新目录：复制所有 managed 媒体（当前项目或 staging/staging）；不修改旧目录；媒体源不存在返回缺失媒体错误/询问重链/仍保存占位策略按 R1 保留缺失元数据并警告；不写视频二进制进 `project.json`。
  - Revert：脏确认→从磁盘重载 v12→重置撤销/选择/视觉缓存并清理旧预览资源；Esc 取消保留编辑；媒体路径解析/缺失重新计算。
- `LoadResult`/project:load v12：返回 `projectJson` + `mediaFiles`（仅现有音频小文件兼容）+ `mediaManifest`（visual/audio resolved status/token?）。视频不返回 ArrayBuffer；用 media protocol token/路径解析；或 runtime `resolveMediaRuntime(mediaId)` IPC 返回路径 token。
  - 安全：主进程只允许已登记项目目录/媒体文件读取；不暴露任意文件；protocol token 在加载/导入时建立，项目切换/删除释放。
  - 旧音频 `fromPersisted` 接收 `mediaBuffers` 兼容保留；`fromPersisted` v12 初始化视觉媒体 runtime map/tokens 通过 API 获取。

### 10.2 自动恢复/崩溃恢复

- 自动恢复快照仍写 `userData/recovery/snapshot.json` 轻量 JSON（v12）+ 媒体 manifest；不复制视频大媒体到 recovery 目录：
  - 快照记录每个 visual/clip 引用 media 的 logical relative file + runtime source path/staging path/linked path + checksum/kind；恢复时优先解析原受管媒体已保存位置/ staging 仍有效文件；找不到→缺失媒体提示/重链占位，不崩。
  - 恢复启动 `restoreRecoverySnapshot` 重建 runtime media map/tokens；恢复后置脏、projectPath=sourceDir 等沿用 R1-C；恢复/丢弃/正常退出清理合同扩展；自动快照触发按偏好设置（已有 R1-C 1.2s 防抖）覆盖视觉更改。
- 崩溃/取消清理：临时导出/staging/tmp 清理策略、启动清理过期未引用 staging、不删已入工程受管媒体/源文件。

### 10.3 缺失媒体与重链

- `mediaModel` 扩展：`findMissingVisualMedia(project)`（媒体条目不完整/文件不存在/linked 缺失/kind 不匹配）；`applyRelinkToVisualClips`（替换 media 元数据/保持 clip transform/位置、按新源时长钳制 `sourceIn/duration` + UI提示）。
- `MissingMediaDialog` 扩展或新增 `VisualMissingMediaDialog`? 优先扩展现有 dialog 支持 kind/filters：视频缺失用视频文件选择器（主进程 `openMediaFile(kind)`/`openVideoDialog`），图片用图片；音频保持原 `openWav`。重链通过主进程 probe/校验，同类型/成功才更新；事务可撤销；Esc 取消。
- 保存时缺失：保留 media 元数据与引用、不写坏 JSON；重链后可保存写回受管媒体。恢复/重开仍 warning。

## 11. 打包/工具链/许可（R2-0 结论后实施）

- `electron-builder.config.cjs`：`extraResources` 增加 media tools 目录/许可/版本信息；避免原材料/源码；R2-0 决定二进制来源（npm 包/官方下载/自建）与校验策略；构建脚本 `scripts/build-installer.cjs` 增加 stage/download/verify/guard；许可文件随安装包。
- `pnpm build:installer` 产物体积记录；安装版真实 smoke：启动、导入视频（fixture）、预览/提取音频/导出、保存/重开、卸载/升级；确保 `$APPDATA`/user data 隔离。
- 若不内置 FFmpeg（许可/体积不可接受）：首选项/安装后状态明确提示需配置媒体工具路径或自动使用备选 WebCodecs；但 R2-A 导出/导入必须仍有可行默认路径；不能出现“功能在但不可用且无原因”。
- 源码/安全守卫更新：允许清单只含编译产物+受控工具链/许可；禁止模型/测试/源码/大临时文件。
- 版本/发布说明/帮助/已知限制同步。

## 12. 测试与性能计划

### 12.1 视频/音频夹具

- 生成脚本（R2-0）：确定性 MP4 fixture：
  - `video-2s-1080p30-colorbars-audio440.wav`（前 1s 红/后 1s 蓝 + 帧号图案或纯色更易断言；立体声/单声道测试；音轨 440Hz）；
  - `video-2s-1080p30-silent.mp4`（无音轨）；
  - `image-640x360.png`（纯色/棋盘）；
  - `audio-440.wav`（已有 helper 复用）；
  - 损坏/截断文件、旋转 90° 视频、VFR 示例（如可生成）、大文件/长视频（性能/限制，按需生成不常驻仓库）。
- 使用 ffmpeg 生成/ffprobe 验证（R2-0）；fixtures 放测试临时目录生成，不提交大二进制；测试断言颜色/帧号/时长/fps/音频主频/峰值/声道。

### 12.2 单测/契约

- `timebase` 帧对齐/转换/导出范围/采样数；`timelineOps` 每个操作/边界/重叠/锁/隐藏/撤销合并；吸附候选；`evaluateVisualLayers`/`computeLayerRect`（含 crop/flip/rotation/opacity/背景）；`renderTimelineAudio` 对齐/无音轨/静音/提取音频/独立音频优先/双声配置；`exportPlan` 帧数/采样数/参数。
- schema v12 迁移 v1–v12 fixture/往返/损坏默认值；`SourceMedia` video/image 校验；Save As/媒体 manifest/恢复路径解析纯函数。
- MediaToolchain：probe fixture 参数/错误/超时/取消（调用真实本地工具或 mock spawn）；主进程 media protocol token/range/缺失/安全路径；staging 清理。
- 语音服务/助手等不在本块；不掺入。

### 12.3 真实 Electron E2E（草案编号，实现时分配）

1. **视频基础闭环（主验收）**：生产构建窗口/隔离 env → 导入视频+图片+音频（真实对话框拦截）→ 媒体库显示元数据/缩略图 → 视频轨添加/移动/裁剪/分割/删除/波纹/复制/吸附 → 检查器改变 x/scale/rotation/opacity/crop/flip → 预览 canvas 状态/像素快照/当前帧 → 导出 MP4（真实保存对话框）→ ffprobe 断言 + 抽帧像素/颜色/顺序 + 音频指标 → 保存到隔离目录/新建/重开复现 → Ctrl+Z/Ctrl+Y 多次 → console/pageerror=0。
2. **音频桥闭环**：导入含 440Hz 音轨视频 → 提取音频到独立音频轨（原视频静音、单事务）→ 切音频工作区打开波形/改增益或效果/裁剪 → Bounce WAV 指标 440Hz/时长/幅度变化 → 导出 MP4 音频指标与 Bounce 一致、无原声重复（用 880Hz 原声+修改特征/静音断言）→ 保存重开仍链接/静音/音频存在 → 撤销提取恢复。
3. **取消/错误/缺失媒体**：导出取消/编码失败模拟（无效输出目录/写保护）无残留/不覆盖已有文件/可继续；损坏视频导入可读错误无脏工程；删除受管媒体后重开 warning+占位→重链同类型视频后预览/导出恢复→保存写回媒体→重开无缺失；Esc/取消不写。
4. **保存/恢复/Save As/Revert**：Save As 原目录不变/新目录媒体完整；Revert 脏确认/Esc/确认重载重置撤销/清理缓存；自动恢复快照异常退出重启提示→恢复后视频轨/片段/画布/参数/媒体可预览/导出→丢弃/正常退出合同扩展；旧 R1 E2E 27/28/30/31 等不回归。
5. **代理/性能/预览同步**：代理启用后预览走代理/导出仍原分辨率；性能记录/时限；音频主时钟测试样片（画面色块 + 音频脉冲）采样偏移 ≤1 帧；无音轨视频播放/seek；CPU/WebGL 回退可运行提示。
6. **UI/合同**：新工作区入口/菜单/命令面板/右键/快捷键/首选项；模态 Esc/焦点合同/无 window.alert/confirm；图标按钮可访问；小窗口布局/滚动；帮助锚点/能力审计。

### 12.4 性能基准（R2-0 冻结数值）

- 基准机配置记录（CPU/内存/GPU/磁盘/OS）；样片：1080p30 10s（2 视频层 + 图片/音频）代理/原片、3 层；指标：
  - 预览：代理帧率均值/p95 帧时间/丢帧/内存；无代理原片参考；UI 操作/滚动帧时间；
  - 导出：总耗时/每秒帧/CPU/GPU 峰值内存/临时文件清理/取消响应时间；
  - 导入/代理：probe 时间、复制吞吐、proxy 生成速度、内存峰值；
  - 大文件/长视频限制/错误。
- 回归阈值写入 perf 测试/记录；不满足预算则调整方案（WebCodecs/更低预览分辨率/降级代理）在 R2-0 决定，不带病进入大规模 UI。

## 13. 风险与缓解（本块）

| 风险 | 缓解/决策 |
|---|---|
| FFmpeg 许可/体积/下载失败/工具不存在 | R2-0 评估/许可记录/镜像与校验/安装包增长可接受；备选 WebCodecs；明确错误/诊断 |
| 帧管线 IPC/ffmpeg 吞吐不足 | 背压/转移 buffer/本地 HTTP stream/WebCodecs 基准比较；锁定导出时预览策略 |
| 音画同步/帧率/旋转/VFR | 音频主时钟、帧网格、trace 测试、probe旋转/VFR 处理/限制提示、导出帧/采样精确 |
| 视觉域与旧音频回归 | 独立 visual 数据域、复用现有 store/事务、不重写音频；旧 504+35 回归门 |
| 大视频内存/OOM | 代理、流式主进程、不通过 IPC 传大文件、video/texture 池/缓存 LRU/长素材阈值提示 |
| 媒体保存原子/恢复丢文件 | staging + manifest + temp/rename、恢复引用、缺失重链占位/不删源、Save As 保护 |
| 提取音频双声/时间不准 | 默认 split-independent 并静音原视频；统一时间映射/E2E 双频验证；导出仅消费激活音频路径 |
| WebGL/Canvas 像素/颜色/翻转差异 | 统一求值矩阵/固定色块与像素测试/preview-export 对比/颜色空间固定 sRGB |
| 范围膨胀 | 本块只 R2-0+A，不做字幕/复杂画面/多轨/关键帧/转场/调色等；R2-B 之后；R2-0 先验证再开工 |

## 14. 未决项（R2-0 已冻结）

1. **工具链**：FFmpeg/ffprobe 侧车，主进程 `MediaToolchain`（参数数组、超时/取消/错误摘要、中文路径测试）；R2-0 原型使用 `@ffmpeg-installer/ffmpeg@1.1.0`（ffmpeg 2018 GPLv3 build，64,458,752 字节）与 `@ffprobe-installer/ffprobe@2.1.2`（80,995,328 字节）。打包以 `resources/media-tools/win32-x64/` 为运行时路径，GPLv3 许可/源码声明与安装包增量在 B1-9.4 落盘，环境变量/外部路径兜底。
2. **导出主路径**：FFmpeg rawvideo frame-pipe（主进程写 stdin）+ 离线 PCM WAV → libx264/yuv420p + AAC（有音频对象时 48k stereo 192k；无音频对象则 `-an` 无音轨），`preset medium / CRF 18 / CRF 或码率可配`，临时文件 + ffprobe 校验 + rename 原子落盘。WebCodecs（Electron 31.7.7 仅 H.264 High/AAC 等可用，需额外 MP4 muxer）作为备选/优化，不进入 R2-A 主路径。
3. **预览同步**：音频对象存在时 AudioContext 音频主时钟 + 静音 HTMLVideoElement；追帧以 `playbackRate` 微调（±6%）为主、大偏差/丢帧才 seek（阈值 150ms，冷却 2s）；纯图片/无音频用 rAF 帧时钟。显示帧/输出延迟校准在 B1-4 实现与复测，目标是相对音频时钟 ≤1 帧（30fps 下 33.3ms）。
4. **提取音频**：R2-A 默认 `split-independent`（原视频 `audio.muted=true` + `linkedAudioClipId` 仅记录来源，不强制联动；可选 `linked-copy` 保留原视频声音，UI 警告可能双声）；完整音频流提取为 48k/stereo/PCM16 WAV，缓存按 mediaId+checksum+提取参数键控；短/中素材阈值冻结为**源视频时长 ≤10 分钟**（PCM 约 115MB）自动完整提取/解码，超限给出可读限制提示（长素材流式留 R2-G）；导出/离线渲染经独立提取 AudioClip 优先，避免双声。
5. **导出默认/范围**：默认导出范围 `[0, max(旧音频/MIDI 结束时间, 视觉片段结束时间)]`，不额外加 2s 尾；输出帧数=range 帧数，音频采样数=`round(frames/fps*48000)`，不依赖 `-shortest` 漂移。无音轨/静音序列默认无音轨（`-an`），有音频对象默认 AAC 48k stereo 192k。软件 x264 默认（hardware=off），确定性优先。
6. **schema v12**：按 §3 冻结并在 `src/project/schema.ts` / `src/video/model.ts` / `src/project/mediaModel.ts` 实现，`schemaHistory.test.ts` 覆盖 v1–v11 迁移 + v12 fixture 往返；`ui.view` 的 video 扩展留 B1-5 接入（不改变 schema 版本）。
7. **代理/缓存/存储**：managed 默认，linked 可选并显示风险；staging 在 `userData/media-staging`，缓存（缩略图/代理/提取音频）在 `userData/cache`，LRU/清理在 B1-2 实现；代理默认 720p（可选 540p/关闭），导出永不用代理；`MediaProtocol` 用 token 映射授权文件、支持 Range。
8. **工作区 UI/命令/快捷键**：新 `VideoWorkspace` + `VisualTimeline`/`PreviewCanvas`/`VisualInspector`，命令 `view:switchVideo`、`video:*` 等在 B1-5/B1-9 注册与审计；不重写旧音频工作区。

## 15. R2-0 实测结论（2026-12-23，详见 `adr-r2-0.md`）

| 项 | 实测结果（样片/环境） | 结论 |
|---|---|---|
| FFmpeg frame-pipe 导出 | 1920×1080@30，300 帧 10s 合成层 + 440Hz 音频，默认 medium/CRF18/AAC192k：3,537ms（0.354× 实时），ffprobe：h264/yuv420p/300 帧/10s + aac 48k stereo；输出 141,679 字节 | 远低于 ≤2× 实时（≤20s）预算；冻结为主路径 |
| WebCodecs 能力 | Electron 31.7.7 / Chrome 126：`avc1.640028`(High) 与 `mp4a.40.2` 支持（软/硬/默认），Baseline/Main 不支持；VP8/VP9/AV1 软件可用 | 作为备选，不承担 R2-A 主导出（缺 muxer/配置限制） |
| 预览音画同步 | Electron 60s 640×360@30 样片 + 440Hz WAV；playbackRate 微调，0 次 seek；稳态(≥24s) 音频-视频时钟误差 avg 3.41ms / p95 8.32ms / max 28.27ms（1 帧=33.3ms），视频帧率 29.99fps | 时钟追帧达标；B1-4 仍需校准显示帧/输出延迟 |
| 内嵌音频提取 | 1080p30 10s AAC 视频 → 48k stereo PCM16 WAV：96ms（0.01×实时），1,921,102 字节，480,256 帧 / 10.005s；主频 440.27Hz（源 440Hz） | 提取缓存策略可行 |
| 测试夹具/工具链 | 真实 ffmpeg/ffprobe probe（视频/图片/音频/损坏/缺失/中文路径）、取消/超时、提取 PCM/缩略图、schema v12 迁移测试 | 全部通过；作为 B1-2/B1-10 基础 |
