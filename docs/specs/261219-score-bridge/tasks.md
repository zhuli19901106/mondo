# 实施计划：乐谱桥（score-bridge）

> 状态：A0/A1/A2/A3 已完成（2026-12-19）；A4-2 已实现，A4-1/A4-3 已完成评估并暂缓默认接入（2026-12-20，见 [A4 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）；A5-2 读谱/练习建议提案已完成（2026-12-20，见 [score-coach](../261220-score-coach/tasks.md) 与 [A5 执行记录](../../discuss/20261220-乐谱桥A5读谱练习建议执行记录.md)）；A5-1 音频跟随对齐首切片已完成（2026-12-20，见 [score-coach](../261220-score-coach/tasks.md) 与 [A5-1 执行记录](../../discuss/20261220-乐谱桥A5-1谱面跟随执行记录.md)），真实样本/长曲/跳段/实时跟随待补测
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每完成一个切片需跑 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI 需 Electron 实测并回写执行记录。

## 阶段 A0 - 时间模型与 Score 模型底座（已完成 2026-12-19）

- [x] 设计并实现 `src/score/time.ts`：PPQ、TempoMap、TimeSigMap、tick↔秒、tick↔小节.拍（含 4/4、3/4、6/8、7/8）
- [x] 实现 `src/score/model.ts`：ScoreDocument / Part / Staff / Voice / Event 类型与校验
- [x] 实现 `src/score/serialization.ts`：version 序列化/反序列化/非法值清洗
- [x] 单元测试：time / model / serialization roundtrip；旧工程 tempo+timeSignature 默认 map
- [x] 评估是否需要工程 schema 持久化（决策：A0 不修改 schema v8，Score 先作为 `src/score/` 旁路模型；A1 按需从 MIDI clip 生成，A2/A3 需要持久化时再显式升版本+迁移测试）

## 阶段 A1 - MIDI clip → 乐谱视图 → 播放光标（已完成 2026-12-19）

- [x] 实现 `src/score/midiAdapter.ts`：MidiClip/MidiNote → ScoreDocument（单声部/基础双谱表；量化；调号/拼写初步）
- [x] 实现 `src/score/layout.ts`：ScoreDocument → staff/jianpu layout（符头/符干/符尾/休止/小节号/光标坐标）
- [x] 实现轻量 SVG 五线谱视图与简谱视图组件
- [x] 新增「乐谱」主工作区入口与工具栏（片段/轨道选择、五线谱/简谱切换、缩放、循环、返回钢琴卷帘）
- [x] 接入播放光标同步、点击定位、空格/Home/End/方向键、循环小节
- [x] 与当前选中 MIDI 片段/选区联动；空状态/长谱按小节渲染性能保护
- [x] 测试：layout 纯函数/组件快照；Electron 实测当前 Funk-Jazz 作品看谱播放、循环/定位、视图切换
- [x] 文档回写（执行记录 + 路线现状）

## 阶段 A2 - MusicXML 语义往返与反向乐谱演奏（已完成 2026-12-19）

- [x] 实现 `src/score/musicXmlAdapter.ts`：parse → ScoreDocument，保留 part/attributes（divisions/time/key/clef）、notes/rests/chord/tie/backup/forward
- [x] 扩展 build：从 ScoreDocument 写出 key/clef/chord/tie/dynamics/articulation/lyric（按阶段逐项测试）
- [x] 实现 `src/score/performanceAdapter.ts`：ticks→音符；ties/repeats 展开；tempo map；力度→velocity；奏法时值/重音
- [x] 旧 `src/audio/musicXml.ts` 兼容壳/迁移；MusicXML 导入流程改走 ScoreDocument 并可播放/mute
- [x] 实现 `.mxl` 读取/导出（最小 ZIP 解析 + DecompressionStream/CompressionStream deflate-raw；stored 回退与可读错误）
- [x] 测试：roundtrip fixtures、Bach 多声部回归、力度/奏法/连音播放差异、导入播放实测
- [x] 文档回写（[A2 执行记录](../../discuss/20261219-乐谱桥A2执行记录.md)）

## 阶段 A3 - 正向抓谱草稿（接 P0.5）（已完成 2026-12-19）

- [x] 定义 `ScoreDraft` 模型与生成流程：TranscriptionResult（含原始 `rawNotes`）→ 拍号/BPM/量化强度 → 调性建议（复用 theory lens）→ 拼写 → ScoreDocument 候选与诊断
- [x] 草稿 UI：试听、切换调性/拍号/BPM/量化网格/强度/拼写、原始/量化对比、低置信标黄与逐音试听/修正、诊断提示
- [x] 接受链路：一次提交写入 MIDI clip（可撤销、保留低置信 confidence）；可选导出 MusicXML；保留现有「转 MIDI」快速路径
- [x] 测试：合成旋律/噪声/低置信/选区；接受后 undo；Electron 实测既有语音样本选区草稿流程（真实麦克风/真人录音样本待补测）
- [x] 文档回写（[A3 执行记录](../../discuss/20261219-乐谱桥A3执行记录.md)，含真实样本边界说明）

## 后续阶段（另拆详细 spec，不在首个切片）

- [x] A4-1 Basic Pitch / 多声部音频转写评估与接入（已完成评估：暂缓默认接入，保留 YIN；见 [A4 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）
- [x] A4-2 和弦识别 / 自动速度与拍号估计增强（速度/拍号自动估计 2026-12-20 与和弦识别 2026-12-20 均已完成，见 [score-analysis](../261220-score-analysis/tasks.md)）
- [x] A4-3 OMR（图片/PDF → MusicXML 草稿）插件式评估（评估完成：暂缓捆绑/内置，保持外部 OMR → MusicXML 导入路径；见 [A4 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）
- [x] A5-1 谱面跟随首切片（本地 chroma + DTW 整段对齐 ≤60s、预览曲线/映射点/置信度、谱面光标跟随预览/清除；2026-12-20 完成，见 [score-coach](../261220-score-coach/tasks.md) 与 [A5-1 执行记录](../../discuss/20261220-乐谱桥A5-1谱面跟随执行记录.md)）；真实人声/复音/复杂变速/长曲/跳段/实时跟随待补测
- [x] A5-2 AI 拼写/声部/难度/练习建议提案（L1/L2 工具 + 预览接受拒绝；2026-12-20 完成，见 [score-coach](../261220-score-coach/tasks.md) 与 [A5 执行记录](../../discuss/20261220-乐谱桥A5读谱练习建议执行记录.md)）

## 当前建议起点

1. 用真实人声/真实音乐/真实演奏样本补测 A3/A4/A5-1/A5-2，并按反馈决定 A5-1 长曲/跳段/分窗口或 A5-2 权重迭代
2. 或按需另拆 B4 详细规划（叠录/多 take/CC 自动化/MIDI Clock/MPE）；风格改编 MVP 保持冻结，等待真实使用验收清单
