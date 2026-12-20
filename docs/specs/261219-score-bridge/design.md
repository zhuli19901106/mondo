# 设计文档：乐谱桥（score-bridge）

> 状态：A0/A1/A2/A3 已完成（2026-12-19）；A4-2a/A4-2b 见 [score-analysis](../261220-score-analysis/design.md)；实现细节见 [A2 执行记录](../../discuss/20261219-乐谱桥A2执行记录.md)、[A3 执行记录](../../discuss/20261219-乐谱桥A3执行记录.md)、[A4-2a 执行记录](../../discuss/20261220-乐谱桥A4音频分析执行记录.md) 与 [A4-2b 执行记录](../../discuss/20261220-乐谱桥A4b和弦识别执行记录.md)
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)
> 需求：[requirements.md](requirements.md)

## 1. 架构与边界

```text
音频/转写结果/现场 Take ─┐
                          ▼
MidiClip / MidiNote ──▶ performanceToScore ──▶ ScoreDraft / ScoreDocument
MusicXML ──▶ musicXmlAdapter ──▶ ScoreDocument ──▶ Staff/Jianpu renderer（轻量 SVG）
                                  │                      │
                                  ├─ scoreToPerformance ─┼─▶ AudioEngine / Bounce
                                  └─ scoreToMusicXml ────┴─▶ MusicXML / .mxl
```

原则：

- `ScoreDocument` 是符号真相；`MidiNote`/`MidiClip` 是演奏片段层，两者通过适配器转换；
- 渲染器只消费 `layout` 结果，不反向修改模型；
- 抓谱结果先进入 `ScoreDraft`（草稿对象，带置信度/诊断/原始时间），用户接受才写入工程或导出；
- 现有工程不强制加入 ScoreDocument；没有 Score 的片段可临时 `fromMidiClip` 生成视图数据。

## 2. 时间模型（A0）

建议文件：`src/score/time.ts`

```ts
export interface TempoPoint { tick: number; bpm: number }
export interface TimeSigPoint { tick: number; beats: number; beatType: number }
export interface KeySigPoint { tick: number; fifths: number; mode?: 'major' | 'minor' }

export const DEFAULT_PPQ = 960
export function normalizeTempoMap(points: TempoPoint[], fallbackBpm: number): TempoPoint[]
export function normalizeTimeSigMap(points: TimeSigPoint[], fallback: string): TimeSigPoint[]
export function tickToSec(tick: number, ppq: number, tempoMap: TempoPoint[]): number
export function secToTick(sec: number, ppq: number, tempoMap: TempoPoint[]): number
export function tickToBarBeat(tick: number, ppq: number, timeSigMap: TimeSigPoint[]): { bar: number; beat: number; tickInBeat: number }
export function barBeatToTick(bar: number, beat: number, ppq: number, timeSigMap: TimeSigPoint[]): number
```

- tick 使用整数；跨多段 tempo map 使用分段积分/累计；
- 6/8、7/8 以拍号分母换算 beat 时长（denominator 决定 beat 单位，`beats` 为每小节拍数）；
- 旧工程通过 `Project.tempo` / `Project.timeSignature` 生成单段默认 map；不在 A0 全局替换 `MidiNote.startSec`。

## 3. Score 模型与序列化（A0）

建议文件：`src/score/model.ts`、`src/score/serialization.ts`

- 模型类型见总体设计第 5.2 节（`ScoreDocument` / `ScorePart` / `ScoreStaff` / `ScoreVoice` / `ScoreEvent`）。
- 序列化带 `version` 字段（独立 `ScoreDocument` 可先 v1）；加载时校验/清理数值（pitch 0-127、tick >= 0、durationTicks > 0 等）；
- `ScoreEvent.provenance` 必填；`confidence` 0~1 可空；
- 持久化策略：
  - 阶段 A0/A1 可先只存内存/由 MIDI clip 临时生成，避免过早改工程 schema；
  - 若 A2/A3 需要把 Score 持久化进工程，再显式升 `PROJECT_SCHEMA_VERSION`（v9+），加 `score?: PersistedScore`，旧工程缺失时默认不显示 Score 但 MIDI 行为不变；迁移测试覆盖 v8→新版本。

## 4. 适配器

### 4.1 MIDI clip ↔ Score（A1）

`src/score/midiAdapter.ts`

```ts
export function scoreFromMidiNotes(input: {
  notes: MidiNote[]
  tempo: number
  timeSignature: TimeSignature
  key?: ProjectKey
  ppq?: number
  title?: string
  clipStartTime?: number
}): ScoreDocument

export function midiNotesFromScore(score: ScoreDocument, options?: { trackPartId?: string }): MidiNote[]
```

- A1 第一版映射：单 part / 单谱表或按音域自动选择高音/低音谱表；音符量化到最近 tick（默认 1/16 或由 UI 选择）；
- 调号拼写：用 `KeySigPoint` + 简单 `spellPitch(pitch, fifths, mode)`（升号/降号策略；C 大调/关系小调自然音；临时变音先按标准升降号近似，A3 再结合和弦/调式增强）；
- 休止符/小节线由 layout 层按时间空隙派生，不依赖模型存 rest 事件。

### 4.2 Score → Performance（A2）

`src/score/performanceAdapter.ts`

```ts
export interface RealizationOptions {
  tempoMap?: TempoPoint[]
  dynamicToVelocity?: boolean
  articulation?: { staccatoRatio?: number; accentBoost?: number; tenutoRatio?: number }
  expandRepeats?: boolean
}

export function scoreToPerformance(
  score: ScoreDocument,
  options?: RealizationOptions,
): { notes: Array<MidiNote & { provenance: 'score' }>; durationSec: number }
```

- 连音/ties 在生成演奏音符时合并为一个持续音符；反复记号先按小节结构解析（A2 先支持简单反复/段落，复杂 D.C./D.S. 后置）；
- 力度映射到 velocity 默认表：pp=36, p=52, mp=68, mf=84, f=104, ff=120（可配置）；
- 奏法影响：staccato 缩短到约 50%，tenuto 接近完整，accent 提高 velocity；都做夹具测试；
- 输出直接交给现有 `AudioEngine`/`Bounce` 调度或用于谱面播放光标同步。

### 4.3 MusicXML 适配器（A2）

`src/score/musicXmlAdapter.ts`

- 先包装/扩展现有 `src/audio/musicXml.ts`：
  - `parseMusicXmlToScore(xml): ScoreDocument`；
  - `buildMusicXmlFromScore(score, options): string`；
- 解析顺序按阶段：part/measures/attributes（divisions/time/key/clef）、notes/rests/duration/pitch/chord/backup/forward、tie、lyrics、dynamics/articulation；每项新增都有 roundtrip 测试；
- 保留旧 `parseMusicXml` / `buildMusicXml` 导出给现有导入导出/助手工具，迁移期可内部转调新适配器；
- `.mxl`：A2 评估用浏览器 `DecompressionStream` 或最小 ZIP 解析实现读取；若首版不做，UI 需明确提示不支持并保留 `.xml/.musicxml`。

### 4.4 抓谱草稿（A3）

> 状态：已完成（2026-12-19），实现见 [A3 执行记录](../../discuss/20261219-乐谱桥A3执行记录.md)。落地时补充了 `quantizeStrength`（量化强度）、`TranscriptionResult.rawNotes`（量化前原始时间）、`ScoreDraft.notes/originalNotes/selectedKey/keyCandidates/diagnostics` 与 `ScoreDraftDialog` 独立对话框。

`src/score/draft.ts`（或 `src/audio/transcribeDraft.ts`）：

```ts
export interface ScoreDraft {
  id: string
  result: TranscriptionResult         // 原始 notes/confidence/duration
  tempo: number
  timeSignature: TimeSignature
  quantize: TranscribeQuantize
  keySuggestion?: ProjectKey
  score: ScoreDocument                // 候选谱面
  adjustments: { quantizeShift?: number; spellingMode?: 'auto' | 'sharps' | 'flats' }
  warnings: string[]
  lowConfidenceNoteIds: string[]
}
```

- 复用 `analyzeLenses`（`src/audio/theory.ts`）给出调性建议；用户可改调号/拍号/BPM/量化网格重新生成；
- 原始时间保留供“原时值/量化后”对比；草稿不写工程；
- 接受：把 `scoreToPerformance` 的 MIDI notes 写入新/指定 MIDI clip（与现 `acceptTranscription` 类似，单次提交/撤销），可选同时存 ScoreDocument（如 A2 已支持 schema）；
- 低置信音符：`ScoreDraft.lowConfidenceNoteIds` 标黄，编辑后清除对应 confidence。

## 5. 渲染与界面

### 5.1 渲染架构

- `src/score/layout.ts`：`ScoreDocument → ScoreLayout`（纯函数）  
  - 计算每小节宽度/谱线位置/符头/符干/符尾/休止/小节号/歌词/光标坐标；
  - 支持单谱表优先，双谱表（高音+低音）作为可选；
  - 简谱布局复用事件/小节信息，绘制数字+八度点+减时线。
- 组件：`src/components/score/ScoreWorkspace.tsx` + `StaffView.tsx` + `JianpuView.tsx`
  - 第一版使用轻量 SVG（不引入大依赖），支持缩放/横向滚动/按小节渲染；
  - 若后续复杂排版成为瓶颈，可在 `ScoreRenderer` 适配层下替换为 VexFlow/OSMD，不改变模型与适配器；
  - 乐谱视图不修改工程；编辑交互（调整拼写/声部/时值）在 A3/A2 需要时通过 store action 单次提交。

### 5.2 播放同步

- 复用现有 `AudioEngine` 播放/循环/定位；谱面光标由 `currentTime`/rAF 随播放更新时间 → tick/bar.beat → layout 坐标；
- 点击谱面音乐位置 → 换算秒数/bar.beat → 调用现有 seek/播放起点逻辑；
- 循环小节/乐段时高亮对应小节，播放/暂停快捷键与现有编排/详情页约定一致（空格播放/暂停，Home/End，方向键按小节移动；输入框获得焦点时不抢键）。

### 5.3 入口与导航

- 主视图增加「乐谱」工作区（与编排/编辑器并列）；默认显示当前选中 MIDI 片段/轨，也可选择工程中其他 MIDI 片段；
- 与现有详情页钢琴卷帘互相跳转：乐谱中双击/工具栏“回到钢琴卷帘”打开对应片段详情；
- 抓谱草稿从音频详情「转 MIDI」结果卡进入「生成谱面草稿」或独立草稿对话流程；保留快速「写入 MIDI 片段」原路径。

## 6. 错误处理与边界

- 解析 MusicXML 非法 XML/不支持格式（score-timewise、`.mxl` 暂不支持等）→ 用户可读错误，不崩溃、不写半截工程；
- 渲染异常（空片段/无音符）显示空状态，不报错；
- 大量小节/多 part 渲染：按小节分片/仅渲染视口附近，避免阻塞；
- 无 Score 模型时不影响现有 MIDI/音频编辑；旧工程升级迁移失败要可回退/报错而不丢数据。

## 7. 测试计划

- `src/score/__tests__/time.test.ts`：tick/秒/小节拍点/tempo map/拍号。
- `model/serialization`：roundtrip、非法输入清洗。
- `midiAdapter`：MidiNote ↔ ScoreEvent，时间量化/小节边界。
- `musicXmlAdapter`：fixtures（单声部、多 part、和弦/tie/力度/谱号/调号）；parse→build→parse 断言；旧 `musicXml.ts` 回归。
- `performanceAdapter`：连音合并、repeats、力度/奏法映射、duration。
- `draft`：合成旋律/噪声/低置信/选区；接受后 MIDI clip & undo。
- 组件：layout 快照/DOM 结构；播放光标坐标换算纯函数测试。
- Electron/CDP 实测：现有作品看谱播放、循环/定位/切换视图；导入 MusicXML 播放；抓谱草稿接受/撤销。

## 8. 模块清单与实施顺序

1. `src/score/time.ts`、`model.ts`、`serialization.ts`、`midiAdapter.ts`（A0/A1）
2. `src/score/layout.ts`、`src/components/score/*`、乐谱工作区入口/状态联动（A1）
3. `src/score/performanceAdapter.ts`、`musicXmlAdapter.ts`、旧 `musicXml.ts` 迁移（A2）
4. `src/score/draft.ts`、抓谱草稿 UI 与接受链路（A3）
5. 后续阶段已拆 spec：A4 [score-analysis](../261220-score-analysis/requirements.md)（多声部/Basic Pitch 评估、OMR 评估、速度/拍号、和弦识别）；A5 [score-coach](../261220-score-coach/requirements.md)（A5-2 难度与读谱/练习建议提案已完成，A5-1 音频跟随对齐首切片已完成，真实样本/长曲/跳段/实时后续待补测）

## 9. 与现有代码关系

- `src/audio/Clip.ts` 的 `MidiNote`/`Project` 保持兼容；新模块不直接破坏现有类型；
- `src/audio/musicXml.ts` 逐步成为兼容壳/由新适配器实现；
- `src/consumer`：`src/App.tsx` 主视图切换、`src/state/projectStore.ts` 新增 score/draft 所需 actions（单次 commit/撤销）、`src/ai/tools.ts` 在模型与手动入口就绪后再扩展助手工具；
- `src/audio/AudioEngine.ts`/`Bounce.ts` 保持播放与离线渲染，反向谱面播放可复用现有 `play()`/`bounceToWav()`，仅在需要 `RealizationOptions` 时经适配器生成音符后再调度。
