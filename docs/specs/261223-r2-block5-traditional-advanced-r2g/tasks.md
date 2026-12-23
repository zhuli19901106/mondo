# R2 第 5 块任务清单

## T1 R2-D 传统补全
- [x] 复合片段/预合成：模型 `kind='compound'`/`PrecompDefinition`/`Project.precomps`；`precomps.ts` 打包/递归求值/媒体索引 `renderKey`/音频展开/缺失与循环安全；`canvasCompositor` 离屏递归渲染；预览/导出同源；`schema` v14 往返；`PrecompEditorModal` 内部编辑（名称/内部文本/缩放/不透明度/删除/添加内部文本）；`createCompoundFromSelection`/`runPrecompTimelineOp`/`renamePrecomp` 单事务撤销；E2E 打包→内部不透明度→预览变暗→保存 precomps→导出 60 帧像素一致；单测 `precomp.test.ts` 5 项。
- [x] 多蒙版组合与钢笔路径关键帧：`combine add/subtract/intersect`、`pathKeyframes` 线性插值、Inspector 路径点/记录关键帧/组合蒙版 UI、`effectiveMaskAlpha` 组合；单测与 E2E。
- [x] 效果参数预设 JSON 导入导出：`visualPresetPackage.ts` + `ColorGradingWorkspace` 导出/导入应用 + `applyVisualEffectPreset`；E2E R2-D1 工作区往返。
- [x] 调色工作区/示波器：`scope.ts` + `ColorGradingWorkspace`（面板/示波器/片段切换/刷新/预设）；E2E R2-D1。
- [x] 多机位基础手动切换：`multicam.ts` + `MulticamWorkspace` + Store `applyMulticamSwitch`；E2E 切点生成新轨/撤销。
- [x] 运动跟踪/平面跟踪/画面稳定评估结论（不提供假入口）：
  - 结论：当前无可靠离线跟踪/稳定算法实现与真实手持/运动素材回归集，且逐帧特征/光流跟踪在 Canvas2D 同源路径下性能预算（1080p30 实时）和工程 schema 绑定（跟踪点→文本/贴纸/替换素材）未设计冻结；在缺少质量与性能门槛验证前不引入半成品入口，暂缓 R2-G/后续独立设计。
  - 保留能力：手动关键帧/蒙版关键帧/转场/裁剪/补偿性手动变换可继续使用。
- [x] 多机位自动声音对齐 / 4·9 机位扩展：未实现，暂缓（不提供假入口）。

## T2 传统 R2-F 项（不启动 R2-E / 媒体生成）
- [x] 多序列/多时间线（2026-12-23 完整视觉+音频/MIDI）：当前活动序列 + `visualSequences` 后台快照（上限 9）；视觉画布/轨/片段/复合引用与音频/MIDI 轨/片段/效果/自动化独立保存；新建空白/复制当前/切换/重命名/复制/删除后台；切换重置选择与播放头并重置引擎轨道/重新附着 AudioBuffer；Bounce/导出针对当前序列；持久化 `audioTracks/midiClips` 与媒体引用保留；单测 `sequences.test.ts` 3 项 + E2E（440/880Hz 双序列 Bounce 与保存断言）。
- [x] 批量导出：`exportSnapshot`/`exportRunner`/`BatchExportDialog`；多选预设输出目录、进度/取消/结果列表；E2E 360p+720p 两文件 ffprobe 断言。
- [x] 本地模板包：`localTemplatePack.ts` + `TemplateLibraryDialog`（字幕样式/效果预设捕获、应用、ID 去重/合并、导出/导入、删除）；localStorage 持久化与损坏容错；单测 + E2E。
- [x] 本地字幕/转写搜索：`transcriptSearch.ts` + `SubtitleSearchDialog`（正文/译文/转写、scope/区分大小写/截断/起止时间范围过滤、高亮、定位 clip+seek）；单测（含时间范围）+ E2E。
- [ ] Auto Reframe / 媒体生成 / 分镜 / 多版本（整体留 R2-F，未开工）。

## T3 R2-G 长素材/性能/发布加固（首切片）
- [x] 长素材与代理策略：`projectDiagnostics.ts` `isLongVideoMedia`/`evaluateProxyAutoPolicy`（长素材低分辨率源不放大；`MediaProxyOptions.height` 支持任意高度并按偶数钳制）；首选项 `videoLongSourceThresholdSec`（10..3600s，默认 120）；导入自动代理支持高度或长素材阈值；媒体卡长素材未代理提示；预览状态栏显示代理/原片计数；`tests/e2e/stress.e2e.mjs` + `pnpm test:stress` 可选压力脚本（10 分钟 1080p / 4K 30fps + 多轨视觉，输出 `MONDO_STRESS`）。
- [x] 工程性能诊断与 polish：`buildProjectDiagnostics`（统计/Canvas2D 原因/代理覆盖/缺失运行时/警告建议/缓存统计）+ `ProjectDiagnosticsDialog`（读取用户长素材阈值）；E2E 打开诊断断言统计/后端/原因/缓存；G2 视觉性能基线（`helpers/visual-project.mjs` + `perf.e2e.mjs` 第二用例，输出 `MONDO_VISUAL_PERF`）与 `canvasCompositor.ts` CPU 临时画布复用/复合片段离屏画布池；传统 polish：本地字体资源库（`localFonts.ts`、`FontLibraryDialog`、`dialog:openFontFile`、启动恢复、TextClipInspector 入口、单测 2 项 + E2E 登记/应用/移除）；示波器 RGB Parade + 矢量示波器（`scope.ts`/ColorGradingWorkspace + 单测/E2E）；本地搜索时间范围过滤（单测/E2E）。
- [x] 发布验证驱动与发布加固：`scripts/verify-release.mjs` + `pnpm verify:release [--full] [--stress] [--installer]`（发布资产预检）；`docs/RELEASE-NOTES.md` + `docs/RELEASE-CHECKLIST.md`；`scripts/check-installer-lifecycle.mjs`（安装→覆盖升级→安装版 smoke→卸载，用户数据目录保留）；帮助指南补齐入口；全量回归/安装包/安装版 smoke 见执行记录 §10/§11。
- [ ] 真实 4K/长素材（10 分钟+）硬件压力矩阵、真实手机相机素材矩阵、GPU 驱动矩阵、超长运行稳定性人工/专项记录。
- [ ] 数字人/口型/超清/补帧/防抖等 AI 增强（需独立 provider/模型/授权评估，未开工）。

## T4 验证与文档
- [x] 单测、真实 Electron E2E、typecheck、build、audit、coverage、安装包与安装版 smoke（数据见 §9）。
- [x] block5 三件套、block4 tasks/requirements/design 补全、master tasks/README/specs 索引/feature-matrix/epics/acceptance-checklist/E2E README/执行记录 §9。
- [ ] R2-A/R2-B/R2-C/R2-D 人工体验统一验收、真实腾讯/阿里云 opt-in（保持 pending，不伪造）。
- [ ] R2-E +AI 助手与 R2-F 媒体生成服务（按用户要求暂不开工）。
