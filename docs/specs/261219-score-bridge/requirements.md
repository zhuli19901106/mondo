# 需求文档：乐谱桥（score-bridge）

> 状态：A0/A1/A2/A3 已完成（2026-12-19）；A4-2a/A4-2b 已在 [score-analysis](../261220-score-analysis/requirements.md) 完成，A4-1/A4-3 已完成评估暂缓默认接入；A5-2 读谱/练习建议提案与 A5-1 音频跟随对齐首切片已在 [score-coach](../261220-score-coach/requirements.md) 完成（2026-12-20），A5-1 真实样本/长曲/跳段/实时后续待补测
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)
> 范围：正向抓谱草稿 + 符号谱模型 + 谱面视图/播放 + MusicXML/反向演奏；不含高级多声部/OMR/谱面跟随（另拆后续阶段）。

## 简介

为 Mondo 建立一套**符号谱面中枢**与**双向桥**：

- 正向：音频转写结果/现场演奏 → 拍网格/调性/拼写 → 可编辑谱面草稿 → 接受为工程数据/导出 MusicXML；
- 反向：Score 模型/MusicXML/MIDI → 展开连音/反复/力度/奏法/速度 → 音频播放；
- 同时为现有 MIDI clip 提供**乐谱视图与播放光标**，让已有作品可看谱演奏。

## 需求 1 - 时间与 Score 模型（A0）

**用户故事：** 作为用户/开发者，我希望项目有明确的 tick/小节/速度/拍号模型，而不只是秒数，方便看谱、抓谱和播放互转。

### 验收标准

1. 新增可测试的 `src/score/time.ts`：支持 PPQ（默认 960）、单段/多段 `TempoMap`、`TimeSigMap`，实现 `tickToSec` / `secToTick` / `tickToBarBeat` / `barBeatToTick`。
2. `ScoreDocument` / `ScorePart` / `ScoreStaff` / `ScoreVoice` / `ScoreEvent` 可序列化/反序列化，带源标记 `provenance` 与可选 `confidence`。
3. 没有 Score 数据的旧工程仍按 `Project.tempo` + `Project.timeSignature` 正常工作，不破坏 schema v8 兼容加载。
4. 单元测试覆盖 tick↔秒↔小节.拍 往返、4/4 与 3/4/6/8 拍号、多段 tempo map、序列化 roundtrip。

## 需求 2 - MIDI 片段 → 乐谱视图与播放光标（A1）

**用户故事：** 作为用户，我希望把现有 MIDI 片段（例如刚完成的 Funk-Jazz 练习曲）以五线谱/简谱看到，并在播放时看到光标同步移动。

### 验收标准

1. 提供从 `MidiClip`/`MidiNote[]` 生成 `ScoreDocument` 的适配器（含按当前工程 BPM/拍号/调号的默认映射）。
2. 新增「乐谱」工作区/页面：显示当前选中轨道/片段的谱面，可在五线谱与简谱视图间切换。
3. 播放时谱面有光标或小节/音符高亮，与现有 AudioEngine 播放同步；点击谱面可定位播放头；支持空格播放/暂停、Home/End、循环选区/小节。
4. 乐谱视图与钢琴卷帘共享当前片段/选区状态（至少支持双击/按钮返回对应 MIDI 片段钢琴卷帘）。
5. 渲染不改变工程数据；没有 ScoreDocument 时按需从 MIDI clip 生成展示数据。
6. 对长谱/缩放/切换视图有基础性能保护（可复用的 layout 缓存/虚拟化或按小节分段渲染），不得因整曲重绘卡死。

## 需求 3 - MusicXML 语义往返与反向乐谱演奏（A2）

**用户故事：** 作为用户，我希望导入的 MusicXML 不只是变成裸 MIDI 音符，而是保留谱号、调号、拍号、速度、连音、力度、奏法等符号信息，并能按谱面语义播放；导出的 MusicXML 也能被外部制谱软件较好打开。

### 验收标准

1. ScoreDocument ↔ MusicXML 适配器覆盖：divisions、part/part-name、tempo、time signature、key signature、clef、basic notes/rests、chord、tie、dynamics、articulation、lyric（按实际阶段逐项列测试）。
2. 多 `<part>` 导入保留 part 名与顺序；仍可选择写成一条 MIDI 轨/part。
3. `scoreToPerformance(score, options)` 实现 realization：展开连音/反复、应用 tempo map、力度→velocity、奏法→时值/重音规则；结果可交给现有 AudioEngine/Bounce 播放。
4. MusicXML 导入流程改为先形成 ScoreDocument，再决定生成 MIDI 轨/播放/保存（保留旧行为兼容模式或迁移策略）。
5. 对同一份 fixture 做 parse→build→parse 语义 diff（或结构断言），关键字段不丢；支持 `.mxl`（压缩）若首版未实现需在 UI/错误中明确说明。
6. 回归：现有 Bach 多声部 MusicXML 导入与现有 MIDI 播放测试通过。

## 需求 4 - 正向抓谱草稿（A3，接 P0.5）

**用户故事：** 作为用户，我对着麦克风哼唱/弹几个音后，希望得到一份可读可改的谱面草稿，而不是只有钢琴卷帘里的裸音符。

### 验收标准

1. 在现有 `TranscriptionResult`（notes/confidence/duration）基础上生成 `ScoreDraft`：
   - 选择/提示拍号、速度（先支持工程 BPM 或手动 BPM 输入；自动估计可后置）；
   - 对齐拍网格（可切换量化网格/强度，保留原始时间供对比）；
   - 基于 `theory.ts` 的调式分析给出调性建议并映射拼写；
   - 低置信音符保留标记/诊断原因。
2. 新增抓谱草稿界面：预览谱面（或缩略谱面）、试听草稿、切换调性/量化、接受写入 MIDI clip（或仅导出 MusicXML）、放弃/重新识别。
3. 草稿接受是单次可撤销提交；接受后低置信音符可按既有规则继续在钢琴卷帘以黄色标记，手动修改后清除。
4. 保留现有「转 MIDI」快速路径；抓谱草稿作为进阶选项或同入口的后续步骤，不破坏 P0.5 已有行为。
5. 自动测试覆盖合成单声部旋律（拍/调/拼写/低置信）与噪声/空结果；真实人声样本实测并记录局限。

## 需求 5 - 后续阶段占位（不在首个实施切片）

- A4（已拆 [score-analysis](../261220-score-analysis/requirements.md)）：多声部/Basic Pitch/和弦识别、OMR（图片/PDF → MusicXML 草稿）、自动速度估计增强；
- A5（已拆 [score-coach](../261220-score-coach/requirements.md)）：A5-2 读谱/练习建议提案完成；A5-1 音频跟随对齐首切片完成（本地 chroma+DTW 整段 ≤60s、谱面光标预览/清除、不改工程），真实样本/长曲/跳段/实时后续待补测。

## 范围外

- 完整专业制谱排版（分页、复杂歌词、指法全套、艺术排版）；
- 原生 VST/音频生成；
- 无确认的 AI 自动改谱；
- 风格改编 MVP 的新风格/新参数扩展。

## 依赖与约束

- 现有 `MidiNote`/`MidiClip` 播放链路保持；`src/audio/musicXml.ts` 现有导出在迁移期兼容；
- 不隐藏修改持久化字段；需要新增 Score 持久化时显式升级 schema 并写迁移测试；
- 第一版渲染优先轻量自研 SVG（五线谱/简谱/光标/选中），复杂排版后评估外部渲染后端；
- UI 改动必须 Electron/CDP 实测；所有新增功能有手工入口。

## 验收闸门（阶段通用）

- `pnpm typecheck`、`pnpm test`、`pnpm build` 通过；
- 涉及 UI 的切片在 Electron 中实测通过并截图/记录；
- 文档回写（执行记录、路线现状回写）；
- 不引入隐藏写入或不可撤销的接受流程。
