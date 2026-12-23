# R2-D 技术设计（完整调色/LUT/调整层与专业传统编辑）

## 1. 完整调色模型
- `src/video/colorGrading.ts`：
  - `ColorGrading { curves: { master, red, green, blue: CurvePoint[] }, wheels: { shadows, midtones, highlights: {x,y,luminance} }, hsl: {hue,saturation,lightness}, lutId?, lutStrength }`；`normalizeColorGrading` 钳制/排序/默认；`isDefaultColorGrading`。
  - `evaluateCurve` 线性插值；`applyColorGradingToRgb` 顺序：HSL → 分通道曲线 → master 曲线 → 三向色轮（按亮度加权）→ 3D LUT 强度混合。
  - `ColorLut3D { id,name,size,data }`；`parseCubeLut` 解析 .cube（TITLE/LUT_3D_SIZE 2..33、DOMAIN 忽略、数据行校验、错误可读）；`normalizeColorLuts`。
  - `applyColorGradingToImageData` 一次归一化 + 预排序曲线/预查 LUT 优化（避免逐像素 JSON/排序）；`applyColorGradingToCanvas` 仅在有 getImageData/putImageData 时执行，失败不阻断。
- 持久化：`Project.colorLuts?: ColorLut3D[]`、`PersistedProject.colorLuts?`；`VisualClip.colorGrading?`；v14 迁移/往返规范化；`.cube` 文件通过主进程 `dialog:openLut`（≤5MB）读取，解析成功后 `registerColorLut` 单事务写工程。

## 2. 调整层与合成策略
- `VisualClipKind` 增加 `adjustment`；`addAdjustmentClip` 默认新建最上层视频轨并创建调整层片段（5s 默认、可裁剪/锁定/撤销），也可指定已存在视频轨。
- `evaluateVisualLayers`：adjustment 层无媒体依赖、`missingMedia=false`、`sourceSize=画布尺寸`；传播 `colorGrading`。
- `canvasCompositor`：普通图层绘制后应用其 colorGrading（全画布像素）；adjustment 层对当前画布（即下方已绘制内容）应用其 colorGrading；预览/导出共用 `renderFrameToCanvas2D`。
- `projectNeedsCanvas2D`：存在 text/adjustment 或任意片段 colorGrading（含蒙版/高级滤镜等既有条件）自动切 Canvas2D；`PreviewRuntime.isLayerMissing` 与 `frameExport.prepareLayers` 将 adjustment 按无媒体层处理，避免误报缺失媒体。
- 蒙版关键帧：`ANIMATABLE_PROPERTIES` 增加 `mask.x/y/width/height/rotation/feather/expansion`；`animation.ts` 解析 mask 目标并归一化，`evaluate` 使用解析后的 mask；UI 复用已有键帧曲线编辑器。

## 3. 高级时间/转场与剪辑
- `slipVisualClip(state, clipId, sourceInSec, media)`：只改视频片段 `sourceIn` 不移动时间线；按平均速度消耗源时长并钳制 [0, duration-consumed]；单事务可撤销；Inspector 增加“源入点（秒）”输入。
- `TRANSITION_PRESETS`（fade-in/fade-out/wipe-left/slide-up/zoom-in/spin-in）可序列化预设；Inspector 新增转场预设下拉，底层继续复用 `setVisualClipTransition`。
- 曲线变速/速度关键帧/倒放/定格组合继续复用 R2-B 实现作为时间重映射能力。
- 暂缓：复合片段/预合成、多机位自动/切换、运动跟踪/平面跟踪/稳定（评估门槛未满足，不提供假入口）。

## 4. 字幕/音频包装增强
- 文本动画：`TextAnimationPreset='none'|'fade-in'|'slide-up'|'pop-in'|'typewriter'` + `durationSec`；`resolveTextAnimationFrame` 纯函数驱动 Canvas2D 全局透明度/缩放/纵向偏移/可见字符截断；预览与导出同源。
- 关键词高亮：`TextClipData.keywords/keywordColor`；Canvas2D 行绘制按关键词分段着色，不影响 SRT/VTT 文本。
- 手动双语：`translation/showTranslation`；Canvas2D 绘制副行（0.72 字号）；SRT/VTT 导出在开启时加入第二行；文本检查器可编辑。
- 样式模板包：`serializeTextStyleTemplatePackage/parseTextStyleTemplatePackage`（kind `mondo.subtitle-style-templates` v1，最多 64 模板，含 style/animation/keywords/keywordColor）；文本检查器导出/导入（`saveJsonDialog`/`openJsonDialog`），`applyTextTemplateToClip` 单事务可撤销。
- 转写校对/CutPlan：`src/video/transcriptEdit.ts`：
  - `detectProofreadCandidates` 本地规则：纯填充词片段、长停顿（阈值可调，保留约 0.12s 呼吸间隙）、相邻重复/重说、连续重复字符提示。
  - `buildCutPlan` 合并重叠/相邻区间；`applyCutPlanToVisualClips`/`applyCutPlanToAudioClips` 波纹删减并调整视频 `sourceIn`、音频 offset/大小、MIDI 音符；Store `acceptCutPlan` 单事务提交可撤销。
  - `TranscriptWorkspace` 模态：字幕列表文本/起止时间编辑/删除、规则分析、候选勾选、CutPlan 预览摘要、接受波纹删减；Esc/useModalFocus。
- 烧录/sidecar：`RenderCanvas2DOptions.burnText`、`ExportFrameRenderer` 选项；`ExportVideoDialog` 勾选“烧录文本/字幕到画面”，取消时可选择 SRT/VTT/none，导出完成后写 sidecar（写失败报错）。
- 字体缺失提示：`fontAvailability.ts` 通过 canvas measureText 与 generic fallback 宽度差启发式检测，TextClipInspector 显示警告不阻断渲染。

## 5. 验证
- 单测：`colorGrading.test.ts` 3 项、`r2dEditing.test.ts` 4 项、`transcriptEdit.test.ts` 3 项、`r2cSubtitles.test.ts` 扩至 8 项、`speechService.test.ts` 含动态音色/异步轮询取消重试合同、schema 迁移矩阵。
- 真实 Electron E2E：`R2-D1`（调整层/HSL/LUT/保存/MP4 导出像素）、`R2-D2/D3`（转场预设 + 源入点滑移/撤销）、`R2-C1/C5`（动画/双语/字体警告/关键词高亮/模板包/无烧录 sidecar/本地规则 CutPlan 波纹联动）/ `R2-C2/C3/C4`（语音全链路与音色刷新）。
- 验证与最终基线：`colorGrading.test.ts`、`r2dEditing.test.ts`、`transcriptEdit.test.ts`、`r2cSubtitles.test.ts`、`speechService.test.ts` 与真实 Electron E2E（R2-D1、R2-D2/D3、R2-C1/C5、R2-C2/C3/C4）；全量 143 文件/659 单测、50/50 E2E、coverage 49.14/75.24/69.61/49.14、audit 198/15/29/227/0、安装包 118.1 MB/123,831,097 bytes 与安装版 smoke 通过；复合片段/预合成、多机位、运动跟踪/稳定、自动翻译 provider 与真实云 opt-in 为开放项。

## 6. 后续补全设计（2026-12-23）

- **复合片段/预合成**：`VisualClipKind += 'compound'` + `VisualClip.precompId` + `Project.precomps: PrecompDefinition[]`（id/name/canvas/tracks/clips，schema v14 可选持久化）。`precomps.ts` 提供 `createCompoundFromClips`（锁定拒绝/时间范围平移/新 id/原轨原起点放置 compound）、`collectVisualAudioClips`（递归展开视频内嵌音频并窗口裁切）。`evaluateVisualLayersAt` 以 `renderKey` 前缀（如 `outer/inner`）支持嵌套媒体索引；`findRenderablePrecomp` 做缺失/循环/深度 ≤4 防护；`canvasCompositor` 用透明背景离屏 canvas 递归渲染后按复合图层应用整体变换/裁剪/蒙版/混合/转场/调色；`frameExport`/`previewRuntime` 使用 `evaluateAllVisualLayers` 与 `renderKey`；`projectNeedsCanvas2D` 对 compound 强制 Canvas2D。`PrecompEditorModal` + Store `createCompoundFromSelection/runPrecompTimelineOp/renamePrecomp` 提供可撤销内部编辑；`split/trimStart` 维护 compound `sourceIn`。
- **多蒙版/路径关键帧/效果预设**：`VisualMask.combine`、`VisualMask.pathKeyframes`、`VisualClip.extraMasks`（≤8）；`resolveMaskPathAtTime` 线性插值；`effectiveMaskAlpha` 组合 add（概率并集）/subtract/intersect。`visualPresetPackage.ts`（`mondo.video-effect-presets` v1）+ `applyVisualEffectPreset`；`scope.ts` 计算亮度直方图/列波形，`ColorGradingWorkspace` 集成面板/示波器/预设导出导入。
- **多机位基础手动**：`multicam.ts` 切点归一化/upsert/片段生成（源入点与速度映射、窗口裁切）→ Store `applyMulticamSwitch` 新视频轨单事务；`MulticamWorkspace` 选择机位源/切点/预览/应用。
- **运动跟踪/稳定**：按评估结论暂缓，不计入本设计实现范围，不提供入口。
