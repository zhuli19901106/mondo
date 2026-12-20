# 需求文档：乐谱桥 A4 音频智能分析（score-analysis）

> 日期：2026-12-20
> 状态：A4 收口（A4-2a 速度/拍号自动估计与 A4-2b 和弦识别已完成 2026-12-20；A4-1 / A4-3 已完成评估并暂缓默认接入 2026-12-20，见 [评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)
> 前序：score-bridge 已完成 A0/A1/A2/A3（[tasks](../261219-score-bridge/tasks.md)）
> 范围：A4 音频分析（速度/拍号估计增强、和弦识别、Basic Pitch/多声部转写评估、OMR 评估）；A5 谱面跟随与 AI 谱面建议另拆后续 spec。

## 简介

A0–A3 已让 Mondo 具备 Score 模型、看谱工作区、MusicXML 语义往返和从 P0.5 单声部转写生成抓谱草稿的闭环。A4 继续增强“从音频获得可读可改谱面与和声信息”的能力：

- 用本地确定性音频分析补充速度/拍号建议，接入 A3 草稿界面作为“建议 → 用户确认应用”，不依赖外部模型、不自动改工程；
- 为和弦识别与转写增强（Basic Pitch / 多声部）明确评估与接入路径；
- 评估 OMR 插件路线，保持 MusicXML 经 A2 ScoreDocument 进入应用。

## 需求 1 - A4-2a 自动速度与拍号估计（首切片）

**用户故事：** 作为用户，我在 A3 抓谱草稿里希望应用自动估计出的速度/拍号建议，而不是每次都手动填 BPM 和拍号；但我不希望应用擅自改掉我当前的设置。

### 验收标准

1. 新增纯本地确定性模块 `src/audio/rhythmAnalysis.ts`：
   - `analyzeRhythmPcm(samples, sampleRate, options?)` 与 `analyzeRhythmAudioBuffer(buffer, options?)`，支持 `offsetSec` / `durationSec` 选区与 `minBpm` / `maxBpm` 边界；
   - 返回 `RhythmEstimate`：`durationSec`、`bpm | null`、`bpmConfidence`、`timeSignature | null`、`timeSignatureConfidence`、`bpmCandidates`、`timeSignatureCandidates`、`onsetCount`、`warnings`；
   - 不依赖网络/模型/`DOMParser`，不修改输入采样或 `AudioBuffer`。
2. 对空输入、过短音频、静音、噪声/无明显起音音频返回 `bpm/timeSignature = null`（或低置信）与清晰中文 warnings，不抛异常。
3. 置信度均在 0..1；候选列表按置信度排序；无节奏起音时给出可操作提示。
4. A3 草稿对话框（`ScoreDraftDialog`）有可见手工入口「自动估计速度/拍号」：
   - 有当前选区音频缓冲区时可用，无缓冲区（SSR/异常）时禁用并给出 title；
   - 点击后显示建议值、置信度、候选/警告，但**不自动修改**当前草稿；
   - 用户点击「应用估计」才更新草稿的 BPM/拍号并重算 ScoreDocument；手动 BPM/拍号/量化等控件保持可用；
   - 全程不写工程；warnings 透出。
5. 自动测试覆盖：120 BPM 4/4、90 BPM 3/4、132 BPM 4/4 音高脉冲（22.05kHz 与 44.1kHz 采样率）、`minBpm/maxBpm` 边界、空/静音/过短、噪声、`AudioBuffer` 偏移/时长切片；对话框 SSR 包含入口并在无缓冲区时禁用。
6. Electron 实测：导入含清晰 132 BPM 4/4 节奏的音频 → 转 MIDI → 打开草稿 → 自动估计显示建议且草稿保持原 BPM/拍号 → 点击应用后 BPM/拍号更新并重算，无 console error/warning；文档回写。

## 需求 2 - A4-2b 和弦识别（已完成 2026-12-20）

> 实现与验证见 [A4-2b 执行记录](../../discuss/20261220-乐谱桥A4b和弦识别执行记录.md)。

**用户故事：** 作为用户，我希望从一段和弦/伴奏音频得到可预览的和弦进行建议，确认后再写入和弦轨。

### 验收标准

1. 纯本地 `analyzeChordsPcm` / `analyzeChordsAudioBuffer`：chroma/频谱特征 → 和弦模板匹配与时间段合并，输出 `{ startSec, durationSec, symbol, confidence }`（symbol 可被现有 `parseChordSymbol` 解析）。
2. 自动测试合成三和弦进行（大/小调）与噪声/单音/静音边界；置信度与时间段合理。
3. 手工入口（音频详情页按钮/对话框）：可预览检测和弦段与置信度、选择范围、试听/编辑；接受才写入工程和弦轨（单次提交可撤销），不自动覆盖工程；无确认不写工程。
4. Electron 实测导入/播放检测区间、确认写入和弦轨、撤销恢复；文档回写。

## 需求 3 - A4-1 Basic Pitch / 多声部转写评估（评估完成：暂缓默认接入 2026-12-20）

> 决策与实测元数据见 [A4 转写与 OMR 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)：模型约 0.9MB 但需 TensorFlow.js 运行时（旧主版本），当前不加入默认 bundle，保留 YIN 快速路径，并列出未来可选插件/下载的前置条件。

**用户故事：** 作为开发者，我需要在引入外部转写模型前评估离线可用性、许可、包体、CPU 性能与体验收益，避免盲目扩大安装包或违背离线/零付费原则。

### 验收标准（本轮以评估与明确暂缓决策完成）

1. 调研并记录候选（Spotify Basic Pitch 等）的模型许可、权重来源/大小、推理运行时（TF.js/ONNX/WASM）、Electron/Chromium 离线兼容性、CPU 内存占用与包体增量；
2. 明确集成/不集成/可选下载的决策与理由；若集成，保留 P0.5 YIN 单声部路径，多声部结果需进入可预览/可修正/可拒绝/可撤销流程；
3. 不在首版捆绑付费/云端模型；若因约束暂不集成，记录为明确决策并保留后续评估清单。

## 需求 4 - A4-3 OMR（图片/PDF → MusicXML 草稿）插件式评估（评估完成：暂缓捆绑/内置 2026-12-20）

> 决策与实测元数据见 [A4 转写与 OMR 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)：Audiveris 为 AGPL-3.0 / Java，官方安装包约 78–87MB，本轮不捆绑；继续以外部工具导出 MusicXML →「导入 MusicXML…」为兼容路径，未来仅考虑可选外部进程插件。

### 验收标准（本轮以评估与明确暂缓决策完成）

1. 评估开源 OMR 候选（如 Audiveris 等）的许可、运行时依赖、离线/外部进程集成、PDF/图片输入与输出 MusicXML 质量；
2. 若集成，输出 MusicXML 必须经 A2 `parseMusicXmlData` 进入 ScoreDocument/预览/草稿，接受前不写工程；若暂不集成，UI/文档明确说明范围；
3. 记录性能/包体/失败模式与后续动作。

## 范围外

- 实时音频分析（实时演奏台上实时和弦/速度显示）；
- 云端音频分析、付费模型、端到端音频生成；
- 无确认的自动改谱/自动写入和弦轨；
- 自动拍号/速度的强制应用（必须建议 + 用户确认）；
- A5 谱面跟随与 AI 拼写/声部/难度/练习建议（另拆 spec）；
- B4 演奏台进阶项与风格改编 MVP 扩展。

## 依赖与约束

- 保持现有 `MidiNote`/`MidiClip`/`ScoreDocument` 播放与编辑链路；A4-2a 不改工程 schema v8，不新增持久化字段；
- 纯 TS/零额外依赖优先；新增依赖必须评估许可、包体、离线可用性；
- UI 改动必须 Electron/CDP 实测；所有新增功能有手工入口，建议不直接改工程（预览/确认/撤销）；
- 每阶段需 `pnpm typecheck`、`pnpm test`、`pnpm build` 通过并回写执行记录与路线现状。
