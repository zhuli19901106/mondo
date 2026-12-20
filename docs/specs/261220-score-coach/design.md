# 设计文档：乐谱桥 A5 读谱/练习建议与谱面跟随评估（score-coach）

> 日期：2026-12-20
> 状态：**A5-2 读谱/练习建议提案首切片已完成（2026-12-20）**；**A5-1 谱面跟随首切片（本地 chroma + DTW 对齐、预览光标、清除）已完成（2026-12-20）**，真实样本与长曲/跳段/实时跟随待后续
> 需求：[requirements.md](requirements.md)
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)

## 1. 架构与边界

```text
MIDI 片段（当前工程 tempo/timeSignature/key）
        │
        ▼ scoreFromMidiClip（现有 A1 适配器）
  ScoreDocument（基础谱面）
        │
        ├─ buildScoreCoachReport（纯本地确定性，只读）
        │      ├─ difficulty / metrics（密度/复音/短时值/大跳/音域/低置信）
        │      ├─ spelling 建议（analyzeLenses → 调号+拼写视图补丁）
        │      ├─ voice 建议（宽音域 → 左右手双谱表；音区 → 谱号）
        │      └─ practice 建议（最难 1–2 小节 → 循环 range + 慢练 BPM）
        │
        ├─ AI 工具 score_coach_report（只读同一报告，不改工程）
        │
        └─ ScoreWorkspace + ScoreCoachPanel（人工提案式 UI）
               ├─ 预览 / 接受 / 拒绝 / 重置
               ├─ 视图建议：buildCoachViewPatch → applyCoachViewPatch(score 克隆)
               │      → buildScoreLayout(staffIndex 0 / 1) → StaffView/JianpuView
               └─ 练习建议：仅设置/恢复/清除 project store 的 loop 与定位播放；
                              不改工程 BPM/音符/轨道/片段
```

原则：

- 核心分析纯函数、确定性、离线、零新增依赖；输入只读；
- 建议是提案，默认不改工程；视图建议只影响乐谱显示克隆，练习建议只改 transport loop；
- 拒绝建议后隐藏，重置可恢复；切换片段/量化/速度/调性自动重置建议状态；
- 人工 UI 与 AI 工具共用同一报告，AI 工具只读，无隐藏工程写入。

## 2. A5-2 数据模型与算法

### 2.1 报告模型（`src/score/coach.ts`）

```ts
export type ScoreCoachSuggestionKind = 'spelling' | 'voice' | 'practice'

export interface ScoreCoachViewPatch {
  keyFifths?: number
  keyMode?: 'major' | 'minor'
  spellingMode?: 'auto' | 'sharps' | 'flats'
  clef?: ScoreClef
  splitHands?: { splitPitch: number }
}

export interface ScoreCoachSuggestion {
  id: string
  kind: ScoreCoachSuggestionKind
  title: string
  description: string
  rationale: string
  confidence: number
  evidence: string[]
  view?: ScoreCoachViewPatch
  barRange?: [number, number]
  rangeTicks?: { startTick: number; endTick: number }
  suggestedTempo?: number
}

export interface ScoreCoachReport {
  difficulty: { level: 1 | 2 | 3 | 4 | 5; label: string; score: number; summary: string; factors: string[] }
  metrics: ScoreCoachMetrics
  suggestions: ScoreCoachSuggestion[]
  warnings: string[]
}
```

- 输入：`ScoreDocument` 与 `BuildScoreCoachOptions { tempo?, currentKey?, practiceTempoRatio? }`。
- 输出不含随机/时间依赖（保持可测试性）。

### 2.2 指标与难度评分

1. 展开所有 part/staff/voice 事件，按 `tick` 升序、`pitch` 升序；`maxTick = max(tick + durationTicks)`。
2. 基础统计：
   - `pitchMin/pitchMax/pitchRange/averagePitch`、`totalNotes`、`durationSec = tickToSec(maxTick)`、`ppq`、`tempo`；
   - `maxPolyphony`：按事件起始 `tick` 计数最大同时发声数；
   - `shortNoteCount`：`durationTicks <= ppq / 4`（≤16 分音符）；`shortNoteRatio`；
   - `leapCount/leapRatio`：同时发声和弦取最高音为旋律代表，相邻音程 `|Δpitch| > 7` 记大跳；
   - `lowConfidenceCount`：`confidence < LOW_NOTE_CONFIDENCE`（与 A3 黄色标记一致）；
   - 小节 span 由 `timeSigMap` 分段生成，处理中途变拍号（`timeSignatureAtTick`/`ticksPerBar`）。
3. 难度分（0–100）：
   - `densityNorm = clamp(averageNotesPerBar / 16, 0, 1)`；
   - `chordNorm = clamp((maxPolyphony - 1) / 4, 0, 1)`；
   - `fastNorm = clamp(shortNoteRatio, 0, 1)`；
   - `leapNorm = clamp(leapRatio, 0, 1)`；
   - `rangeNorm = clamp(pitchRange / 48, 0, 1)`；
   - `score = round(100 * (0.30*densityNorm + 0.15*chordNorm + 0.25*fastNorm + 0.15*leapNorm + 0.15*rangeNorm))`；
   - `level`: `<20 → 1`, `<40 → 2`, `<60 → 3`, `<80 → 4`, 否则 `5`；中文标签 `入门/初级/中级/高级/挑战`。
4. 空谱：metrics 置零/默认值，difficulty Lv.1 `入门`，warnings 中文提示，suggestions 为空。

### 2.3 建议生成

- **拼写/调性（spelling）**：
  - 将事件转成 `MidiNote`（沿用现有 `tickToSec`）传给 `analyzeLenses`；取 top lens；
  - 由 lens `tonic` 与 `modeId` 映射关系大调主音 → `fifths = MAJOR_FIFTHS_BY_PC[majorTonic]`（与 A3 `analyzeLenses` 候选映射一致）；
  - 仅当建议 fifths 与当前工程/谱面 fifths 不同才生成，`view = { keyFifths, keyMode: harmonyMode==='minor'?'minor':'major', spellingMode:'auto' }`；confidence 约 `clamp(0.5 + fit*0.45, 0.5, 0.96)`。
- **声部/谱号（voice）**：
  - 若 `pitchRange >= 24 && events >= 2`：按音高中位数取 `splitPitch`，要求上下都至少有一个事件；建议 `view.splitHands = { splitPitch }`，confidence 0.82；`applyCoachViewPatch` 将其拆为 treble 上谱表 + bass 下谱表（事件按 pitch >= splitPitch 分流，重置 staff/voice 编号）；
  - 否则当前谱号非 `percussion` 时：`averagePitch < 52 → bass`，`averagePitch > 68 → treble`，若与当前谱号不同建议 `view.clef`，confidence 0.86。
- **练习（practice）**：
  - 对每个有音符的小节 `barScore = 音符数 + shortNotes*1.5 + leaps*2 + max(0, maxPoly-1)*1.5`；按分数降序取前 2 个小节；
  - `suggestedTempo = max(20, round(tempo * ratio / 5) * 5)`，`ratio` 默认 0.65，clamp `0.35..1`；
  - 生成 `barRange: [number, number]`、`rangeTicks`（小节 span 相对片段 tick）、`suggestedTempo`；confidence 约 `clamp(0.6 + barScore/topBarScore*0.3, 0.55, 0.95)`。
- 若最终无建议，warnings 提示可循环查看难度摘要。

### 2.4 视图补丁合并/应用

```ts
export function mergeCoachViewPatches(patches: Array<ScoreCoachViewPatch | null | undefined>): ScoreCoachViewPatch
export function buildCoachViewPatch(report, acceptedIds: readonly string[], previewId: string | null): ScoreCoachViewPatch
export function applyCoachViewPatch(score: ScoreDocument, patch: ScoreCoachViewPatch | null | undefined): ScoreDocument
```

- `buildCoachViewPatch`：按 `report.suggestions` 顺序收集 accepted 视图补丁，再叠加 preview 对应补丁（预览覆盖已接受；练习建议没有 `view`，不影响谱面）。
- `applyCoachViewPatch`：
  - 无补丁或补丁为空时直接返回原对象；
  - 否则 `structuredClone(score)`；
  - `keyFifths/keyMode`：重写 `keySignatures` 为单一 tick 0 调号（`normalizeKeySigMap`）；
  - `spellingMode` 或 `keyFifths` 变化：按 `spellingFifths`（flats=-1 / sharps=0 / auto=当前 fifths）对全部事件执行 `spellPitch` 更新 `spelling`；
  - `splitHands`：若同时存在高低事件，将 part.staves 替换为 treble/bass 两个 staff（原事件按 splitPitch 分流）；上下任何一侧为空则保持原谱表；
  - 否则 `clef` 仅改 part[0].staves[0].clef。

### 2.5 人工 UI（`ScoreWorkspace` / `ScoreCoachPanel`）

- `ScoreWorkspace`：
  - 新增状态 `coachOpen`、`coachAcceptedIds`、`coachRejectedIds`、`coachPreviewId`、`coachNotice` 与 `coachPreviewLoopRef`；
  - `coachReport = buildScoreCoachReport(baseScore, { tempo, currentKey: key })`；`visibleCoachReport` 过滤 rejected；
  - `coachPatch = buildCoachViewPatch(coachReport, acceptedIds, previewId)`；`score = applyCoachViewPatch(baseScore, coachPatch)`（克隆，不写工程）；
  - 双谱表时 `secondaryLayout = buildScoreLayout(score, { staffIndex: 1 })`，页面 `data-staff-count` 标明 1/2，两个 `.score-staff-block[data-staff-index]` 分块渲染 StaffView/JianpuView；
  - 工具栏按钮 `data-score-coach-toggle`；meta 徽章 `data-score-coach-preview-badge` / `data-score-coach-applied-badge`；
  - 布局 `.score-main` 横向包含 `.score-scroll` 与右侧 `ScoreCoachPanel`（仅打开时显示）；
  - 切换 `activeClip?.id`/`grid`/`tempo`/`key.root`/`key.mode` 时重置建议状态。
- 提案交互：
  - 预览视图：设置 `previewId`，notice 说明仅乐谱视图；再点取消；
  - 接受视图：加入 accepted，清 preview，notice 说明仅视图；拒绝/移除：从 accepted 移除并加入 rejected；重置恢复全部；
  - 预览练习：保存当前 loop 快照到 ref，设置 loop 到建议 `rangeTicks` 对应工程时间并定位到范围起点；再次点击或切换其他练习预览时恢复快照；接受：丢弃旧快照、保留并确认当前循环、标记 accepted；拒绝/移除：若仅因预览则恢复快照，若曾 accepted 且当前 loop 匹配建议范围则清除；重置：恢复预览前循环，若已接受练习且 loop 匹配则清除；
  - 不改工程 BPM；不改音符/轨道/片段；不新增撤销历史项。
- `ScoreCoachPanel`：纯展示组件（报告、acceptedIds、previewId、notice 与回调），data 标记 `data-score-coach-panel`、`data-coach-difficulty`、`data-coach-metrics`、`data-coach-suggestion[data-id][data-kind][data-state]`、`data-coach-preview/accept/reject/range`、`data-score-coach-notice/reset/close` 等；样式集中在 `src/styles/index.css` `.score-coach-*`。

### 2.6 AI 工具

- `src/ai/tools.ts` 新增 `score_coach_report`：
  - 参数 `{ clipId?: string }`；缺省使用当前 `currentClipId`，无则第一个 MIDI 片段；
  - 用当前工程 `tempo/timeSignature/key`、`grid: '1/16'`、`clef`（drumKit → percussion）`scoreFromMidiClip` 生成 ScoreDocument，再调 `buildScoreCoachReport`；
  - 返回 `{ ok: true, clipId, clipName, readOnly: true, notice, ...report }`；只读，不调用 store mutator，不触发撤销；
  - 人工入口即乐谱页「练习建议」面板，保证同一建议可手工预览/接受/拒绝。

### 2.7 测试计划

- `src/score/__tests__/coach.test.ts`：难度/指标、G 大调拼写建议与克隆重拼、双谱表建议与两谱表 layout、低音谱号建议、练习小节/慢速与合并/构建补丁、空谱/低置信。
- `src/components/score/__tests__/ScoreCoachPanel.test.tsx`：难度/卡片/接受与预览态/notice/重置/关闭、warnings/空态。
- Electron（临时脚本，不提交）：新建工程导入宽音域 MusicXML → 乐谱页 → 打开面板 → 拼写预览/接受 → 声部双谱表预览/接受/拒绝恢复 → 练习循环预览/取消/接受/移除清除 → 重置/关闭 → 回编排确认轨道数不变；无 console error/warning；结果保存 `tmp/walkthrough/a5-result.json`。

### 2.8 模块与测试清单

- 新：`src/score/coach.ts`、`src/score/__tests__/coach.test.ts`、`src/components/score/ScoreCoachPanel.tsx`、`src/components/score/__tests__/ScoreCoachPanel.test.tsx`
- 改：`src/components/score/ScoreWorkspace.tsx`、`src/ai/tools.ts`、`src/styles/index.css`
- 临时验证（不提交）：`tmp/walkthrough/test-score-a5.mjs`、`tmp/walkthrough/a5-result.json`、`tmp/score/a5-coach.xml`、截图 `watch-160..163`

## 3. A5-1 谱面跟随首切片（已完成 2026-12-20）

> 实现与验证见 [A5-1 执行记录](../../discuss/20261220-乐谱桥A5-1谱面跟随执行记录.md)。

### 3.1 定位与架构

```text
ScoreDocument ──scoreToPerformance(expandRepeats:false)──▶ 实现音符
       │                                                       │
       │                                       按 0.1s 帧中心汇总同时发声音高类
       │                                                       ▼
       │                                              Score chroma 帧（中心归一化）
       │                                                       │
工程音频片段 (AudioBuffer/PCM slice)                            │
       │  Hann FFT 55–2000Hz → 最近半音 → 1/freq 加权 chroma      │
       │  去均值+L2 归一化；能量门限裁首尾；平坦度噪声过滤          │
       ▼                                                       ▼
 Audio chroma 帧 ───────────────▶ DTW (diag/up/left, skip=0.18) ◀┘
                                          │
                                          ▼ 回溯聚合每音频帧
                     ScoreFollowResult { success, points[{audioTimeSec, scoreTimeSec, scoreTick, confidence}], metrics, warnings }
                                          │
                      ScoreFollowDialog（选择片段/运行/曲线/映射点/警告）
                                          │ 用户点击“应用到谱面跟随预览”（或关闭不应用）
                                          ▼
                      ScoreWorkspace 跟随预览（仅光标/小节/滚动 + 徽标 + 清除；不改工程）
```

原则：纯本地确定性、零新增依赖、只读分析；匹配失败返回明确中文原因；对齐结果只驱动谱面光标/位置显示，不写工程、不改音符/调性、不进入撤销历史。

### 3.2 模块 API 与算法（`src/score/scoreFollowing.ts`）

```ts
export interface ScoreFollowOptions {
  offsetSec?: number
  durationSec?: number
  frameSec?: number          // 默认 0.1，clamp 0.05..0.2
  minConfidence?: number     // 默认 0.68，clamp 0.2..0.98
  maxDurationSec?: number    // 默认 60，clamp 0.5..600
  expandRepeats?: boolean    // 默认 false（对齐可见谱面原始时间线）
}
export interface ScoreFollowPoint {
  audioTimeSec: number       // 源音频时间轴（已含 offsetSec）帧中心
  scoreTimeSec: number       // 谱面实现时间线帧中心
  scoreTick: number
  confidence: number         // 0..1
}
export interface ScoreFollowResult {
  success: boolean
  points: ScoreFollowPoint[]
  offsetSec: number
  durationSec: number
  scoreDurationSec: number
  frameSec: number
  audioFrameCount: number
  scoreFrameCount: number
  averageConfidence: number | null
  minConfidence: number | null
  warnings: string[]
}
export function analyzeScoreFollowingPcm(samples, sampleRate, score, options?): ScoreFollowResult
export function analyzeScoreFollowingAudioBuffer(buffer, score, options?): ScoreFollowResult
export function mapAudioTimeToScore(result, audioTimeSec): { scoreTimeSec: number; confidence: number } | null
export function scoreSecToTick(score, scoreTimeSec): number
export function scoreTickToSec(score, tick): number
```

1. **音频特征**：`extractAudioFrames` 帧移 `round(sampleRate*frameSec)`；窗长 `nextPow2(sampleRate*0.085)`（约 0.085–0.093s，至少 256），Hann 窗；频谱 bin 映射到 55–2000Hz 最近 MIDI 音高（36..95 / C2–B6），按 `power/freq` 累加到 12 音高类后去均值+L2 归一化（中心化使不相关单音/噪声余弦接近 0，显著优于非负 chroma 的天然高基线）；同时计算 50–2100Hz 频谱平坦度与帧 RMS。
2. **有效帧与过滤**：`maxRms < 1e-4` → 静音拒绝；帧 RMS ≥ `max(1e-5, maxRms*0.05)` 且 chroma 有效记为 voiced；首尾按 voiced 裁剪，中间静音帧保留为 null 进入 DTW；voiced 中位平坦度 >0.48 → 宽带噪声拒绝；有效帧跨度 <3 → 过短拒绝。
3. **谱面参考**：`scoreToPerformance(score, { expandRepeats: options.expandRepeats === true })` 得实现音符与 `scoreDurationSec`；帧数 `ceil(scoreDuration/frameSec)`；每个音符按帧中心落入 [startSec, startSec+durationSec) 累加音高类权重 1，随后同样去均值+L2 归一化；两侧首尾空帧裁剪；无音符/无有效谱面帧拒绝。
4. **DTW**：`N×M` 全量动态规划（滚动两行 + 全方向回溯矩阵）；转移：对角 `(i-1,j-1)` 代价 `local`，垂直 `(i-1,j)` 与水平 `(i,j-1)` 代价 `local + 0.18`；边界初始化带跳过惩罚；局部代价与置信度：
   - 两侧 active：`dot = centeredCosine`，`cost = 1 - dot`，`confidence = clamp(0.5 + 0.5*dot, 0, 1)`；相同单音 cost≈0/conf≈1，不同单音 dot≈-0.09/cost≈1.09/conf≈0.45；
   - 谱面 rest vs 音频静音：cost 0.25 / conf 0.85；rest vs 有声 cost 0.7 / conf 0.3；谱面有声 vs 音频静音 cost 0.85 / conf 0.2。
   回溯聚合：同一音频帧可能对应多个谱面帧，取平均谱面帧索引与平均置信度；每帧输出点 `audioTimeSec = offset + (firstVoiced+ai)*frameSec + frameSec/2`、`scoreTimeSec = (scoreFirst+avgScoreIdx)*frameSec + frameSec/2`（clamp 0..scoreDuration）、`scoreTick = round(secToTick(...))`。
5. **结果判定**：`averageConfidence >= minConfidence` 才 `success:true`；低于阈值返回 `points:[]`、保留 `averageConfidence/minConfidence` 与中文错配 warning；音频/谱面有效时长比 >1.6 或 <0.6 给拉伸警告；匹配度接近阈值（< minConfidence+0.08）给“仅供预览参考”提示。
6. **上限与成本**：默认 `frameSec=0.1` 且音频/谱面有效时长均 ≤60s → 最多约 600×600 单元、FFT 600 帧量级；超过上限直接拒绝并提示截取较短片段。首切片明确只做整段↔整段对齐，不处理任意跳段、超长分窗口、移调演奏或实时流式输入。
7. **音频切片/降混**：`analyzeScoreFollowingAudioBuffer` 取 `offsetSec/durationSec` 后多声道平均并保持源时间轴（`offsetSec` 输出为实际切片起点）；`analyzeScoreFollowingPcm` 同样支持切片；不修改输入缓冲区或 `ScoreDocument`。
8. **时间映射**：`mapAudioTimeToScore` 二分查找区间并线性插值 scoreTime；早于首点/晚于末点 clamp 到首/末点；失败结果/空/NaN 返回 null。

### 3.3 UI（`ScoreFollowDialog` + `ScoreWorkspace`）

- 新增 `ScoreFollowDialog.tsx`：
  - `ScoreFollowDialogProps { score, scoreName, onApply, onClose, audioClipsOverride? }`；首切片仅列工程内 audio clips，`data-follow-clip-select` 显示 `名称（时长，工程起点）`；无片段显示 `data-follow-empty` 与禁用 select/开始按钮；
  - 运行前显示上限/不改工程提示；`run` 用 `clip.buffer ?? getAudioEngine().getBuffer(clip.filePath)`，缺失时报中文错误（`data-follow-error`）；不读网络/不写 projectStore 数据；
  - 结果卡导出 `ScoreFollowResultCard`：成功 `data-follow-status="ok"` 带 `data-follow-confidence`、标签（音频/谱面/平均置信/最低帧/帧数）、warnings、曲线 SVG `data-follow-curve`（320×140；x=音频时间、y=谱面时间，路径 `.score-follow-path` + 理想对角线 `.score-follow-ideal`）与最多约 9 行映射表 `data-follow-point-row[data-audio-time][data-score-time][data-score-tick][data-confidence]`；失败 `data-follow-status="failed"` 只显示匹配失败/原因，不显示曲线/点；
  - `buildFollowCurvePoints(result, width=320, height=140)` 纯函数下采样至 ≤~90 点并保证末点；
  - `data-follow-apply` 仅 success 时启用；点击调用 `onApply({ clipId, clipName, clipStartTime, clipOffsetSec, clipDuration, result })`；关闭对话框不应用。
- `ScoreWorkspace`：
  - 状态 `followOpen`、`followPreview`；工具栏按钮「音频跟随」`data-score-follow-open`，有预览时显示激活态与「清除跟随」`data-score-follow-clear`；meta 徽章 `data-score-follow-badge`；根节点 `data-score-follow-active`；切换当前 MIDI 片段/量化/速度/调性重置预览；
  - 跟随映射：仅在当前工程时间位于 `[clipStartTime-0.02, clipStartTime+clipDuration+0.03]` 时，计算 `audioSourceTime = clipOffsetSec + (currentTime - clipStartTime)`，经 `mapAudioTimeToScore` 得 `scoreTimeSec`，用显示谱面的 `ppq/tempoMap` 转 `scoreTick`；`displayCursorTick = followMapped.scoreTick ?? cursorTick` 驱动当前小节、播放光标、循环小节基准与自动纵向滚动（仍沿用现有播放/定位链路，不改工程时间线）；
  - 状态栏显示 `data-score-follow-position`（文本 `跟随 谱面 m:ss.xx`，带 `data-score-follow-score-time` 与 `data-score-follow-confidence`）；超出音频片段范围时回退普通光标，仍保留预览徽章；
  - 对话框挂在工作区根节点，应用后关闭；不写工程/不增撤销栈；关闭/清除仅恢复普通光标。
- 样式：`.score-follow-modal`、`.score-follow-options`、`.score-follow-result`、`.score-follow-curve*`、`.score-follow-points*`、`.score-follow-badge`、`.score-follow-position`。

### 3.4 测试与模块清单

- `src/score/__tests__/scoreFollowing.test.ts` 5 项：匹配 8 音合成旋律对齐/时间与 tick 映射；0.6s 慢速演奏 DTW 拉伸 + `offsetSec` 切片 + 自动首部静音裁剪；移调错配/静音/过短/白噪声/空谱面/超上限拒绝；立体声假 AudioBuffer 降混与非法输入；映射插值/clamp/失败输入 null。
- `src/components/score/__tests__/ScoreFollowDialog.test.tsx` 3 项：成功结果曲线/置信度/映射行/warnings、失败结果无曲线/中文提示、对话框片段选择/按钮禁用与空态。
- Electron（临时脚本，不提交）：新建工程导入匹配 MusicXML（`tmp/score/a5-follow.xml`，2 小节 8 四分音符 C4 D4 E4 G4 A4 G4 E4 C4）与合成 4s WAV（`tmp/score/a5-follow.wav`）→ 乐谱页打开对话框选择音频 → 对齐成功（平均置信 97%、最低帧 92%、曲线 + 9 映射点）→ 应用预览（徽章、位置 0:00.05）→ 播放约 1.1s 位置推进约 0.99s 到 0:01.04s → 暂停 → 清除跟随 → 回编排仍 2 轨（1 MIDI + 1 audio）；无 console error/warning；结果 `tmp/walkthrough/a5-follow-result.json`，截图 `watch-170..172`。
- 新：`src/score/scoreFollowing.ts`、`src/score/__tests__/scoreFollowing.test.ts`、`src/components/score/ScoreFollowDialog.tsx`、`src/components/score/__tests__/ScoreFollowDialog.test.tsx`
- 改：`src/components/score/ScoreWorkspace.tsx`、`src/styles/index.css`
- 临时验证（不提交）：`tmp/walkthrough/test-score-a5-follow.mjs`、`tmp/walkthrough/a5-follow-result.json`、`tmp/score/a5-follow.xml`、`tmp/score/a5-follow.wav`、截图 `watch-170..172`

## 4. 兼容性与风险

- 不修改工程 schema v8；不新增持久化字段；不引入 npm 依赖；不改 A1–A4 现有导出与播放链路行为；
- `applyCoachViewPatch` 的调号重拼仅作用于乐谱克隆，不会改变 MIDI 音高或工程 key；
- 双谱表仅按音高阈值分流展示，不等同于真实手部/声部识别，UI 文案明确“仅视图”；
- 慢练建议仅改循环区间与提示建议 BPM，不写工程 BPM；用户可随时清除循环/拒绝/重置；
- 音量/播放行为沿用现有 `playScoreClip`/`seekScoreClip`；建议操作不触及撤销栈；
- A5-1 首切片限制：只做整段音频↔整段谱面的离线 DTW，音频/谱面有效时长均 ≤60s，默认 0.1s 帧间隔；不支持任意跳段/重复展开（默认 `expandRepeats:false` 对齐可见谱面原始时间线）、移调演奏匹配、分窗口长曲、实时流式麦克风跟随；合成单声部样本已验证，真实人声/复音/复杂变速/噪声样本待补测；对齐结果仅驱动谱面光标预览，不写工程、不改音符/调性。
