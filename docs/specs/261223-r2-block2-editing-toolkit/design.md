# R2 第 2 大块：R2-B 传统剪辑工具箱 + 视频→音频桥（schema v13）设计

> 日期：2026-12-23。对应 requirements.md。扩展 R2-A 视觉域与媒体服务；不改变旧音频/MIDI 轨道持久化结构（仅新增可选扩展字段）。

## 1. 数据模型（schema v13）

`PROJECT_SCHEMA_VERSION = 13`。v12→v13 迁移仅规范化/补默认，不改写旧字段语义。

### 1.1 视觉片段扩展（`VisualClip`，全部可选以兼容 v12 缺省）
- `transform` 增加可选：`scaleX?: number`（0.01..100）、`scaleY?: number`（0.01..100）、`blendMode?: BlendMode`（`normal|multiply|screen|darken|lighten|add`）
- `speed?: number`（0.25..4；保留现有字段语义；`reverse?: boolean`；`freezeFrame?: boolean` 定格在 `sourceIn`）；`speedCurve?: Keyframe[]`（片段内局部时间速度关键帧，0.25..4×，存在时优先于标量 speed，源时间按确定性速度积分映射；提取音频按平均速度映射并提示）
- `filters?: VisualFilters`
  - `brightness, contrast, saturation, temperature, tint`（-1..1）、`blur`（0..50）、`vignette`（0..1）、`grain`（0..1）
- `transition?: VisualTransition`
  - `type: 'dissolve'|'wipe'|'zoom'|'slide'|'rotate'`，`placement: 'in'|'out'`，`durationSec`（0.05..10），`direction?: 'left'|'right'|'up'|'down'`，`easing?: EasingKind`
- `mask?: VisualMask`
  - `shape: 'rect'|'ellipse'|'line'|'pen'`，`x,y,width,height`（0..1 归一化图层局部坐标），`rotation`（度），`feather`（0..1），`expansion`（-0.5..0.5），`invert`，`points?: {x,y}[]`（pen）
- `chromaKey?: VisualChromaKey`
  - `enabled`，`color`（`#rrggbb`），`similarity`（0..1），`smoothness`（0..1），`spill`（0..1）
- `animations?: AnimationTrack[]`
  - `property: string`（如 `transform.opacity`、`transform.x`、`audio.gain`、`filters.brightness`）
  - `keyframes: Keyframe[]`（`timeSec` 相对片段起点 0..duration，`value`，`interpolation: 'linear'|'hold'|'easeIn'|'easeOut'|'easeInOut'|'bezier'`，`bezier?: [x1,y1,x2,y2]`）
- `audioDucking?: VisualAudioDucking`（R2-B4 基础）：`enabled`，`amountDb`，`attackSec`，`releaseSec`（作用于提取/独立音频的 ducking 自动化基础）
- `linkedAudioGroupId?: string`（可选链接组基础）

### 1.1b schema v13 其他可选字段（旧音频/MIDI 兼容）
- `AudioClip.playbackRate?: number`（0.25..4，缺省 1）与 `AudioClip.reverse?: boolean`（倒放基础）：提取音频与视频 speed/reverse 映射一致；`AudioEngine`/`Bounce`/`PreviewAudioController` 共用 `resolveAudioPlaybackWindow` + 反向缓冲区缓存。
- `Project.beatMarkers?: number[]`（工程时间线秒，升序去重）：手动节拍点，参与时间线吸附/保存/往返。
- `VisualClip.animations` 属性用 `resolveVisualClipAtTime` 解析（设计早期命名 `evaluateVisualClipAtTime` 合并为该实现）。

### 1.2 转场/滤镜即时求值
- `evaluateVisualClipAtTime(clip, localTimeSec)` 纯函数产出有效 `{transform, filters, opacity, audio}`；先取静态值，再应用 animations（按属性覆写）；转场在 in/out 窗口内叠加透明度/变换/`transitionState`；渲染层读取解析结果，保证预览/导出同一公式。
- 逐帧效果：基础调色（brightness/contrast/saturation/temperature/tint）走 WebGL2 片元着色器 `u_filter`/`u_filter2`（每层设置，切换到无滤镜层时显式重置）；Canvas2D 统一完成 `ctx.filter` 基础的完整滤镜/离屏色温·色调·暗角·噪点/蒙版/色度键/擦除转场裁切/混合模式；`compositingPolicy.ts` 在存在 blur/vignette/grain、蒙版、色度键、擦除转场、非普通混合模式或这些滤镜关键帧时自动切换 Canvas2D（预览/导出同源），WebGL2 继续承担基础变换/透明度/基础调色/关键帧/变速/叠化·缩放·推拉·旋转转场。混合模式基础集合 `normal|multiply|screen|darken|lighten|add`。
- 关键帧曲线编辑器：SVG 采样曲线/播放头线/关键帧圆点拖动（指针捕获+合并撤销）/双击空白添加/帧吸附/时间与数值输入/邻接时间约束；属性范围/采样/帧吸附纯函数在 `keyframeEditor.ts`。
- 节拍检测：`beatDetection.ts` 能量通量峰值 + 最小间隔 + 中位间隔 BPM 估算；源缓冲节拍经 `mapSourceBeatsToTimeline` 按 offset/speed/reverse 映射到时间线；检查器「本地检测节拍点」经 `addBeatMarkers` 单事务写入。
- 预览音频：`PreviewAudioController` 同时调度未静音视频内嵌音频与项目音频片段（提取/独立 AudioClip：变速/倒放/淡变/增益/静音与 solo/轨道 gain·pan·automation），与 Bounce/导出同源。
- 色度键 CPU：Canvas2D 离屏像素按 RGB 距离移除近似色并做溢色抑制；蒙版支持 rect/ellipse/line/pen 基础与羽化/扩展/反转。

### 1.3 渲染接口
- `VisualLayerSpec` 扩展 `filters`、`transition`（含 progress）、`mask`、`chromaKey`、`blendMode`、`resolvedTransform`、`resolvedAudio`。
- `VisualClip` 仍由 `groupVisualClipsIntoTracks` 嵌套持久化；normalize 函数保证非法值回退并不污染旧 v12 缺省对象；`cloneVisualClip` 深拷贝供 Store 快照/撤销使用。

## 2. 纯函数与 Store 编辑操作
- 新模块：
  - `src/video/animation.ts`：关键帧规范化、缓动/贝塞尔求值、属性路径 get/set、`resolveVisualClipAtTime`、`sampleAnimationTrack`、`addKeyframe` 辅助。
  - `src/video/editingModel.ts`：BlendMode/Filters/Transition/Mask/ChromaKey/Ducking 类型与归一化/默认值/滤镜字符串 helper。
- `timelineOps.ts` 新增操作（全部不可变 + `changed:false` 可读 reason）：
  - `setVisualClipFilters`、`setVisualClipBlendMode`、`setVisualClipSpeed`、`setVisualClipTransition`、`setVisualClipMask`、`setVisualClipChromaKey`
  - `upsertVisualKeyframe`、`removeVisualKeyframe`、`setVisualAnimationInterpolation`、`clearVisualAnimation`
  - 保留/修复 `split/trim/move` 对 `speed/reverse` 的映射；linked 提取音频拆分联动由 Store 事务处理。
- `projectStore.extractAudioFromVisualClip` 扩展 `mode?: 'split-independent'|'linked-copy'|'audio-only'`（兼容 linkedCopy）与 linked group 字段；支持按当前速度/源入点映射（speed=1 精确，变速下按提取规则钳制/记录 warning）。

## 3. UI
- `VisualInspector` 分节：变换（加入非等比 scaleX/scaleY/混合模式）、滤镜/调色滑杆与预设（一键）、变速（速度/定格/倒放）、转场（类型/位置/时长/方向）、蒙版（形状/参数/反转）、色度键（启用/颜色/容差/边缘/溢色）、关键帧（属性选择/播放头添加/删除/列表/插值）、提取音频模式。
- 新增命令/能力审计：`video:addKeyframe`、`video:removeKeyframe`、`video:toggleDucking` 等（如纳入面板），并同步帮助与 command-inventory。
- `VisualAudioInspector`/响度分析面板（下方/侧栏）显示 RMS/峰值/近似 LUFS（标注非认证）；节拍点手动标记基础可在时间线 UI 添加/显示。

## 4. 音频桥与混音增强
- `src/audio/analysis.ts` 扩展/新增纯函数：从 `AudioBuffer` 计算 RMS/峰值/近似 LUFS（说明非认证）。
- `src/video/ducking.ts`：根据主/语音区间与音乐片段生成 ducking 包络（attack/release/amount），应用到 Bounce/PreviewAudio 的 GainNode 调度或片段音频关键帧（可撤销）。
- 提取音频模式：split-independent 默认；linked-copy 保留原声；audio-only 静音原视频并生成音频（与 split-independent 的区别为不修改视频视觉/链接标记策略文档化）；`audioDucking` 基础。

## 5. 导出/验证/发布
- `ExportPlan` 无需改变容器参数；`frameExport` 使用统一 Canvas2D 求值（含动画/滤镜/蒙版/色度键/转场/混合模式）；`exportAudio`/`Bounce` 包含提取音频/速度/ducking/音频关键帧。
- 导出预设基础项可先写 `videoDefaults` + dialog（已有分辨率/fps/CRF）；基础批处理接口在模块层预留（不做 UI 队列外扩）。
- 测试：纯函数单测、Store 事务撤销测试、真实 Electron E2E（多轨/变换/滤镜/转场/关键帧/蒙版/色度键/变速/提取模式/音频/导出产物 ffprobe/抽帧/RMS）、schema v1–v13 迁移/往返、旧 R1/R2-A 回归。
- 文档同步：feature-matrix/epics/acceptance/command-inventory/E2E README/执行记录；R2-A 仍保持开放文档状态，不因 R2-B 开工自动关闭。
- 风险/边界：钢笔蒙版/高级混合/色度键为 MVP 基础精度；不冒充专业调色/跟踪/抠像；R2-D/E/F/G 仍按原计划。

## 6. 兼容性
- v12 工程加载：`migrateV12ToV13` 将 `version` 置 13 并规范化新增可选字段（缺省不写脏数据）；v1–v11 链式迁移保持。
- 旧 R2-A E2E/测试断言 `version === 12` 的固定值将更新为 13；新增 v12 fixture 迁移到 v13 的断言保留旧工程可读。
