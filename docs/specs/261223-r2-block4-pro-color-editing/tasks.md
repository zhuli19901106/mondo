# R2-D 任务清单

## D1 完整调色 / LUT / 调整层
- [x] `colorGrading.ts`：RGB/亮度曲线、三向色轮、HSL、3D LUT 解析/插值/强度、图像像素处理优化
- [x] schema v14 可选字段 `colorLuts` / `colorGrading` 与持久化/往返
- [x] 调整层 `adjustment` clip + 最上层轨道创建 + 评估/预览/导出/缺失媒体处理
- [x] `dialog:openLut` IPC + `.cube` 导入到工程 LUT 库（registerColorLut 可撤销）
- [x] `ColorGradingPanel` UI（曲线 SVG/滑块、三向色轮、HSL、LUT 导入/选择/强度/重置）
- [x] 单测 `colorGrading.test.ts` + E2E `R2-D1`（HSL 去饱和/重置/反转 LUT/预览与导出像素/保存）
- [x] 调色工作区/示波器（2026-12-23 完成）：`scope.ts`（亮度直方图/列波形/平均亮度纯函数）+ `ColorGradingWorkspace` 模态（片段选择、`ColorGradingPanel`、预览画布 96×54 采样示波器、手动刷新、视频效果预设包导出/导入应用）；单测 + E2E R2-D1。

## D2 高级蒙版/合成/转场/效果
- [x] 现有矩形/椭圆/线/钢笔蒙版、羽化/旋转/扩张/反转、色度键/溢色、混合模式保留
- [x] 蒙版几何/羽化/扩张关键帧动画（`mask.x/y/width/height/rotation/feather/expansion`）
- [x] 转场预设（fade-in/out、wipe-left、slide-up、zoom-in、spin-in）与 Inspector 下拉 + 单测/E2E
- [x] 转场/滤镜/关键帧/色度键/蒙版自动 Canvas2D 同源策略继续覆盖
- [x] 复合片段/预合成（2026-12-23 完成）：`VisualClipKind += compound`、`PrecompDefinition`/`Project.precomps`、`precomps.ts`（打包/递归求值/音频展开/缺失与循环引用安全）、`canvasCompositor` 离屏递归渲染、`frameExport`/`previewRuntime` 媒体索引 `renderKey`、schema v14 嵌套持久化与撤销快照、`PrecompEditorModal` 内部编辑（名称/内部文本/缩放/不透明度/删除/添加内部文本）、Store `createCompoundFromSelection/runPrecompTimelineOp/renamePrecomp` 单事务撤销；单测 `precomp.test.ts` 5 项 + E2E 打包/内部编辑/预览变暗/保存/导出像素一致。音频轨为工程级共享，复合片段内部仅展开视频内嵌音频。
- [x] 钢笔路径关键帧 / 多蒙版组合 / 效果参数预设 JSON 导入导出（2026-12-23 完成）：`extraMasks[]` + `combine add/subtract/intersect`、`pathKeyframes` 局部时间线性插值、Inspector 路径点/记录关键帧/组合蒙版 UI；`visualPresetPackage.ts`（`mondo.video-effect-presets` v1）+ `applyVisualEffectPreset` + 调色工作区导出/导入；单测与 E2E R2-D 高级传统/R2-D1。
- [ ] 真正多段叠加/复合转场库扩展

## D3 高级时间/剪辑
- [x] 速度曲线/速度关键帧/倒放/定格组合（R2-B 已完成，本块回归）
- [x] 源入点滑移 `slipVisualClip` + Inspector “源入点” + 单测/E2E/撤销
- [x] 时间重映射评估：通过 `speedCurve` 局部时间→源时间积分映射实现，不另造假入口
- [x] 多机位基础手动切换（2026-12-23 完成）：`multicam.ts` 切点归一化/片段生成 + `MulticamWorkspace` + Store `applyMulticamSwitch` 新视频轨单事务撤销；E2E 验证切点生成与 undo。自动声音对齐 / 4·9 机位扩展仍暂缓（未提供假入口）。
- [x] 运动跟踪/平面跟踪/画面稳定评估结论（2026-12-23）：评估门槛未满足，暂缓 R2-G/后续，不提供假入口。理由：缺少可靠离线跟踪/稳定实现与真实手持/运动素材回归集；逐帧特征/光流在 Canvas2D 同源路径下的 1080p30 性能预算与跟踪点→文本/贴纸/替换素材的 schema 绑定未冻结。保留手动关键帧/蒙版关键帧/转场/变换作为现有替代路径。

## D4 字幕/音频包装完善
- [x] 文本入场动画预设（淡入/上滑/弹性/打字机）Canvas2D 同源渲染
- [x] 关键词高亮规则（逗号分隔关键词 + 高亮颜色，Canvas2D 分段绘制）
- [x] 手动双语字幕（translation/showTranslation，预览/导出 SRT/VTT 第二行）
- [x] 字幕样式模板包 JSON 导出/导入（style/animation/keywords/keywordColor）单事务应用
- [x] 字体缺失启发式提示 + 回退
- [x] 烧录 vs sidecar 导出开关（SRT/VTT/none）
- [x] 本地规则校正：填充词/长停顿/重复候选中与 CutPlan 预览 + 波纹单事务联动/撤销；工作区 UI
- [ ] 自动翻译 provider/多语言 TTS（需独立服务配置，后续）
- [ ] 高级花字字体资源与本地字体包管理（当前依赖系统字体 + 模板包）

## D5 验证/文档/发布
- [x] 新单测与真实 Electron E2E（R2-D1、R2-D2/D3、R2-C1/C5、R2-C2/C3/C4 扩音色刷新）
- [x] `pnpm typecheck`、`pnpm test`、`pnpm test:coverage`、`pnpm audit:capabilities`、全量真实 Electron E2E
- [x] 文档：block4 三件套、block3 后续勾选、执行记录 §7/§8、feature-matrix/epics/acceptance-checklist/README/specs 索引/E2E README
- [x] `pnpm build:installer` + 隔离安装版 smoke 与静默卸载
- [ ] 真实云账号人工 opt-in、R2-A/R2-B/R2-C/R2-D 人工体验统一验收（保持 pending）

## 评估结论：运动跟踪 / 平面跟踪 / 画面稳定（2026-12-23）

- 结论：**暂缓，评估门槛未满足，不提供假入口**（遵守总体规划门槛未达成不得假入口）。
- 门槛缺口：
  1. 质量：无真实手持晃动/运动主体测试素材矩阵与可量化稳定/跟踪误差指标；
  2. 性能：逐帧特征提取/光流若无 WebGL/原生加速难以满足 1080p30 实时预览，当前预览/导出统一 Canvas2D 同源路径缺少稳定预算数据；
  3. 数据模型：跟踪点-时间曲线、绑定文本/贴纸/素材替换、平面单应性等尚无 schema/撤销/导出设计冻结；
  4. 依赖：不引入未评估的第三方模型/许可或联网服务。
- 后续建议：作为独立评估切片提供真实素材矩阵/性能基准/模型许可结论后再决定本地算法或独立媒体服务（R2-G2/后续），不先接 UI 入口。
