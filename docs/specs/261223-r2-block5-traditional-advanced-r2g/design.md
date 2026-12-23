# R2 第 5 块技术设计

## 1. 复合片段 / 预合成

- 模型：`VisualClipKind += 'compound'`；`VisualClip.precompId?`；`PrecompDefinition{ id,name,canvas,tracks,clips }`；`Project.precomps?: PrecompDefinition[]`（持久化 `PersistedPrecomp` 内嵌 `visualTracks`，v14 可选字段）。
- 纯函数 `src/video/precomps.ts`：
  - `createCompoundFromClips(state, clipIds, name)`：拒绝锁定/非视频轨；时间范围 `minStart..maxEnd`；内部片段相对平移并生成新 id；移除原片段，在原轨/原起点创建 `kind='compound'`；校验 precomp 名称/id；
  - `pruneOrphanPrecomps`；
  - `collectVisualAudioClips(project)`：递归展开视频内嵌音频片段，按复合片段时间窗口裁切并调整 `sourceIn`（导出 `Bounce` / `resolveEmbeddedAudioForProject` / `hasAudibleAudioInRange` 共用）。
- 求值与渲染：
  - `evaluateVisualLayersAt(project,time,prefix,depth,activePrecomps)`：复合层 `sourceSize=precomp.canvas`，`precompTimeSec=sourceIn+localTime`，使用 `findRenderablePrecomp` 防缺失/循环/嵌套 ≤4；`renderKey` 层级前缀（如 `outer/inner`）供预览/导出媒体缓存索引；`evaluateAllVisualLayers` 递归展开所有嵌套层（用于媒体准备）。
  - `canvasCompositor.ts`：复合层创建离屏 canvas（透明背景）递归 `renderFrameToCanvas2D`，再作为图层源应用整体变换/裁剪/蒙版/混合/转场/调色；`background:'transparent'`、`renderKeyPrefix`、`activePrecomps`、`depth` 选项保证安全。
  - `frameExport.ts`/`previewRuntime.ts`：媒体准备使用 `evaluateAllVisualLayers` 与 `renderKey`；复合层无媒体时跳过 prepare；缺失/循环在导出报可读错误，预览安全跳过。
  - `projectNeedsCanvas2D` 对 compound 强制 Canvas2D。
- 项目与持久化：`schema.ts` `toPersisted/fromPersisted/migrateV13ToV14` 往返 `precomps`；`snapshotProject` 深拷贝 `precomps` 保证撤销隔离。
- 内部编辑：`projectStore.createCompoundFromSelection/runPrecompTimelineOp/renamePrecomp`；`PrecompEditorModal` 展示内部轨道/片段，支持重命名预合成、内部文本内容、缩放/不透明度、删除、添加内部文本；所有修改走 `runPrecompTimelineOp` 单事务可撤销。
- 时间线操作：`splitVisualClip`/`trimStartResult` 对 compound 维护 `sourceIn` 映射；复制/粘贴/重复复制 `precompId` 引用（共享预合成）。

## 2. 多蒙版 / 钢笔路径 / 效果预设 / 工作区 / 多机位

- `VisualMask.combine?: 'add'|'subtract'|'intersect'`、`VisualMask.pathKeyframes?: {timeSec,points}[]`、`VisualClip.extraMasks?`（≤8）。
- `resolveMaskPathAtTime(mask, localTime)` 在 `animation.ts` 中对路径点按时间线性插值；`evaluate` 将解析后的主蒙版与 `extraMasks` 传给图层；`canvasCompositor` `effectiveMaskAlpha` 依 `add`（概率并集）/`subtract`/`intersect` 组合 alpha。
- `visualPresetPackage.ts`：`mondo.video-effect-presets` v1 序列化/解析/规范化（filters/colorGrading/transition/mask/extraMasks），`applyVisualEffectPreset` 单事务。
- `scope.ts`：`computeScopeFromRgba` 亮度直方图/列波形/平均亮度、折线生成；`ColorGradingWorkspace` 采样 `[data-video-preview-canvas]`（缩略 96×54 每 700ms/手动刷新）并集成预设导出导入。
- `multicam.ts`：`normalizeMulticamSwitches/upsertMulticamSwitch/buildMulticamSegments`（源时间按速度/入点映射/窗口裁切）；Store `applyMulticamSwitch` 新视频轨生成片段（单事务可撤销）；`MulticamWorkspace` 模态。

## 3. 多序列 / 批量导出 / 本地模板包 / 本地搜索

- 多序列：`VisualSequence{ id,name,canvas,tracks,clips }`；`Project.visualSequences?` 存后台序列，活动序列继续使用 `canvas/visualTracks/visualClips`，`activeSequenceId/activeSequenceName?`；`sequences.ts` 纯函数 create/switch/rename/duplicate/delete/list（上限 9，活动不可删）；持久化 `PersistedVisualSequence`；历史快照深拷贝；`SequenceManagerDialog` UI；Store actions 单事务并重置选择/播放头。
- 批量导出：`exportSnapshot.ts` `cloneProjectForExport` 供单/批导出共享；`exportRunner.ts` `runVideoExportJob` 封装音频渲染→FFmpeg 启动→逐帧渲染上传→finish/cancel；`BatchExportDialog` 多选 `BUILTIN_EXPORT_PRESETS`、音频模式、烧录开关、选择目录、顺序执行、进度/取消/结果列表；文件名 `batchPlanFileNameHints`。
- 本地模板包：`localTemplatePack.ts`（`mondo.local-template-pack` v1 序列化/解析、localStorage 库 `mondo.localTemplateLibrary.v1`、增删/去重/合并/损坏容错）；`TemplateLibraryDialog` 捕获当前字幕样式/片段效果、应用、导出/导入包、删除；应用分别调用 `applyTextTemplateToClip` / `applyVisualEffectPreset` 单事务。
- 本地搜索：`transcriptSearch.ts` `searchSubtitlesAndTranscripts`（字幕正文/译文/转写文档，scopes、caseSensitive、maxHits→truncated、命中 snippet/时间映射）；`SubtitleSearchDialog` 搜索、结果高亮 `<mark>`、定位（选中 clip + seek）。

## 4. R2-G 长素材与发布加固

- `projectDiagnostics.ts`：`isLongVideoMedia`（默认 ≥120s）、`evaluateProxyAutoPolicy`（高度优先或长素材→expected/reason/targetHeight）、`buildProjectDiagnostics`（活动序列/片段/媒体统计、Canvas2D 原因去重、代理覆盖/长素材未代理/高分辨率未代理、缺失运行时路径、缓存统计、警告与建议）、`visualClipsUsingHeavyEffects`。
- `workspaceActions.ts` 自动代理按 `evaluateProxyAutoPolicy` 执行；`VisualMediaBin` 长素材未代理提示；`ProjectDiagnosticsDialog` 模态展示并读取 `getMediaCacheStats`。
- `scripts/verify-release.mjs` + `pnpm verify:release [--full] [--installer]`：按序 typecheck → test → audit:capabilities → build（可选 test:e2e / build:installer）。

## 5. 验证

- 新增单测：`precomp.test.ts`（5）、`sequences.test.ts`（2）、`localTemplatePack.test.ts`（2）、`transcriptSearch.test.ts`（2）、`projectDiagnostics.test.ts`（2）；扩展现有 `r2dEditing.test.ts`（6）。
- 新增 E2E：`R2-D 复合片段/预合成`、`R2-D 批量导出`、`R2-D 多序列/本地搜索/本地模板包`（含工程诊断）；扩展 `R2-D1` 工作区示波器/预设往返。
- 基线最终数据见 `docs/discuss/...执行记录.md §9`。

## 6. R2-G1/G2/G3 追加实现（2026-12-23）

- **G1 长素材/4K**：`evaluateProxyAutoPolicy` 对长素材低分辨率源返回 `targetHeight = min(proxyHeight, sourceHeight)`（不放大）；`MediaProxyOptions.height?: number` 与 `MediaLibraryService.generateProxy` 按偶数 120..2160 归一化缓存键；`workspaceActions` 自动代理使用策略目标高度；E2E 覆盖 125s/720p 与 3840×2160→720p 自动代理、长音频提取（~24MB WAV）与按桶清理、代理取消后无目标/临时残留。
- **G2 性能**：`canvasCompositor.ts` 增加 `processLayerCpu` 复用单张离屏 scratch canvas（按尺寸重建/清空，避免每层每帧分配）与 `getPrecompCanvas` LRU 复合片段离屏画布池（最多 6 张，按 precomp id+尺寸复用）；`tests/e2e/helpers/visual-project.mjs` 生成 schema v14 多轨视觉性能夹具（5 轨/6 片段：蒙版/滤镜/字幕/调整层/复合片段）；`perf.e2e.mjs` 第二用例播放 60 帧 rAF 采样输出 `MONDO_VISUAL_PERF` 并断言预算。
- **G3 发布**：`scripts/verify-release.mjs` 增加 `docs/RELEASE-NOTES.md` 与 GPL/许可文件预检；新增 `docs/RELEASE-NOTES.md`；`scripts/smoke-installed.mjs` 在安装版真实 Electron 中追加工程诊断模态、多序列空白创建/切回主序列、批量导出（small360 默认）验证。

## 7. 后续收口设计（2026-12-23）

- **多序列音频域**：`VisualSequence` 增加 `audioTracks: AudioTrack[]` 与 `audioClips: AnyClip[]`；`sequences.ts` 的 `activeSnapshot/cloneSequence/switch/create/duplicate` 均克隆音频域并在快照中剥离 AudioBuffer（`cloneAudioClipsForSequence`/`cloneAudioTracksForSequence`）；Store 切换/新建序列调用 `engine.resetTracks()`、`rehydrateProject` 重新附着当前活动序列 AudioBuffer、清空音频/视觉选择与播放状态并 `refreshMissingMedia`；undo/redo 当 tracks/clips 引用变化时重置引擎轨道。持久化 `PersistedVisualSequence` 增加可选 `audioTracks`/`midiClips`：`toPersisted` 对每个序列用子项目递归提取 tracks/midiClips，`persistedVisualSequencesToRuntime` 对每个序列用合成 PersistedProject 递归 `fromPersisted` 重建视觉与音频域；媒体引用收集覆盖预合成/非活动序列视觉与音频片段，避免保存时误清理仅被后台序列引用的媒体。
- **R2-G 收尾**：`videoDefaults.ts` 新增 `videoLongSourceThresholdSec` 规范/范围与首选项输入；`workspaceActions`/`ProjectDiagnosticsDialog` 使用该阈值；`PreviewCanvas` 状态栏增加代理/原片计数；`tests/e2e/stress.e2e.mjs` + `pnpm test:stress`（不在默认 E2E 队列）；`scripts/check-installer-lifecycle.mjs` + `deleteAppDataOnUninstall=false`；`docs/RELEASE-CHECKLIST.md`。
- **传统 polish**：`localFonts.ts` 纯注册表/推理/安全存储 + FontFace 加载/移除/恢复，`FontLibraryDialog` + `dialog:openFontFile` IPC/preload/API + App 启动恢复 + TextClipInspector 入口；`scope.ts` 增加 `rgbParade`（列平均 RGB）与 `vectorscope`（Cb/Cr 量化格点），ColorGradingWorkspace 绘制两条新 SVG；`transcriptSearch.ts` 增加 `fromSec/toSec` 区间过滤与 SubtitleSearchDialog 时间输入。
