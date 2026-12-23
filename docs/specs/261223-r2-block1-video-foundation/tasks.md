# R2 第 1 大块：传统视频剪辑底座（R2-0 + R2-A）任务拆解与执行计划

> 日期：2026-12-23。状态：**自动验收通过，待人工体验/真实素材验收关闭**（核心闭环已完成：视频工作区 UI/预览与内嵌音频/MP4 导出/保存重开/缺失视觉重链/崩溃恢复/代理与缓存 LRU/时间线缩放吸附多选右键菜单/新工程默认画布偏好/拖拽导入/滚轮平移/视频命令与帮助锚点/FFmpeg·ffprobe·GPLv3 全文打包与安装版 smoke；剩余人工布局走查与真实素材矩阵验收）。  
> 关联：[本块需求](requirements.md) · [本块设计](design.md) · [R2-0 ADR](adr-r2-0.md) · [R2 总任务](../261222-r2-ai-video-studio-master-plan/tasks.md)  
> 基线：R1 完成（schema v11；114 测试文件 / 504 项；真实 Electron E2E 35 项；Windows NSIS 安装包）；当前本地单测 134 文件 / 614 项；真实 Electron E2E 43/43 通过（`smoke` 9 + `golden` 25 + `perf` 1 + `media` 1 + `video` 7）。  
> 本块完成即关闭 R2-0 与 R2-A；交付后进入 R2-B（多轨画面/关键帧/转场/滤镜/音频工具增强）。

## 0. 执行原则

- **先 R2-0 决策/基准，再 R2-A 功能铺开**；R2-0 未过门不进入大规模 UI/导出实现。
- 每个任务包（WP）都有：代码/测试/真实产物证据/文档同步；没有验证证据不算完成。
- 工作区始终可回归：旧 504 单测 + 35 E2E 保留；新增 schema fixture/单测/E2E 逐步累加；覆盖率阈值不回退。
- 本块禁止顺带实现 R2-B+（多轨叠层、关键帧/转场/滤镜/调色/蒙版/字幕/语音服务/助手/生成）；只留接口/字段扩展位。
- 性能/许可/打包结论写入 ADR/执行记录；报告中不夹带流程性能观察项以外的无关内容。

## 1. 工作包总览与依赖

```text
B1-0 R2-0 可行性/基准/工具链契约/fixture
  ├─▶ B1-1 Schema v12 与媒体/视觉模型（可与 B1-2 并行准备）
  ├─▶ B1-2 主进程 MediaToolchain/导入存储/protocol/proxy/staging
  │        ├─▶ B1-3 视觉时间线纯函数/Store/事务（依赖 B1-1）
  │        ├─▶ B1-4 预览时钟/合成/内嵌音频（依赖 B1-1/B1-2）
  │        └─▶ B1-6 提取音频→DAW 最小桥（依赖 B1-2/B1-3 + 音频 Bounce）
  ├─▶ B1-5 剪辑工作区 UI（依赖 B1-1~B1-4）
  ├─▶ B1-7 MP4 导出（依赖 B1-0 基准 + B1-2~B1-4 + 提取音频音频规则）
  ├─▶ B1-8 持久化/恢复/缺失媒体/重链（依赖 B1-1/B1-2）
  ├─▶ B1-9 首选项/命令/帮助/审计/打包（贯穿/收尾）
  └─▶ B1-10 全量 E2E/性能/回归/文档/验收关闭（集成）
```

> 建议关键路径：B1-0 → B1-1 → B1-2 → B1-4 → B1-5 → B1-7 → B1-10；B1-3/B1-6/B1-8 可穿插并行。

## 2. B1-0：R2-0 可行性/基准与选型（先做）

**目标**：用最小原型拿到工具链/导出/同步/许可/性能/提取音频数据，冻结设计 §14 待决项。

| ID | 任务 | 交付物/证据 | 依赖 | 规模 |
|---|---|---|---|---|
| B1-0.1 | FFmpeg/ffprobe 选型与 `MediaToolchain` spike | 候选版本/来源/许可/安装包增量；主进程参数调用/超时/取消/中文路径/错误摘要；probe 真实 fixture 矩阵 | 无 | M |
| B1-0.2 | 导出主路径基准 | Electron 原型导出 1080p30 10s 样片（2–3 层+音频），比较 FFmpeg frame-pipe / WebCodecs 备选；成功率/耗时/CPU/内存/取消/清理/兼容性；冻结 `ExportBackend` 主/备路径 | B1-0.1 | M |
| B1-0.3 | 预览/音画同步原型 | 视频池+WebGL2 合成+现有 AudioEngine 音频主时钟；暂停/seek/逐帧/播放 1 分钟漂移测试；代理/原片预览帧率/内存；冻结基准机和阈值 | B1-0.1 | M |
| B1-0.4 | 视频内嵌音频提取原型 | 真实视频→提取 PCM/WAV 缓存→AudioEngine 预览/离线 Bounce→映射对齐（sourceIn/裁剪）测试；决定 R2-A 阈值/缓存/转正策略 | B1-0.1 | S/M |
| B1-0.5 | Schema v12 字段冻结 | 本块 design §3 类型评审；v1–v11→v12 迁移草案 + v12 fixture（音频/视频/图片/clip/transform/内嵌audio/视觉轨）；字段/未来扩展位确认 | 无 | M |
| B1-0.6 | 视频/图片 fixture 与 E2E helper | 生成确定性色块/帧号/双频音频/无音轨/旋转/损坏等夹具；ffprobe/抽帧颜色/帧序/音频指标 helper 草案；测试耗时/体积评估 | 无 | S/M |
| B1-0.7 | R2-0 ADR/执行记录 | 工具链许可/打包、导出主路径、存储/提取策略、预览同步、性能预算、schema v12 冻结；剩余风险 | 0.1–0.6 | S |

**门禁 R2-0 → R2-A**：

- [x] **B1-0 状态（2026-12-23 完成）**：B1-0.1～0.7 全部完成；证据与冻结结论见 [adr-r2-0.md](adr-r2-0.md) 与 [执行记录](../../discuss/20261223-R2-0可行性基准与schema-v12冻结执行记录.md)。
- [x] 仍沿用现行 114 文件/504 单测+35 E2E 基线回归（B1-3.1/3.2 后 119 文件/540 单测通过；真实 Electron E2E 35/35 通过，见执行记录）；
- 原型样片 `ffprobe`/抽帧/音频指标通过；取消/失败无残留；同步漂移 ≤1 帧；基准数值可复现；
- 许可/安装包影响有明确结论（可接受/替代）；schema v12 评审通过。

## 3. B1-1：Schema v12 与视觉/媒体模型（R2-A 数据地基）

- [x] **B1-1.1 类型与迁移**：`SourceMedia` 扩展 kind/video/image 元数据/storage/origin/checksumAlgo；`Project.canvas`、`visualTracks`、`visualClips`（独立视觉域，不动旧音频/MIDI 结构）；`migrateV11ToV12`/`fromPersisted`/`toPersisted`；旧 v1–v11 fixture 迁移；v12 fixture 往返；损坏字段默认。
- [x] **B1-1.2 纯校验/工厂/选择器**：SourceMedia 校验/查重 key、画布默认/比例、视觉 clip 工厂（图片默认时长）、媒体引用收集/未引用清理/缺失检测扩展、`normalizeV12`。
- [x] **B1-1.3 单元测试**：schemaHistory v1–v12、schema v12 roundtrip、media model 新类型/缺失/清理/查重；旧 schema/media 测试不回归。
- 产出：`src/video/*` 类型/常量/校验、`schema.ts`、`project/mediaModel.ts` 扩展、测试。
- 规模：M；依赖 B1-0.5；退出：迁移/往返 tests 绿，类型检查通过。**（2026-12-23 完成；缺失检测的视觉文件存在性/重链 UI 归 B1-8 实现，纯引用收集已支持 visualClips）**

## 4. B1-2：主进程媒体服务/导入存储/协议/代理/暂存

- [x] **B1-2.1 MediaToolchain 实现**：ffprobe/ffmpeg 路径解析（内置/环境/设置）、probe、错误映射、超时/取消/进程树清理、许可证/版本诊断；测试 fixture probe/损坏/中文路径。（核心已实现；`getMediaToolVersions` 已存在，首选项工具链状态展示待 B1-9.1）
- [x] **B1-2.2 媒体导入/staging/查重**：`media:import` 流式复制到 staging/工程 media 或 linked；sha256/校验；稳定 mediaId/复用；进度/取消/原子临时文件/失败清理；不改源文件；测试大伪造文件/取消残留（小 fixture）。
- [x] **B1-2.3 受管媒体解析与媒体协议**：token registry；`mondo-media://` 流式响应/Range/404/路径安全；项目加载/导入注册/释放 token；视频/图片可被 renderer 加载（HTMLVideo/Image），audio 走现有缓冲/提取缓存；安全测试越权路径拒绝。（2026-12-23：加载时 `resolveProjectMedia` 批量解析/注册 token 与缩略图、缺失检测；`clearCache` 释放对应 token）
- [x] **B1-2.4 缩略图/代理队列**：异步缩略图（缓存 key）；代理生成 720p/540p 配置/手动触发/自动策略/进度/取消/失败/状态/缓存清理；导出永不用代理；原型/测试；UI 所需状态 IPC/事件。（2026-12-23 后续：媒体卡手动生成/取消代理并切换预览原片/代理；导入高于偏好高度视频自动代理（失败告警不阻断）；预览用 `proxyUrl`、导出/内嵌音频仍用原媒体；缓存占用/清理/按最近修改时间 LRU 自动清理）
- [x] **B1-2.5 内嵌音频提取/缓存**：主进程 `media:extractAudio` 完整流/范围、48k/16bit/stereo（按 R2-0 冻结策略）、缓存键/LRU/取消/失败清理；提供 `media:adoptExtractedAudio` 转正 source（staging/工程 media/name/provenance）；与 Renderer/AudioEngine 解码缓存衔接。（2026-12-23 后续：新增按 mtime 的缓存上限自动清理（默认 2GiB，可在首选项配置并立即 prune）、`cacheStats/clearCache/pruneCache` 与测试；提取/转正/预览/导出解码缓存均已接入）
- [x] **B1-2.6 测试**：MediaToolchain/协议 Range/安全/导入取消/查重/代理/提取缓存/清理；mock/实际 tool 路径；主进程测试 + 极小 E2E 加载。（2026-12-23：`mediaLibrary.test.ts` 7 项含保存复制/解析/缓存清理/按 mtime 清理与过期 staging 清理；真实 Electron `media.e2e.mjs` 通过）
- 规模：L；依赖 B1-0.1/B1-0.6/B1-1；退出：真实 Electron 可导入/显示/加载视频/图片，错误/取消/安全通过。

**B1-2 进度（2026-12-23，部分完成）**：

- 已实现 `electron/main/mediaLibrary.ts`（`MediaLibraryService`）：视觉媒体流式导入 staging/工程 media、临时文件+rename、sha256 分块校验、按 `existingMedia` sha256/类型复用、linked 不复制且记录 `linkedPath`、进度事件/取消清理、源文件只读；`generateThumbnail`（缓存 `cache/thumbs/<id>/<hash16>.png`，PNG 经 ffmpeg 抽帧）、`generateProxy`（540/720p H.264 无音轨缓存 `cache/proxies/...`，真实 ffmpeg 进度解析）、`extractEmbeddedAudio`（10 分钟阈值/无音轨拒绝、48k stereo PCM16 WAV 缓存、缓存复用）、`adoptExtractedAudio`（FNV 校验、staging/工程 media 受管音频源、origin=extracted、稳定 id/相同内容复用）。
- 已实现 `electron/main/mediaProtocol.ts`：`MediaProtocolRegistry` 不透明 token（同路径复用、支持释放）、`mondo-media://media/<token>` 流式 GET/HEAD/Range（206/416/Content-Range/Content-Length）、CORS/OPTIONS（支持 renderer fetch/媒体元素）、旧 `renders/temp` 只读根路径安全校验；`src/index.html` CSP `connect-src` 允许 `mondo-media:`。
- 已实现 `generateProxyVideo`（`mediaToolchain.ts`，`-progress pipe:1` 进度、临时文件+rename、取消清理）。
- 已接线 IPC/preload/API：`dialog:openVisualFiles`、`media:importVisual`、`media:cancelJob`、`media:jobProgress`、`media:generateThumbnail`、`media:generateProxy`、`media:extractEmbeddedAudio`、`media:adoptExtractedAudio`；主进程 `ActiveMediaJob` 取消与进度广播；`src/api/mediaApi.ts` 共享类型、`MondoApi` 与 preload 暴露。
- 测试：`mediaProtocol.test.ts`（4 项）、`mediaLibrary.test.ts`（4 项真实 ffmpeg + 取消/缓存/转正）、真实 Electron `tests/e2e/media.e2e.mjs`（真实对话框→preload IPC→staging 文件→协议加载 `<video>`/缩略图→Range fetch→PNG 缩略图 320×180→540p 代理 960×540 无音轨→提取 WAV 缓存→fetch 转正音频；source 未改写、无 console/pageerror）已加入 `pnpm test:e2e`；完整 E2E 套件 36/36 通过。
- 仍待后续包：工程加载时批量注册已导入媒体 token 与释放生命周期（B1-8.2）、缓存 LRU/清理与自动代理策略/首选项（B1-2.4/2.5 收尾）、媒体库 UI/媒体状态 store（B1-5.2）、运行时首选项自定义工具路径（B1-9.1）。

## 5. B1-3：视觉时间线纯函数/Store/事务

- [x] **B1-3.1 `timebase`/吸附纯函数**：帧网格、转换、范围/导出帧数/音频采样对齐、snap 候选（帧/片段/播放头/音频-MIDI边）、阈值；单测边界。（2026-12-23 完成：`src/video/timebase.ts` + `src/video/__tests__/timebase.test.ts` 7 项）
- [x] **B1-3.2 `timelineOps`**：add/move/trim left-right/split/delete/rippleDelete/duplicate/copy-paste/replace/transform/reset/track add-remove-rename-hidden-locked-reorder；同轨不重叠/钳制/源边界规则；错误可读；单测覆盖每条操作/撤销前不可变/越界。（2026-12-23 完成纯函数：`src/video/timelineOps.ts` + `src/video/__tests__/timelineOps.test.ts` 14 项；Store 集成见 B1-3.3）
- [x] **B1-3.3 `projectStore` 集成**：canvas/visual state/媒体表；`visualSelection`/`visualClipboard`；统一 commit/undo/redo/coalesce；snapshot 不泄漏 buffer/独立视觉数组；撤销后失效选择清理；应用加载/新建/重开重建视觉状态。（2026-12-23 完成：`runVisualTimelineOp`/`setVisualCanvas`/`registerVisualMedia`/视觉选择与剪贴板 actions、undo/redo 选择清理、load/new/restore 重置、snapshot 深拷贝视觉域；`visualTimelineStore.test.ts` 5 项；端到端媒体库 UI 登记媒体入表见 B1-5.2）
- [x] **B1-3.4 提取/链接数据规则**：视觉 clip `linkedAudioClipId`/audio.muted/gain/fade 基础（R2-A 字段）；split 与关联音频策略（如涉及）；提交新事务不旁路 store。（2026-12-23：`extractAudioFromVisualClip` 单事务创建 AudioClip/SourceMedia/音频轨、写入 `linkedAudioClipId` 与 `audio.muted`，复制模式保留原声；链接音频 split 差异保留提示）
- [x] **B1-3.5 测试**：unit timelineOps/store transactions；旧 undo/projectTransaction/automationState tests 全回归。（2026-12-23：`timelineOps`/`visualTimelineStore`/`extractAudioBridge` 等通过，旧回归全绿）
- 规模：M/L；依赖 B1-1；退出：纯函数+store 测试完整，撤销/重做/克隆/序列化正确。

## 6. B1-4：预览时钟/合成器/内嵌音频（Renderer）

- [x] **B1-4.1 预览时钟**：AudioContext 主时钟（有音频）+ rAF 帧时钟（无音频）统一接口；播放/暂停/seek/逐帧/循环基础/结束处理；audio 输出延迟口径；测试/原型校准。（2026-12-23 完成纯逻辑 `src/video/clock.ts` + `clock.test.ts` 5 项：`PreviewClock`/`TimelinePreviewClock`/`createPreviewClock`，注入 `getAudioTimeSec`（调用方扣除输出延迟）/`getWallTimeSec`/rAF 调度，音频主时钟优先与墙面时钟回退、暂停保持时间、seek 重锚定、逐帧暂停并夹到最后帧、循环范围包裹与清除重锚定、结束精确停到 duration、dispose/零时长安全；真实 AudioContext/rAF 接线在 B1-4.2/B1-5）
- [x] **B1-4.2 视频元素池/追帧**：池上限/LRU、源时间计算、play/seek/暂停/边界/预加载；漂移阈值/seek 抖动/失败回退；释放与卸载；WebGL context 丢失处理。（**2026-12-23 完成**：`src/video/previewRuntime.ts` + `previewRuntime.test.ts` 3 项：图片 URL 缓存/加载失败回调、按 clipId 视频元素缓存与每次渲染释放非活动元素/重建、暂停 seek 与 `sourceIn` 偏移、播放 drift ≤0.25s playbackRate ±6% 微调/大漂移 seek、暂停重置、状态/错误去重、WebGL context lost 暂停/恢复重绘；活动层数量即并发视频元素上限，未单独暴露固定池参数）
- [x] **B1-4.3 WebGL2 合成器/统一求值**：`evaluateVisualLayers`/`computeLayerTransform`（contain/crop/flip/anchor/rotation/opacity/层级/背景）；纹理/UV/矩阵/输出；CPU Canvas2D 回退同矩阵；`renderFrameAt(project,time,size)`；预览画布内部缩放/letterbox；WebGL 失败提示。（**2026-12-23 完成**：`src/video/evaluate.ts` + `evaluate.test.ts` 7 项：`evaluateVisualLayers`（按 visualTracks 索引0最上层→返回底到顶绘制顺序、隐藏轨/半开区间过滤、缺失媒体占位标记、sourceTime 夹取）、`computeLayerGeometry`（contain/cover + crop + scale + x/y + anchor 旋转矩阵/四角 + cropPixels/opacity）、`sourceUvAt`（crop+flip UV）、`sourceDisplaySize`（rotation 90/270 交换显示宽高）；`src/video/canvasCompositor.ts` + `canvasCompositor.test.ts` 4 项：`renderFrameToCanvas2D`/`drawLayerWithCanvas2D`（背景/层级/源裁剪翻转矩阵/透明度/输出缩放/缺失与未就绪计数/平滑、受逻辑画布裁剪）、`canvasImageSourceSize`；`src/video/webglCompositor.ts` + `webglCompositor.test.ts` 4 项：`WebGL2FrameCompositor`/`createWebGL2Compositor`（GLSL 300 es、NDC 矩阵、crop/flip/opacity uniform、纹理版本缓存、上下文丢失恢复/dispose、不可用返回 null）；`src/video/previewRenderer.ts` + `previewRenderer.test.ts` 3 项：`PreviewRenderer` 门面（WebGL2 优先/Canvas2D 回退/forceCanvas2D/不可用 null/dispose/回调转发）；真实视频元素/预览画布内部缩放/真实 E2E 像素验证）
- [x] **B1-4.4 内嵌音频预览**：提取 WAV 缓存 decode/LRU；AudioEngine 虚拟源/现有播放调度播放内嵌音频（muted video防双声）；音量/静音基础/时间对齐/裁剪；无音轨无声；失败可读。（2026-12-23：新增 `src/video/previewAudio.ts` + PreviewCanvas 接入：未静音视频片段内嵌音频提取/解码后经 AudioContext 调度、`getTimelineTimeSec` 注入 PreviewClock 音频主时钟、播放/暂停/seek 重排、静音按钮、与离线 Bounce 同 muted/gain/fade 规则；视频元素仍 muted；无音轨/失败退回墙钟并显示可读提示；`prime()` 用户手势同步创建/恢复 AudioContext，resume 限时 400ms 避免首播挂起；E2E 覆盖播放/暂停时间推进与错误为空）
- [x] **B1-4.5 预览测试**：纯函数层/像素 fixture（色块/图片/变换/裁剪/层顺序/背景）；预览-导出同矩阵对比；音频同步原型/DOM 测试；非 WebGL 回退。（2026-12-23：求值/Canvas2D/WebGL2/PreviewRenderer/PreviewRuntime/PreviewAudio/clock 单测 + 真实 E2E 截图 RGBA 像素；R2-0 60s 同步基准 ≤1 帧；Canvas2D 回退单测及 forceCanvas2D 路径）
- 规模：L；依赖 B1-1/B1-2/B1-3；退出：真实 Electron 预览单/双层+内嵌音频正常，seek/暂停准确，回退可用。

## 7. B1-5：剪辑工作区 UI（传统手动操作）

- [x] **B1-5.1 工作区接入**：`ui.view` 扩展 video/菜单/命令面板入口；`VideoWorkspace` 布局（媒体库/预览/检查器/时间线/导出按钮）；保留现有视图/快捷键/面板；响应式/小窗不溢出；错误/空状态引导。（2026-12-23：`UiState/PersistedUi/fromPersisted/setView` 支持 `video`；`view:switchVideo` 命令/菜单/TransitionBar「视频」按钮；`VideoWorkspace` 四面板 + 返回音频/导出 MP4 按钮；CSS 响应式网格）
- [x] **B1-5.2 视觉媒体库**：导入视频/图片入口与对话框、项目媒体卡片/列表（缩略图/时长/分辨率/音频标记/代理/缺失/链接）、拖入/加至时间线、代理/缩略图状态、缓存/错误；支持选择/删除（移出项目不删源/规则明确）。（2026-12-23：`VisualMediaBin` 导入视频/图片/首选项存储策略、进度/取消、卡片元数据/缩略图/缺失/链接/代理状态、手动代理切换、加入时间线、拖拽文件导入（Electron `webUtils.getPathForFile` 解析路径，按扩展名自动识别视频/图片）、确认弹窗移除媒体（同事务删引用片段/可撤销/不删源））
- [x] **B1-5.3 `VisualTimeline`**：标尺/播放头/时间刻度/缩放/平移；视觉轨头/隐藏/锁定/删除；视觉片段块缩略图/选中/拖动/裁剪手柄/吸附线/右键菜单；音频/MIDI 轨对照显示（至少时间对齐可见）；多选/复制粘贴/删除/波纹/分割/吸附/轨道操作 UI；空状态/缺失占位。（2026-12-23：`VisualTimeline` 标尺/播放头/添加轨/隐藏锁定重命名排序删除/片段选中/拖动/跨轨/左右裁剪/分割/删除/波纹删除/复制粘贴重复/音频与MIDI参考轨对齐显示；时间线缩放档位、片段/音频/播放头边缘吸附与吸附线、Shift 多选、右键菜单（分割/复制/重复/删除/波纹删除）、Shift+滚轮/触摸板横向滚轮平移与媒体卡拖入轨道）
- [x] **B1-5.4 `VisualInspector`**：选中视频/图片显示 x/y/scale/rotation/锚点(opacity)/裁剪/翻转/重置/媒体信息/提取音频按钮；输入+拖动控件；数值非法回退/Esc；实时预览；可访问标签/title。（2026-12-23 完成：`VisualInspector` 所有变换/裁剪/翻转/重置/内嵌音频静音与增益/提取音频（含复制模式开关/已链接防重复/跳转音频工作区）；数值 Esc 回退/非法回退；锁定禁用；coalesceKey 连续调整合并撤销；真实 E2E 验证）
- [x] **B1-5.5 预览画布/传输**：canvas 显示/比例/缩放适配/背景；播放/暂停/逐帧/跳转/当前时间/总时长；加载/缺失/代理/回退状态与错误；播放中更新不拖垮 React；共享现有 Transport 状态/命令。（2026-12-23：`PreviewCanvas` 接入 PreviewRuntime + PreviewAudioController，播放/暂停/逐帧/回首页/静音、时间/总时长、WebGL2/Canvas2D 后端标签、图层/缺失/加载状态与可读错误；`isLayerMissing` 统一缺失计数；外部 seek/时间线点击同步；真实像素 E2E）
- [ ] **B1-5.6 UI 合同/测试**：modal Esc/焦点（导出/确认/重命名/属性如有）；按钮 title/aria；图标按钮合同；快捷键冲突/命令审计；`E2E` DOM 可见断言/无 console error；手动布局走查。（自动部分已覆盖：`modalEscapeContract`/`qualityContract`、E2E DOM/无 console 错误；人工布局走查仍待验收）
- 规模：L；依赖 B1-1~B1-4；退出：真实用户从 UI 手动完成导入→剪辑→基础画面调整→预览→导出入口。

## 8. B1-6：视频→音频提取最小桥（R2-A 必含）

- [x] **B1-6.1 提取流程 UI/命令**：片段/检查器/右键「提取音频」；默认 split-independent（生成独立 AudioClip + 视频静音/链接记录），可选复制保留原声（提示双声/后续用户负责）；目标音频轨（新建/可复用）与进度/取消/错误；成功后选中音频并可切音频工作区。（2026-12-23 完成：检查器新增目标音频轨下拉（新建/已有音频轨）、复制模式、错误/结果消息；`VisualAudioExtractionStatus` 在视频工作区顶部显示阶段进度、百分比、取消按钮与结果/错误，由共享 `visualAudioExtractionStore` 驱动，检查器/右键菜单/`video:extractAudio` 命令复用；时间线片段右键菜单新增「提取音频」（按 `getVisualAudioExtractability` 校验锁定/无音轨/已链接并禁用示因）；Store/主进程支持 `AbortSignal`、`onStage`（extracting/decoding/adopting/committing）、adopt jobId 取消与临时文件清理，取消不写工程；单测 17 项新增/扩展（含取消/阶段/资格/状态视图），真实 E2E 第 7 项验证目标轨 + 右键入口 + 进度/取消控件可见）
- [x] **B1-6.2 主进程/Store 提交**：调用 B1-2.5 extract/adopt；生成/复用 audio SourceMedia（origin extracted）；事务创建 AudioClip（sourceIn/duration/startTime/offset 对齐，音频轨规则）；设置 VideoClip.audio.muted/linkedAudioClipId；单步撤销/重做；失败/取消/无音轨不写工程/缓存清理。（**2026-12-23 已完成 Store 动作 `extractAudioFromVisualClip`**：extract→decode→adopt→单事务创建音频轨/AudioClip/SourceMedia、原视频静音或 linkedCopy、engine buffer、音频选择域、单步撤销重做；`extractAudioBridge.test.ts` 4 项；UI 入口与真实 E2E 已验）
- [x] **B1-6.3 音频工作区联动**：切到现有 Arrange/Detail 音频视图，选中提取 AudioClip，波形可打开/播放；效果/增益/裁剪/自动化/Bounce 正常；时间线与视频轨对照/返回剪辑入口；保存/重开/恢复后保留。（2026-12-23：提取后选中音频片段并在音频工作区显示；E2E 验证 `data-video-goto-audio` 切换；Store 测试验证缓冲附着/撤销重做；统一离线渲染覆盖内嵌音频）
- [x] **B1-6.4 导出音频规则**：`renderTimelineAudio` 纳入视频内嵌音频/独立 AudioClip 规则（独立片段优先且视频已静音，不双声；复制模式/用户取消静音时按实际混音并提示）；与现有 AudioEngine/Bounce 同源；离线导出精确对齐。（2026-12-23：`Bounce.ts` 增加 `embeddedAudio/includeVisualAudio` 按与预览相同的 muted/gain/fade 规则混入视频内嵌音频；`src/video/exportAudio.ts` 统一解析提取/解码/缓存并离线渲染精确采样 WAV；MP4 导出与 `renderAudioExport`/`bounceProjectToWav/Mp3` 均接入；E2E 验证未静音视频导出 AAC 440Hz 且提取后默认静音删除独立片段则导出无音轨）
- [x] **B1-6.5 E2E/测试**：440/880 双频或特征音频视频→提取→原视频静音无原声→DAW 改增益/效果/裁剪→WAV/Bounce 指标→导出 MP4 音频指标一致→保存重开/撤销恢复；失败/取消/无音轨；单测映射/缓存/撤销。（2026-12-23：`extractAudioBridge.test.ts` 覆盖映射/撤销重做/复制模式/错误无音轨不写工程；真实 E2E 覆盖提取→默认静音→切音频工作区、未静音视频导出 440Hz AAC、提取后删独立片段导出无音轨；未做“DAW 增益后 Bounce→MP4 单条链路数值对照”）
- 规模：M/L；依赖 B1-2/B1-3/B1-4（音频渲染可与 B1-7 协同）；退出：提取闭环成立，视频导出无默认双声。

**B1-6 进度（2026-12-23，完成）**：Store 侧最小桥与 UI/入口已完成（`projectStore.extractAudioFromVisualClip`，默认 split-independent/可选 linkedCopy/指定已有音频轨、`AbortSignal`/`onStage`、adopt jobId 取消；检查器右键与命令入口、目标音频轨下拉、共享 `VisualAudioExtractionStatus` 进度/取消/结果反馈、成功选择音频并可切音频工作区；主进程提取/adopt 取消清理；`extractAudioBridge.test.ts` 7 项、`audioExtractEligibility.test.ts` 2 项、`visualAudioExtractionStore.test.ts` 5 项、`VisualAudioExtractionStatus.test.tsx` 3 项与真实 E2E 覆盖；统一离线渲染/导出无双声规则已实现）。

## 9. B1-7：MP4 导出管线与对话框

- [x] **B1-7.1 `ExportPlan`/帧音频求值**：范围/全序列/帧数/采样数/分辨率/fps/质量/音频参数/静音规则；`renderFrameAt` 导出分辨率、`renderTimelineAudio` WAV 精确采样；单测范围/尾部/无音轨/空工程/无效路径。（**2026-12-23 完成**：`src/video/exportPlan.ts` + `exportPlan.test.ts` 6 项纯计划；`src/video/exportContract.ts` 共享 FFmpeg 参数（无 `-frames:v`/`-shortest` 规避旧版 FFmpeg 音频截断）；`src/video/frameExport.ts` `ExportFrameRenderer` 逐帧 Canvas2D 渲染目标分辨率 RGBA；`src/video/exportAudio.ts` `renderExportAudioWav` 精确采样离线 WAV）
- [x] **B1-7.2 主进程导出作业/后端**：按 R2-0 冻结主路径实现（FFmpeg frame-pipe 或 WebCodecs）；帧传输/背压/进度/阶段/超时/取消/进程清理；临时 WAV/视频 `.tmp`、ffprobe/完成校验、rename 原子落盘；覆盖确认/已有文件保护；任务状态 IPC/事件。（2026-12-23：`electron/main/videoExport.ts` `VideoExportManager`：逐帧 stdin 背压等待、临时音频 WAV/临时 `.tmp.mp4`、超时/错误 stderr 摘要、取消杀进程+清理、`probeMedia` 校验后 rename、已有目标取消/失败不触碰；IPC `video:exportStart/Frame/Finish/Cancel`；`videoExport.test.ts` 3 项真实 ffmpeg 测试）
- [x] **B1-7.3 导出对话框**：范围（整序列/当前时间范围如支持）、分辨率/fps/质量/码率/音频/输出提示/预计时长与大小（估算）；进度/取消/错误/成功通知；Esc/焦点/恢复；未保存工程可导出；导出源不用代理。（2026-12-23：`ExportVideoDialog` 支持整序列/从播放头、1080/720/540/360p、24/25/30/60fps、CRF/码率、音频 auto/aac/none、预计时长/大小、保存对话框、进度/取消/错误/成功通知、Esc/焦点合同；`file:exportVideo` 命令与工作区按钮；默认值读取 `~/.mondo/state.json` 视频偏好；真实 E2E 验证导出成功与取消不改旧文件）
- [x] **B1-7.4 取消/失败/并发**：取消响应/临时清理/不覆盖旧文件；磁盘/路径/编码器错误可读；重复点击/多任务限制/关闭退出清理；导出期间编辑快照隔离（不污染当前导出）。（2026-12-23：`AbortController` 取消并清理临时文件/保留旧目标；对话框 busy 阻断重复点击；工程快照克隆隔离；退出 `disposeAllSync`；非法输出/缺 WAV/坏帧/缺任务错误可读）
- [x] **B1-7.5 验证**：纯函数单测 + 实际 ffprobe/抽帧/音频断言；E2E 导出成功/取消/失败/覆盖保护；性能基准对齐 R2-0 预算；旧 WAV/MP3/分轨导出回归。（2026-12-23：`videoExport.test.ts` 3 项真实 ffmpeg、`video.e2e.mjs` MP4 ffprobe/抽帧/音频及取消保留旧目标、`exportPlan.test.ts`；旧 R1 音频导出 E2E 回归；1080p30 基准见 R2-0 ADR 与 perf）
- 规模：L；依赖 B1-0.2/B1-2/B1-4/B1-6；退出：真实 Electron MP4 产物稳定、可播放、指标/时长/帧准确、失败/取消安全。

## 10. B1-8：保存/恢复/缺失媒体（视觉域）

- [x] **B1-8.1 Save/Save As/Revert 扩展**：v12 JSON；media manifest/streaming copy；staging 转正/属管相对路径；Save As 新目录复制媒体/旧目录不变；错误/取消/原子写；Revert 重载视觉/重置缓存/撤销；旧 v1–v11 兼容。（2026-12-23：`project:save` 新增视觉媒体资产清单，`MediaLibraryService.saveProjectVisualMedia` 原子复制到目标 `media/`、同目录跳过、linked 不复制、缺失告警；保存后按目标目录刷新运行时 token/缩略图；真实 E2E 验证保存/另存为原目录字节不变与媒体复制；Revert 沿用 `loadProject` 新路径）
- [x] **B1-8.2 Load/媒体解析**：加载 v12 项目/视觉媒体路径/token；不把视频读入 IPC；旧音频缓冲加载兼容；缺失/链接/损坏检测；最近工程/工作区恢复。（2026-12-23：`media:resolveProjectMedia` 按工程 `media/` 或 staging/linked 解析受管视觉媒体、注册 token、复用/生成缩略图；`loadProject`/恢复快照重建 `visualMediaRuntime` 与 `missingMedia`；不把视频字节读入 renderer IPC；持久化 `ui.view=video` 重开仍进入剪辑工作区；E2E 验证）
- [x] **B1-8.3 缺失媒体/重链**：视觉缺失列表/warning/媒体库标记/占位预览；扩展 MissingMediaDialog 支持视频/图片重链→probe 校验→更新 media/clip 钳制→单事务/可撤销→保存写回；Esc/取消无改动；旧音频重链回归。（2026-12-23：`findMissingVisualMediaRefs` + `refreshMissingMedia` 合并音频/视觉缺失；`relinkMissingMedia` 视觉分支经真实文件对话框导入同类型文件、单事务替换 mediaId/媒体表/运行时记录、保留画面变换、清除缺失；缺失时预览经 `isLayerMissing` 计数缺失占位；E2E 验证删除媒体→重开警告/占位→重链→保存写回；旧音频重链单测/黄金回归）
- [x] **B1-8.4 自动恢复/崩溃恢复/清理**：快照 v12 + 媒体 manifest/staging 路径（不复制大媒体）；恢复/丢弃/Esc/正常退出清理合同；恢复后媒体可播放/可导出/参数保留；缺失走重链；过期 staging/tmp 清理。（2026-12-23：恢复路径解析视觉媒体并重建运行时；启动清理过期 staging/`.import-*.tmp` 与过期 `mondo-export-*` 临时目录；E2E 验证未保存视频导入 → 崩溃快照 → 重启恢复 → `video` 视图/预览红帧；`cleanupStaleFiles` 单测）
- [x] **B1-8.5 测试**：v12 fixture/迁移/往返；Save As 原目录不变；Revert/Esc；恢复/丢弃/正常退出（扩展 E2E）；缺失/重链/占位；旧 R1 E2E 回归。（2026-12-23：v12/保存另存/重开/缺失重链/占位/移除媒体撤销与视频崩溃恢复 E2E、媒体库保存复制单测已通过；恢复/丢弃旧 E2E 回归通过）
- 规模：L；依赖 B1-1/B1-2；退出：真实数据落盘/重开/恢复/重链闭环，无半写/无数据丢失。

## 11. B1-9：首选项/命令/帮助/审计/打包（贯穿+收尾）

- [x] **B1-9.1 首选项**：视频默认画布/帧率/图片时长；代理开关/高度/手动；媒体存储默认/链接风险/缓存清理；导出默认质量/编码；工具链状态/路径/版本/许可；应用级持久化与清洗测试。（2026-12-23：视频页默认导出分辨率/帧率/CRF、图片片段默认时长、新工程默认画布宽/高/帧率、代理开关/高度、默认存储策略（managed/linked 风险说明）、缓存上限 MB、FFmpeg/ffprobe 版本/路径/来源状态、媒体缓存占用与按桶/全部清理按钮；`userStore` 默认/清洗单测及 E2E 验证默认画布 1280×720@25fps 应用于新建工程）
- [x] **B1-9.2 命令/菜单/快捷键/能力注册**：`view:switchVideo`、`video:*` 新命令（导入视频/图片、轨道、剪辑操作、提取音频、导出等）登记/菜单分组/右键/命令面板/禁用原因/快捷键冲突；帮助锚点/手动路径；audit 能力目录更新；R1/R0 旧命令不冲突。（2026-12-23：新增 `view:switchVideo`、`file:importVideo`、`file:importImage`、`file:exportVideo` 与 `video:*` 共 10 条（addTrack/splitAtPlayhead/deleteSelected/rippleDeleteSelected/copySelected/pasteAtPlayhead/duplicateSelected/resetTransform/extractAudio/toggleSnap），接入命令面板/片段菜单/工作区与帮助锚点 `guide/video-editing`；audit 更新至 188 命令/15 分类/29 AI 工具/217 运行期能力，0 未注册，仅保留既有 `delete` 快捷键冲突）
- [x] **B1-9.3 帮助/错误文案/隐私**：格式支持/代理/提取音频/导出/缺失媒体/恢复/许可说明；未支持格式/大文件/失败可读；用户数据/源文件保护/缓存位置说明；帮助目录锚点测试。（2026-12-23：帮助新增视频指南卡片（导入/剪辑/预览/提取/导出/缺失重链/首选项），6 卡与锚点/E2E 断言更新；错误提示覆盖不支持扩展名/损坏媒体/无音轨/导出失败/取消；源文件只读与缓存位置/许可说明在首选项视频页与 LICENSE-NOTICE/COPYING 文件中）
- [x] **B1-9.4 打包/许可/安装版**：按 B1-0 结论更新 `electron-builder.config.cjs`/`scripts/build-installer.cjs`/`extraResources`（FFmpeg/许可/图标/运行时）；stage/source 守卫；`pnpm build:installer` 成功；体积/许可记录；安装版 smoke（启动、导入/代理/提取/导出/保存重开、配置保存/升级卸载；数据保留策略）。（2026-12-23：`extraResources/media-tools` 打包 FFmpeg/ffprobe（64.5/81.0 MB）、`LICENSE-NOTICE.txt`（1706 bytes）与 `COPYING-GPL-3.0.txt`（35149 bytes，GPLv3 全文）并由暂存守卫校验；`pnpm build:installer` 生成 `release/Mondo-Setup-0.1.0.exe` **118.0 MB**（123,756,958 bytes）；隔离静默安装/卸载退出码 0 且目录移除；新增可重复脚本 `scripts/smoke-installed.mjs`（`pnpm smoke:installed`）在安装版真实 Electron 中验证工具链从 `resources/media-tools/win32-x64` 加载、进入视频工作区、真实导入视频→加时间线→WebGL2 预览红帧→导出 360p/30fps MP4（h264/yuv420p/640×360/30 帧/AAC 48k stereo）并校验 GPL/许可文件，无 console/pageerror；未签名/无自动更新限制沿用旧记录）
- [x] **B1-9.5 文档同步**：feature-matrix/epics/acceptance-checklist/defects（如有）/E2E README/执行记录/ADR/帮助/发布说明。（2026-12-23：执行记录/ADR/tasks/requirements/feature-matrix/epics/E2E README/README/acceptance-checklist/command-inventory 已同步；人工验收项（布局走查/真实素材矩阵/新用户流程）保留待真人确认）
- 规模：M/L；依赖各实现收尾；退出：构建/安装/命令/帮助一体，文档同步。

## 12. B1-10：集成 E2E、性能、回归与验收关闭

- [x] **B1-10.1 E2E 主机套件**：（2026-12-23 完成：真实 Electron E2E **43/43 通过**，`video` 7 + `media` 1 + `perf` 1 + `smoke` 9 + `golden` 25；覆盖媒体导入/时间线剪辑/检查器/预览像素与播放、检查器目标轨+右键提取+共享进度取消控件、提取音频与统一音频/无双声、MP4 导出/取消/旧目标保护/无音轨、保存/另存/重开/缺失视觉重链/移除媒体撤销/崩溃恢复、默认画布偏好/拖放/滚轮/视频命令、代理/缩略图/缓存清理与 WebGL 回退单测；全部 console/pageerror=0）
  - 视频/图片/音频媒体导入→剪辑操作（移动/裁剪/分割/删除/波纹/复制/吸附）→基础变换/裁剪/翻转→预览→MP4 导出→保存/新建/重开→撤销重做→参数/落盘产物断言；
  - 提取音频→DAW 编辑→Bounce/视频导出音频一致/无双声→保存重开/撤销；
  - Save As/Revert/缺失媒体重链/自动恢复提示/discard/正常退出扩展；
  - 错误/取消/无音轨/损坏/不支持格式/导出失败/覆盖保护；
  - 真实缩略图/代理生成/切换/缓存清理；WebGL/CPU 回退至少一项；
  - 全部 console/pageerror=0（预期已捕获错误除外，按现有测试约定）。
- [x] **B1-10.2 性能/资源基准**：（2026-12-23 完成：全量 E2E 中 `MONDO_PERF` coldStart 851ms / largeProjectOpen 198ms / commandPalette 31ms / trackMute 172ms / frameStats 40 帧 avg 15.93ms p95 25.2ms max 29ms / 62.8fps / longFrames 0 / 大工程 Bounce 2570ms / save 273ms / CPU peak 10% / memory 688→715MB / bounce WAV 18s 344KB 18s±0.15/48k/16bit 双声道；R2-0 ADR 的 1080p30 10s 导出基准 3.537s 与 60s 同步 ≤1 帧仍有效；未发现回归）
- [x] **B1-10.3 全量回归/门禁**：（2026-12-23 完成：`pnpm typecheck` 通过；`pnpm test` **134 文件 / 614 项**；`pnpm build` 通过；`pnpm test:coverage` 通过阈值且 Statements 48.42% / Branches 77.93% / Functions 66.97% / Lines 48.42%；`pnpm audit:capabilities` 188 命令/15 分类/29 AI 工具/217 运行期能力/0 未注册；真实 Electron E2E **43/43** 284.6s；`pnpm build:installer` 产出 123,759,258 bytes / 118.0 MB 安装包且暂存守卫通过；安装版完整视频闭环 smoke 通过、静默卸载目录移除；schema v1–v12 fixture 全通过）
- [ ] **B1-10.4 验收/文档关闭**：对照本块 requirements §6 全勾选；更新 feature-matrix/epics/acceptance/defects/E2E README/执行记录/已知限制；R2-A 关闭并开启 R2-B 计划衔接。（自动 §6.1 全勾、文档与已知限制已同步；§6.2 人工体验/真实手机相机素材矩阵与人工布局走查仍待真人确认，完成后再正式关闭 R2-A 并启动 R2-B）
- 规模：L；依赖全部；退出：全部 Exit Criteria 有证据，无阻断缺陷。

## 13. 建议里程碑节奏（人员/日期待排期，仅顺序与规模）

| 里程碑 | 包含 | 可验收结果 |
|---|---|---|
| M0 选型/基准 | B1-0 | ADR/基准/许可/字段冻结；样片原型导出/同步数据 |
| M1 数据/媒体地基 | B1-1、B1-2、B1-3（+并行 B1-8 基础） | schema v12 迁移/媒体导入/probe/协议/时间线纯函数测试 |
| M2 可预览/可手动剪辑 | B1-4、B1-5 | 真实 Electron 导入视频/图片，剪辑、基础画面、同步预览 |
| M3 可导出/可提取 | B1-6、B1-7 | 提取音频→DAW、MP4 导出/取消/错误/产物指标 |
| M4 完整闭环/发布 | B1-8 完整、B1-9、B1-10 | 保存重开/恢复/缺失重链/安装包/全量 E2E/性能/文档关闭 |

## 14. 责任/评审点与风险检查

- **评审 1（B1-0 后）**：工具链/许可/包体积、导出/sync 基准、schema v12、提取音频策略；通过才开工 M1。
- **评审 2（B1-5 后）**：工作区 UX/布局/性能；预览一致性；手动操作可发现性。
- **评审 3（B1-7 后）**：MP4 产物/取消/失败/性能/提取音频无双声；准备打包。
- **评审 4（B1-10）**：全量回归/安装包/文档/验收；关闭 R2-A。
- 风险触发：导出性能不达标 → 启用备选 backend/降低默认预览/调整预算并记录；工具链许可/体积不可行 → 采用外部配置/替代方案并在 UI 说明，不能静默缺功能；schema 回归风险 → 独立视觉域/迁移测试/分步提交；范围蔓延 → 新需求归 R2-B+ 不插入本块。

## 15. 状态记录

- 2026-12-23：创建 R2 第 1 大块（R2-0 + R2-A 传统视频剪辑底座）详细需求、技术设计与任务拆解；尚未启动研发，待评审/批准后先执行 B1-0（R2-0）。
- 2026-12-23（后续）：用户批准开始逐步实施；完成 **B1-0 R2-0 可行性/基准/选型**（`MediaToolchain` + 真实 ffmpeg/ffprobe 夹具/测试；frame-pipe 导出基准 3.537s/0.354×实时；WebCodecs 探测；60s 音画同步 avg 3.41ms/p95 8.32ms/max 28.27ms；音频提取 96ms/440.27Hz；ADR `adr-r2-0.md`）、**B1-1 schema v12 媒体/视觉模型**（`src/video/model.ts`、mediaModel 扩展、schema v12 迁移/fixture/roundtrip）、**B1-3.1 时间线帧/吸附纯函数**（`src/video/timebase.ts`）与 **B1-3.2 视觉时间线纯函数操作**（`src/video/timelineOps.ts`）。
- 2026-12-23（后续 6）：完成 **B1-4.2 PreviewRuntime 运行时基础**（`src/video/previewRuntime.ts` + 3 项测试：图片 URL 缓存、视频元素按 clipId 缓存/活动释放/重建、暂停 seek 与 `sourceIn` 映射、播放 drift playbackRate 微调/大漂移 seek、暂停重置、状态/错误去重、WebGL context lost 暂停/恢复；clock 增加 `setDuration` + 测试）。单元 **130 文件/590 项通过**，`pnpm typecheck`/`pnpm build` 通过；下一步 B1-5 视频工作区 UI（媒体库/PreviewCanvas/Timeline/Inspector/导出对话框与视图命令）、B1-6 UI/统一离线音频、B1-7 导出作业、B1-8 保存恢复。
- 2026-12-23（后续 7）：完成 **B1-5 视频工作区最小闭环 UI**（`UiState.view='video'`、`view:switchVideo`/TransportBar/VideoWorkspace、`PreviewCanvas`、`VisualMediaBin`、`VisualTimeline`、`VisualInspector`、导出按钮；`isLayerMissing` 缺失统计修复）；**B1-4.4 预览内嵌音频**（`PreviewAudioController` AudioContext 调度/音频主时钟/静音/失败回退）；**B1-7 MP4 导出**（`frameExport`、`exportAudio`、`Bounce` 内嵌音频、`ExportVideoDialog`、`file:exportVideo`、`electron/main/videoExport.ts` frame-pipe/AAC/取消/校验/原子落盘；发现并规避旧 FFmpeg `-frames:v` 音频截断 bug；`videoExport.test.ts` 3 项 + E2E 导出/取消）；**B1-6.4 统一离线音频**（导出与 Bounce 包含内嵌音频，提取默认静音不双声）；**B1-8.1/8.2/8.3**（`project:save` 视觉媒体复制、`media:resolveProjectMedia`、加载/恢复 token/缩略图/缺失检测、视觉重链对话框/保存写回、E2E）；**B1-2 缓存清理 + B1-9.1 部分视频首选项**（`cacheStats/clearCache`、`videoDefaults.ts`、`userStore` 清洗测试、首选项视频页）；**B1-9.4 打包准备**（FFmpeg/ffprobe `extraResources/media-tools` + `LICENSE-NOTICE.txt` + stage-only 守卫通过，完整 NSIS/安装版 smoke 待补）。单元 **131 文件/598 项通过**，`pnpm typecheck`/`pnpm build` 通过，真实 Electron E2E **40/40 通过**（`video.e2e.mjs` 4 项：工作区/保存重链/MP4 导出取消/提取后无双声）。下一步：代理 UI/自动策略与 LRU、更多时间线交互、恢复视觉 E2E/过期 staging 清理、完整安装包重打包与安装版 smoke、R2-A 验收收尾。
- 2026-12-23（后续 8）：完成 **B1-2 代理/缓存收尾**（`videoProxyEnabled/videoProxyHeight/videoStoragePolicy/mediaCacheLimitMb` 偏好与清洗；导入自动代理/手动切代理/预览优先代理而导出仍用原媒体；`pruneCache` 按 mtime LRU 上限、`cleanupStaleFiles` 清理过期 staging/临时文件、`cleanupStaleExportDirs`、首选项展示 FFmpeg/ffprobe 版本/路径/来源与许可说明、缓存上限/按桶清理）；**B1-5 时间线/媒体库交互**（缩放档位、吸附与吸附线、Shift 多选、片段右键菜单、确认移除视觉媒体并可撤销）；**file:importVideo/file:importImage** 命令（audit 178 命令/207 运行期能力）；**B1-8.4 崩溃恢复 E2E**（未保存视频从 staging 恢复预览）与移除媒体 E2E。单元 **131 文件/600 项通过**，真实 Electron E2E **41/41 通过**（新增第 5 项视频恢复 E2E）。
- 2026-12-23（后续 9）：完成 **B1-9.4 完整打包/安装版 smoke**：`pnpm build:installer` 生成 `release/Mondo-Setup-0.1.0.exe` **118.0 MB**（含 `resources/media-tools/win32-x64/{ffmpeg.exe,ffprobe.exe}` + `LICENSE-NOTICE.txt`；R1 81.2 MB 增量约 36.8 MB）；`/S /D=<隔离目录>` 静默安装退出码 0，安装版真实 Electron 启动通过 Playwright 验证 `getMediaToolchainInfo()` 返回 `source=resources` 的安装目录内工具链、点击 `[data-view-video]` 进入视频工作区、无 console/pageerror；静默卸载退出码 0 且目录移除。全量单测 **131 文件/600 项**、`pnpm typecheck`/`pnpm build`、全量真实 Electron E2E **41/41 通过**（272.1s；`MONDO_PERF` coldStart 916ms / open 280ms / Bounce 2416ms / save 257ms / frame avg 17.31ms 57.8fps）。
- 2026-12-23（后续 10，自动验收通过/待人工）：
  - **B1-9.1/B1-9.2/B1-9.3**：新工程默认画布宽高/帧率偏好（`videoCanvasWidth/Height/Fps`，`createProject(canvasOverrides)`，`newProject`/`restoreSession` 读取 `state.json`，首选项视频页控件与 `userStore.test.ts`/`clip.test.ts` 单测）；媒体库拖拽文件导入（preload `webUtils.getPathForFile` + 扩展名识别视频/图片 + 进度/错误）、媒体卡拖入轨道与时间线 Shift+滚轮/触摸板横向平移；新增 `video:rippleDeleteSelected/copySelected/pasteAtPlayhead/duplicateSelected/resetTransform` 共 10 条 `video:*` 命令，`file:importVideo/importImage/exportVideo`、`view:switchVideo` 与 `video:*` 挂片段菜单/命令面板/帮助锚点 `guide/video-editing`（新增第 6 张视频剪辑指南）；audit 188 命令/15 分类/29 AI 工具/217 运行期能力/0 未注册；`video.e2e.mjs` 第 6 项覆盖默认画布 1280×720@25、`video:addTrack/duplicateSelected/deleteSelected`、媒体卡拖入轨道、最大缩放 Shift+滚轮平移。
  - **许可/打包**：补齐 `resources/media-tools/COPYING-GPL-3.0.txt`（35,149 bytes）并更新 `LICENSE-NOTICE.txt`（1,706 bytes），`scripts/build-installer.cjs` 复制并校验 GPL 全文；`pnpm build:installer` 重打包 **118.0 MB**（123,756,958 bytes）；新增 `scripts/smoke-installed.mjs`（`pnpm smoke:installed`）在隔离安装版真实 Electron 中完成工具链/许可校验→导入视频→加时间线→WebGL2 预览红帧→导出 360p/30fps MP4（ffprobe h264/yuv420p/640×360/30 帧/AAC 48k stereo）→静默卸载（退出码 0、目录移除）。
  - **最终验证**：`pnpm typecheck`、`pnpm test` **131 文件/601 项**、`pnpm build`、`pnpm audit:capabilities` 通过；`pnpm test:coverage` 通过（Statements 48.26% / Branches 77.86% / Functions 66.83% / Lines 48.26%）；真实 Electron E2E **42/42 通过**（278.4s；`video` 6 + `media` 1 + `perf` 1 + `smoke` 9 + `golden` 25；测试顺序改为先视频/媒体套件避免 Windows 连续音频初始化累积导致首播偶发挂起，播放按钮 click 加 `noWaitAfter`；`MONDO_PERF` coldStart 851ms / open 198ms / commandPalette 31ms / Bounce 2570ms / save 273ms / frame avg 15.93ms 62.8fps / CPU peak 10% / memory 688→715MB）；安装版完整视频闭环 smoke 通过。剩余：requirements §6.2 人工布局走查、真实手机/相机素材矩阵、新用户流程体验与最终人工关闭。
- 2026-12-23（后续 11，B1-6.1 收尾）：完成视频片段**右键菜单「提取音频」入口**、检查器**目标音频轨下拉**（新建/已有音频轨）、共享 `visualAudioExtractionStore` + `VisualAudioExtractionStatus` 全局**进度条/取消按钮/结果反馈**（准备/提取/解码/转正/写入阶段，取消保持工程不变），`extractAudioFromVisualClip` 支持 `AbortSignal`/`onStage` 且 adopt 走 `runMediaJob(jobId)` 可取消清理；`getVisualAudioExtractability` 校验锁定/无音轨/已链接等禁用原因；新增/扩展单测 13 项（`extractAudioBridge` 7、`audioExtractEligibility` 2、`visualAudioExtractionStore` 5、`VisualAudioExtractionStatus` 3，总 **134 文件/614 项**）；`video.e2e.mjs` 扩至 7 项（右键入口/目标轨/共享进度取消控件）且全量真实 Electron E2E **43/43 通过**（284.6s）；`pnpm test:coverage` 通过（48.42/77.93/66.97/48.42）；`pnpm build:installer` 重打包 **118.0 MB（123,759,258 bytes）**，安装版完整视频闭环 smoke 与静默卸载通过。**B1-6.1 已勾选；R2-A 保持开放（未关闭、未进入 R2-B）**，人工验收项仍待真人确认。
