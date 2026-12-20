# 设计文档：演奏台 B4 进阶能力（performance-deck-b4）

> 日期：2026-12-20
> 状态：**B4-1a 循环叠录首切片已完成（2026-12-20）**；**B4-1b1 Punch 区间替换首切片已完成（2026-12-20）**；**B4-1b2 Step 输入首切片已完成（2026-12-20）**；**B4-1b3 多 Take 保留/选择/丢弃首切片已完成（2026-12-20）**；**B4-2 CC/调制自动化首切片（CC7 音量 / CC10 声像，schema v9）已完成（2026-12-20）**；**B4-2b 自动化曲线编辑与平滑/量化首切片已完成（2026-12-20）**；**B4-2c 音频轨自动化手动编辑器首切片已完成（2026-12-20）**；**B4-2d 自动化草稿撤销/重做与清除轨自动化首切片已完成（2026-12-20）**；**B4-3 外部 MIDI Clock 同步/基础 MPE/外接控制器映射首切片已完成（2026-12-20，真实硬件人工验收后补）**；**B4-4 音源评估调研完成（2026-12-20，仅调研不集成）**
> 需求：[requirements.md](requirements.md)
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)
> 前序：[performance-deck 设计](../261219-performance-deck/design.md)

## 1. 架构与边界

```text
演奏台录制条（loopOnce 单遍｜loopOverdub 叠录｜普通录制）
        │
        ▼
PerformanceTakeRecorder（B1 扩展）
  · overdubLoopLengthSec → 事件保持绝对时间，stop() 生成 loopOverdub{loopLengthSec, passCount}
  · peek() 只读快照（循环边界监听当前已录事件）
        │
        ├─ 循环边界监听（PerformanceWorkspace）
        │     recorder.peek() → convertTakeToMidiNotes(loopPassIndices: 0..n-1, quantize:'off')
        │     → AudioEngine.schedulePreviewMidiNotes(track, notes, boundaryCtxTime) → 句柄集合，停止/卸载 stop()
        │
        └─ 手动停止 → PerformanceTake（内存草稿，含 loopOverdub 元数据）
                    │
                    ▼
              TakePreviewCard（B1 + B4 叠录层）
                · 逐遍层 chips：静音/恢复/全部恢复（仅本次预览/试听/接受范围）
                · 原始/量化试听、量化网格/强度、接受/Seed/重录/拒绝与 B1 共用
                    │
                    ▼
              convertTakeToMidiNotes（loopOverdub 分支）
                · 按事件 tSec 归属遍过滤 → 跨遍配对/踏板 → 折回循环时间线/循环末收尾/量化 → 音符
                    │ 用户接受
                    ▼
              acceptPerformanceTake（单次 commit/可撤销，写入普通 MIDI clip；clip 时长=循环长度）
```

原则：

- 调试/录制/预览不写工程；只有用户在预览卡点击接受才走 `acceptPerformanceTake` 单次提交/撤销；
- 叠录元数据只在内存 `PerformanceTake`，不写工程 schema v8、不持久化原始事件；
- 监听只走 master 预览总线，不改轨道/工程，停止即停；
- 录制事件时间仍由 AudioContext 锚点精确归一；监听调度抖动不影响录音数据。

## 2. B4-1a 循环叠录首切片设计

### 2.1 模型（`events.ts` / `recorder.ts`）

```ts
export interface PerformanceTakeLoopOverdub {
  loopLengthSec: number // clamp 0.05..600
  passCount: number     // clamp 1..64
}
export interface PerformanceTake {
  // ...B1 字段
  loopOverdub?: PerformanceTakeLoopOverdub
}
```

- `TakeRecorderStartOptions.overdubLoopLengthSec?: number`；
- `PerformanceTakeRecorder`：
  - `start` 规范化 `overdubLoopLengthSec`；
  - `peek()`：`buildTake(getElapsedSec(), false)` 返回当前事件副本快照，不停止/不清空；
  - `stop(durationSec?)`：`buildTake(duration, fixed)` 后清空状态；固定时长模式仍把事件夹到 fixed 时长（B1 单遍不变）；叠录时事件不截断、按绝对时长生成 `passCount`；
  - `cancel()`：清空 `overdubLoopLengthSec` 与状态；普通非叠录 `stop()` 不带 `loopOverdub`。

### 2.2 转换（`take.ts`）

- 新增选项 `loopPassIndices?: number[]` 与统计 `loopTruncated`；
- 叠录检测：`loopLength = clamp(take.loopOverdub.loopLengthSec, 0.05, 600)`；`passCount = clamp(round(passCount), 1, 64)`；
- 事件过滤：当 `loopPassIndices !== undefined` 时，遍历事件按 `pass = min(passCount-1, floor(max(0,tSec)/loopLength))` 过滤；`[]` 得到 0 事件；非叠录 Take 忽略该选项；
- 配对：按过滤后事件排序（同时间 noteOff→sustain→noteOn）并跨遍配对 noteOn/noteOff/ sustain/CC64；`endTime = max(take.durationSec, lastEventTime, loopLength)`，未抬手音符在 endTime 收尾；
- 折回：每个关闭音符（绝对 `startSec`/`endSec`）：
  1. `rawDuration = max(0, endSec - startSec)`；`duration = clamp(rawDuration, minDuration, min(maxDuration, loopLength))`；
  2. `wrappedStart = max(0, startSec) % loopLength`；若 `duration > loopLength - wrappedStart`：若余量 ≥ minDuration 则 `duration = 余量`，否则平移 `wrappedStart = max(0, loopLength - duration)`，`loopTruncated++`；
  3. `startSec = quantizeStart(wrappedStart, bpm, quantize, strength)`；若 `startSec >= loopLength - 1e-9` 则 `startSec = 0`；若量化后 `duration > loopLength - startSec`：余量 ≥ minDuration 则截断，否则 `startSec=0; duration=min(duration, loopLength)`，`loopTruncated++`；`duration = min(duration, loopLength)`；
  4. 生成 MidiNote（pitch/velocity 同 B1）；排序；警告“跨循环边界音符 N 个已在循环末收尾。”；
- `takeClipDuration(take, notes)` 对叠录返回 `max(0.25, min(600, loopLengthSec))`；接受 clip 时长=循环长度；非叠录保持原逻辑。

### 2.3 已录层监听（`AudioEngine.ts` / `PerformanceWorkspace.tsx`）

- `AudioEngine.schedulePreviewMidiNotes(track, notes, atCtxTime)`：
  - `ensureContext` / resume；创建临时 GainNode 接 master（或 destination）；`startAt = max(atCtxTime, currentTime+0.005)`；
  - 按 note 调度内置合成器/鼓组/采样器/SF2（与 `previewMidiNotes` 共用音源解析逻辑）；返回 `{ stop() }`：清除清理定时器，对 GainNode 淡出 15ms 后 40ms 断开；无音符返回空句柄；
  - `previewMidiNotes(track, notes)` 保持原签名，内部调用 `schedulePreviewMidiNotes(track, notes, currentTime+0.04)`。
- `PerformanceWorkspace`：
  - 状态：`loopOverdub`、`overdubMonitorLayers`；引用：`overdubTimerRef`、`overdubHandlesRef`、`overdubAnchorRef`、`overdubNextBoundaryRef`；`RecordSession` 增加 `overdub: boolean`；
  - `startOverdubMonitor(anchor, loopLength)`：先 `stopOverdubMonitorOutputs()`，设锚点/下一界 `n=1`，定时到 `boundaryCtx+5ms` 调 `scheduleOverdubMonitorPass()`；
  - `scheduleOverdubMonitorPass()`：若仍在叠录，`recorder.peek()` 快照，`loopPassIndices = [0..n-1]` + `quantize:'off'` 转换成循环时间线音符；选当前目标轨或 `previewTrackForPreset(session.preset)`；`schedulePreviewMidiNotes(track, notes, max(boundaryCtx, ctx.currentTime+0.005))` 入句柄列表，更新 `overdubMonitorLayers = n`；递归安排下一边界 `n+1`；
  - `stopOverdubMonitorOutputs(resetLayers=true)`：清 timer、stop 全部句柄、重置锚点/下一界/监听层数；在 `finishTakeRecording`、`cancelCountIn`、`beginTakeRecording` catch、卸载清理中调用；
  - 录制：有效循环校验对 `loopOnce || loopOverdub` 生效；`useOverdub = loopOverdub && validLoop`、`useLoop = (loopOnce || loopOverdub) && validLoop`；`recorder.start` 传 `overdubLoopLengthSec`；仅 `session.overdub` 不设 autoStop，改调 `startOverdubMonitor`；单遍路径保持原自动停止；
  - UI：循环区间单遍/循环叠录互斥、无效区间自动取消；录制状态 display `● 叠录中 · 第 N 遍 · x.xs`，`N = min(64, floor(elapsed/loopLength)+1)`，节点 `data-perf-record-pass` / `data-perf-overdub`；监听文本 `data-perf-overdub-monitor` “已录监听 N 层”；按钮 title 按叠录/普通区分。

### 2.4 预览卡（`TakePreviewCard.tsx`）

- 解析 `loopOverdub`（长度/遍数 clamp 同转换）；`mutedPasses` 随 `take.id` 重置；`activePassIndices = [0..passCount-1] 去掉 muted`；
- `originalResult` / `quantizedResult` 传入 `loopPassIndices: activePassIndices`；`passNoteCounts` 逐遍以 `loopPassIndices:[i]` 计算（当前量化/强度）；
- meta 增加 `data-take-overdub-meta` “循环叠录 · N 遍 · 循环长度 x.xxs · 参与 k/N 层”，统计增加 `循环末收尾 M 音`；根节点 `data-take-overdub` / `-passes` / `-length`；
- 叠录层区域 `data-take-layers`：标题 + 可选“全部恢复”`data-take-layers-restore`；层按钮 `data-take-layer[data-pass][data-muted]` 显示“第 N 遍 / x 音 / 参与|已静音”，点击 `togglePass`；`muted` 样式 `.take-overdub-layer.muted`；试听/接受/Seed 自动跟随有效层音符数；
- 接受仍由父级 `handleAcceptTake` 使用 `takeClipDuration` 返回循环长度→`acceptPerformanceTake` 单次 commit。

### 2.5 测试与模块清单

- 测试：`src/performance/__tests__/overdub.test.ts` 6 项（折回/跨边界截断/层过滤/量化回绕/Recorder 元数据+peek/cancel+普通 Take）；`TakePreviewCard.test.tsx` 新增叠录 SSR 1 项；全量 `pnpm test` **54 文件 / 259 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- 新：`src/performance/__tests__/overdub.test.ts`、`docs/specs/261220-performance-deck-b4/*`、`docs/discuss/20261220-演奏台B4-1循环叠录执行记录.md`
- 改：`src/performance/events.ts`、`src/performance/recorder.ts`、`src/performance/take.ts`、`src/audio/AudioEngine.ts`、`src/components/performance/PerformanceWorkspace.tsx`、`src/components/performance/TakePreviewCard.tsx`、`src/components/performance/__tests__/TakePreviewCard.test.tsx`、`src/styles/index.css`
- 临时验证（不提交）：`tmp/walkthrough/test-performance-b4.mjs`、`tmp/walkthrough/b4-result.json`、截图 `watch-180-b4-overdub-preview.png` / `watch-181-b4-overdub-accepted.png`

### 2.6 已知限制与风险

- 监听在 master 预览总线播放，不带目标轨效果/发送；音色按目标轨或预设解析，与实时/离线音源参数一致；
- 循环边界监听由 `setTimeout` 触发（边界 + 约 5ms 调度），存在毫秒级定时抖动；录音事件时间基于 AudioContext 锚点，不受监听抖动影响；
- 单 Take 最多 64 遍元数据；跨循环边界音符在循环末收尾而非跨遍延音；层静音仅作用于当前预览/试听/接受范围，原始 Take 事件与层计数保留；
- 不改工程 schema v8、不持久化 `loopOverdub`；B4-1a 未覆盖 punch/step/多 Take 并排持久化/CC/Clock/MPE。

## 3. B4-1b1 Punch 区间替换首切片设计（已完成 2026-12-20）

### 3.1 模型与纯函数

```ts
export interface PerformanceTakePunchRange { startTime: number; endTime: number }
export interface PerformanceTake { /* ...B1/B4-1a 字段 */ punchRange?: PerformanceTakePunchRange }
export interface PunchCleanupResult {
  clips: AnyClip[]
  removedNotes: number
  trimmedNotes: number
  removedClips: number
}
export function removeNotesInPunchRange(clips, trackId, range): PunchCleanupResult
```

- `punchRange` 为工程时间线秒区间，仅内存 Take 草稿（不写 schema v8）；`takeClipDuration` 对有效 Punch Take 返回 `max(0.25, min(600, end-start))`；
- `removeNotesInPunchRange`（`src/performance/punch.ts`）：
  - 无效/反向区间/空 trackId 返回 `[...clips]` 与 0 计数；
  - 仅处理 `isMidiClip(clip) && clip.trackId === trackId`；其他轨道片段/音频 clip 原样保留；
  - 对每个音符以 `absStart = clip.startTime + note.startSec`、`absEnd = absStart + note.durationSec` 判断：
    - `absEnd <= rangeStart + EPS || absStart >= rangeEnd - EPS` → 保留；
    - 相交：左侧跨界保留 `[absStart, min(absEnd, rangeStart))`（`durationSec >= 0.01` 才保留，`startSec` 保持）；右侧跨界保留 `[max(absStart, rangeEnd), absEnd)`（`startSec = rightStart - clip.startTime`，`durationSec >= 0.01` 才保留；若同时有左段则右段新 `genId('note')`）；同时跨两端自然拆为左/右两段；每条跨界原音符计一次 `trimmedNotes`；
    - 完全落在区间内或被裁剪后不足最小残片 → `removedNotes++`；
  - 原 clip 有音符而清理后为空 → 不放入输出并 `removedClips++`；其余已改动 clip 返回 `{...clip, notes: kept}`；不修改输入对象。

### 3.2 store 接受流程（`projectStore.acceptPerformanceTake`）

- 输入新增 `punchRange?: { startTime, endTime } | null`；返回新增可选 `punch` 清理统计；
- 规范化有效区间（`start>=0, end>start+1e-6`）；`clipStart = punchRange.startTime`；若 `input.startTime` 与 `clipStart` 有差异，干净音符 `startSec += safeStart - clipStart` 对齐到新 clip 起点；
- 新 clip 时长 `max(0.25, safeDuration, maxEnd, punchLength)`；
- `cleared = removeNotesInPunchRange(state.project.clips, trackId, punchRange)`；`updateProject('acceptPerformanceTake', p => ({...p, tracks: newTrack ? [...p.tracks,newTrack] : p.tracks, clips: [...cleared.clips, clip]}))`，单次 commit/撤销；无 punchRange 时 `[...p.clips, clip]` 保持 B1；
- 不持久化 `punchRange`；不删除轨道/媒体；撤销可恢复旧音符与 clip 列表。

### 3.3 演奏台 UI（`PerformanceWorkspace`）

- 状态 `punchEnabled`；`RecordSession.punch: boolean`；录制条复选框 `data-perf-punch`「区间替换（Punch）」：
  - 复用循环起止输入作为区间（hover title 说明）；`disabled = recordControlsLocked || !validLoopRange || !idleRecordTarget.trackId`；
  - 与 `loopOnce`/`loopOverdub` 互斥（任一勾选取消其他两者）；`handleTargetChange` 切到非 `track:` 目标时取消 Punch；清除循环/无效区间自动取消；
- `startTakeRecording`：校验有效循环与已有 MIDI 轨目标（无 trackId 报中文错误）；`usePunch = punchEnabled && validLoop`；`useLoop = (loopOnce || loopOverdub || punchEnabled) && validLoop`；从 `loopStart` 开始、`loopLength = loopEnd - loopStart`；`session.punch = usePunch`；
- `beginTakeRecording`：Punch 复用单遍自动停止路径（`session.loopLength !== null && !session.overdub`）在区间终点自动停止，不进入叠录监听；`recorder.stop(forcedDurationSec)` 夹到区间时长；
- `finishTakeRecording`：捕获结束中的 session；若 `punch && loopLength !== null` 给 Take 追加 `punchRange = { startTime: session.startTime, endTime: session.startTime + session.loopLength }`；
- 录制状态显示“● Punch 录制中 · x.xs”，`data-perf-punch="true"`；
- `handleAcceptTake` 传 `punchRange: take.punchRange ?? null`；`AcceptedInfo` 记录 punch 区间/清理数；状态条显示“· 已替换区间 x.xx–y.yys（清理 N 音[，裁剪 M 音]）”。

### 3.4 预览卡（`TakePreviewCard`）

- 解析 `take.punchRange`（有效 `end>start`）；根节点 `data-take-punch` / `data-take-punch-start` / `data-take-punch-end`；
- 徽标“Punch 预览”；meta 增加 `data-take-punch-meta`：“区间替换（Punch）：接受时将替换目标轨 x.xxs–y.yys 区间内音符（区间外保留，单次提交可撤销）”；
- 接受按钮文案“接受并替换区间（N 音）”，title 对应替换区间；空 Take 仍禁用；试听/量化/Seed/重录/拒绝与 B1 一致；CSS `[data-take-punch='true']` 橙色调徽标/提示。

### 3.5 测试与模块清单

- `src/performance/__tests__/punch.test.ts` 4 项：完整/跨界/拆分清理与输入不变；非零 clip offset/空 clip 移除/其他轨保留；无效区间/空 trackId；Punch `takeClipDuration`；
- `performanceTake.test.ts` 新增 Punch 单次提交与 undo/redo 1 项；`TakePreviewCard.test.tsx` 新增 Punch SSR 1 项；全量 `pnpm test` **55 文件 / 265 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- 新：`src/performance/punch.ts`、`src/performance/__tests__/punch.test.ts`、`docs/discuss/20261220-演奏台B4-1b-Punch区间替换执行记录.md`
- 改：`src/performance/events.ts`、`src/performance/take.ts`、`src/state/projectStore.ts`、`src/state/__tests__/performanceTake.test.ts`、`src/components/performance/PerformanceWorkspace.tsx`、`src/components/performance/TakePreviewCard.tsx`、`src/components/performance/__tests__/TakePreviewCard.test.tsx`、`src/styles/index.css`
- 临时验证（不提交）：`tmp/walkthrough/test-performance-b4-punch.mjs`、`tmp/walkthrough/b4-punch-result.json`、截图 `watch-182-b4-punch-preview.png` / `watch-183-b4-punch-accepted.png`。

### 3.6 已知限制与风险

- Punch 首切片复用循环起止输入，不另设独立 punch 字段；要求已有 MIDI 轨目标（临时预设无 trackId 时 disabled）；
- 接受时旧 clip 保留原片段边界，只在音符层移除/裁剪区间内内容，不把旧 clip 切成两段可视片段；新旧 clip 在区间上可能重叠展示；区间跨多个 clip 时逐一清理，变空的 clip 移除；
- 空 Take 不能接受（不会用空录制清除旧区间）；`punchRange` 仅内存元数据，不写工程 schema；新 clip 名称沿用 Take 预设名，不修改已有 clip 名；
- 只在单次 commit 内完成替换，撤销一次即恢复旧 clip/音符；不涉及磁盘媒体删除。

## 4. B4-1b2 Step 输入首切片设计（已完成 2026-12-20）

### 4.1 纯 TS 控制器（`src/performance/stepInput.ts`）

```ts
export type StepGrid = '1/4' | '1/8' | '1/16'
export interface StepInputConfig { tempo: number; stepGrid: StepGrid; noteGrid: StepGrid; velocity: number }
export interface StepInputSnapshot {
  tempo; stepGrid; noteGrid; velocity; stepSec; noteDurationSec;
  cursorSec; stepIndex; stepNumber; eventCount; noteCount; pendingCount; pendingPitches; durationSec
}
export function stepGridSeconds(grid: StepGrid, tempo: number): number
export class StepInputController implements RoutedPerformanceSink {
  setConfig(patch: Partial<StepInputConfig>): StepInputSnapshot
  noteOn(event: RoutedNoteOn): void
  noteOff(event: RoutedNoteOff): void
  oneShot(event: RoutedOneShot): void
  sustain(down: boolean): void
  skipStep(): boolean
  clearPending(): boolean
  undoStep(): boolean
  clear(): void
  getEvents(): PerformanceEvent[]
  getSnapshot(): StepInputSnapshot
  subscribe(listener: () => void): () => void
  buildTake(input: BuildStepTakeInput): PerformanceTake | null
}
```

- `stepGridSeconds`：`beat = 60 / clamp(tempo,20,300)`（非法 tempo 回退 120），1/4=beat、1/8=beat/2、1/16=beat/4；
- `PendingStepNote { key, source, pointerId, pitch, released }`：`noteOn` 以 `source|pointerId|pitch` 去重加入；`noteOff` 匹配最后未释放项并标记 `released`；当 pending 全部释放时 `commitChord()`；
- `commitChord()`：pending 按 pitch 去重排序；每音生成 `source:'step'`、固定 `velocity=config.velocity` 的 noteOn/noteOff 事件对（`pointerId=step:<stepsAdvanced>:<idx>:<source>`），起点 `startSec=round3(cursorSec)`、时值 `noteDurationSec`；group 记录 `{ stepIndex, startSec, events }`；`cursorSec += stepSec`、`stepsAdvanced++`、pending 清空、emit；
- `oneShot`：仅 pending 为空时立即把该音作为一步提交；有按住和弦时忽略避免抢占；`sustain` 忽略；
- `skipStep()`：pending 非空返回 false；否则 `cursorSec += stepSec`、`stepsAdvanced++`、emit；
- `undoStep()`：pending 非空先取消 pending 和弦返回 true；否则弹最后 group，`cursorSec = group.startSec`、`stepsAdvanced = group.stepIndex`、emit；无 group 时 emit 后返回 false；
- `clearPending()` / `clear()`：分别清未提交和弦 / 全清事件、pending、cursor、steps；
- `buildTake`：空草稿返回 null；否则返回克隆事件 `PerformanceTake`（目标轨/预设、tempo/timeSig、startTime、createdAtSec、`durationSec=max(0.01, round3(max(cursorSec, 最后事件 tSec)))`），进入 B1 转换/预览/接受；
- 显式 `cursorSec` 独立于 `stepIndex`：中途改 tempo/网格时当前 cursor 秒数保持，只影响后续 step/时值。

### 4.2 演奏台接入（`PerformanceWorkspace`）

- 状态 `stepMode/stepGrid/stepNoteGrid/stepVelocity/stepSnapshot`；refs `stepInputRef`、`stepTakeIdRef`；订阅效果 `stepInput.subscribe` + 配置同步效果 `setConfig({tempo: projectTempo, stepGrid, noteGrid: stepNoteGrid, velocity: stepVelocity})`；
- 事件出口：`useEffect(() => { liveInputRouter.setEventSink(stepMode ? stepInput : recorder); return () => setEventSink(null) }, [recorder, stepInput, stepMode])`；原订阅效果只保留订阅/刷新/voice 定时器；开启/关闭 Step 模式前 `allNotesOff`，关闭时 `stepInput.clearPending()+clearLatchedTracking()`；
- 录制条「Step 输入」`data-perf-step-toggle` 禁用条件 `recordControlsLocked || take !== null`；开启时普通录制按钮 disabled + title 提示；
- Step 控制条 `data-perf-step-bar`：步长/时值 select（`STEP_GRID_OPTIONS`）、力度 number 1..127、状态 `data-perf-step-status[data-step-index][data-step-cursor][data-step-notes][data-step-pending]`、按钮回退/休止跳过/清除/生成 Take 预览（禁用条件）、提示文案；
- `handleStepToTake`：从 Router 取目标/预设，目标 track 仅当存在有效 MIDI 轨；项目 tempo/timeSig；`startTime=currentTime`；`stepInput.buildTake` 后用 `stepTakeIdRef` 标记并 `setTake` 打开现有预览卡；
- `handleAcceptTake`：若 `stepTakeIdRef.current === take.id`，commit 后 `stepInput.clear()`、清 id；`handleRejectTake`：仅清 id 保留草稿；`handleRetake`：若来自 Step 则清草稿/id 并关闭预览、不启动实时录制；
- CSS `.perf-step-bar/.perf-step-title/.perf-step-status/.perf-step-hint`。

### 4.3 测试与模块清单

- `src/performance/__tests__/stepInput.test.ts` 5 项：网格/配置 clamp；单音提交/重复忽略/和弦全松提交/固定力度/source/订阅；同音高去重/oneShot/skip/undo/clear；buildTake 空/两音与 B1 转换；中途改 tempo/网格 cursor 保持；全量 `pnpm test` **56 文件 / 270 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- 新：`src/performance/stepInput.ts`、`src/performance/__tests__/stepInput.test.ts`、`docs/discuss/20261220-演奏台B4-1b-Step输入执行记录.md`
- 改：`src/components/performance/PerformanceWorkspace.tsx`、`src/styles/index.css`
- 临时验证（不提交）：`tmp/walkthrough/test-performance-b4-step.mjs`、`tmp/walkthrough/b4-step-result.json`、截图 `watch-184-b4-step-preview.png` / `watch-185-b4-step-accepted.png`。

### 4.4 已知限制与风险

- 固定力度不使用路由力度曲线/触压力度（八度/移调仍走 InputRouter）；一步一个和弦（同音高去重），不支持逐步不同时值/附点/连音/滑音/可视化步进网格；
- 休止仅通过“休止/跳过”推进；回退到最后一提交步起点会吞掉其后跳过的休止步；改网格/tempo 不影响已提交事件时间，只影响后续步；
- Step 草稿仅内存不持久化；接受后清空草稿，拒绝保留草稿，重录清空草稿并停留 Step 模式；不写工程 schema，不接受时不触达工程。

## 5. B4-1b3 多 Take 保留/选择/丢弃首切片设计（已完成 2026-12-20）

### 5.1 纯函数 Take 列表（`src/performance/takeLibrary.ts`）

```ts
export const MAX_RETAINED_TAKES = 8
export type RetainedTakeKind = 'take' | 'overdub' | 'punch' | 'step'
export interface RetainedTakeEntry {
  id: string; kind: RetainedTakeKind; label: string; presetName: string;
  noteCount: number; durationSec: number; createdAtSec: number; take: PerformanceTake
}
export function isStepTake(take: PerformanceTake): boolean
export function takeKind(take: PerformanceTake): RetainedTakeKind
export function takeKindLabel(take: PerformanceTake): string
export function summarizeTakeForLibrary(take: PerformanceTake): RetainedTakeEntry
export function addRetainedTake(list, take, max?): RetainedTakeEntry[]
export function removeRetainedTake(list, id): RetainedTakeEntry[]
export function selectRetainedTake(list, id, activeTake, max?): { nextList; selected } | null
```

- `isStepTake`：events 非空且全部 `source==='step'`；
- `takeKind`：有效 `punchRange`→punch、有效 `loopOverdub`→overdub、step→step、否则 take；`takeKindLabel`：`Take` / `叠录×N`（passCount clamp 1..64）/ `Punch` / `Step`；
- `summarizeTakeForLibrary`：未量化 `convertTakeToMidiNotes` 得 noteCount、`takeClipDuration` 得接受可见时长，`presetName = take.preset.name || 'Take'`；纯函数；
- `addRetainedTake`：同 id 去重，超上限保留最近 max 项；`removeRetainedTake` 过滤；
- `selectRetainedTake`：选中项从列表移除返回；若存在与选中不同的 `activeTake` 则 `addRetainedTake` 追加进 `nextList`，实现预览↔列表交换/替换；找不到返回 null。

### 5.2 预览卡与演奏台 UI

- `TakePreviewCard` 新增可选 `onPark?: () => void`：传入时操作区渲染「保留待选」`data-take-park`（`disabled = submitting || notes.length===0`），title 说明仅内存草稿/不写工程；未传时不渲染（既有行为/测试不变）；
- `PerformanceWorkspace`：
  - 状态 `retainedTakes: RetainedTakeEntry[]`（仅内存、不持久化）；
  - `handleParkTake`：`setRetainedTakes(prev => addRetainedTake(prev, take))`；若活跃 Take 来自 Step 则清 `stepTakeIdRef` 与 Step 草稿；`setTake(null)` 关闭预览并清 `seedNotice/recordError`；
  - `handleSelectRetainedTake(id)`：`selectRetainedTake(retainedTakes, id, take)` 获取 `nextList/selected`；若活跃 Take 来自 Step 清空 Step 草稿；更新列表，`setTake(selected.take)`，`stepTakeIdRef = isStepTake(selected.take) ? selected.take.id : null`，清 notice/error；
  - `handleDeleteRetainedTake` / `handleClearRetainedTakes`：只改内存列表；
  - `handleStepToTake` 生成按钮在 `take !== null` 时禁用，避免覆盖活跃预览；
  - 接受/拒绝/重录仅作用于当前活跃 `take`：接受仍单次 `acceptPerformanceTake`；其他保留项留在列表可稍后载入接受/删除；拒绝/重录不影响列表；
  - 保留列表条 `data-perf-takes-bar`（仅非空显示）：标题“保留 Take（N/8）”；每条 `data-perf-retained-take[data-take-id][data-kind][data-note-count]` 内主按钮 `data-perf-retained-select`（类型标签/预设名/`N 音 · x.xxs`）与删除按钮 `data-perf-retained-delete`「×」；底部 `data-perf-takes-clear`「清空保留」；
  - CSS `.perf-takes-bar`、`.perf-takes-title`、`.perf-retained-take`、`.perf-retained-select`、`.perf-retained-kind`、`.perf-retained-delete`。

### 5.3 测试与模块清单

- `src/performance/__tests__/takeLibrary.test.ts` 2 项：普通/叠录×2/Punch/Step 摘要（kind/label/noteCount/时长/时长=循环/Punch区间）；去重/上限丢最旧/删除/选择无活跃/有活跃交换/同 id 不重复回列表/缺失 id null；
- `TakePreviewCard.test.tsx` 新增 1 项：不传 `onPark` 无 `data-take-park`，传入后渲染「保留待选」；全量 `pnpm test` **57 文件 / 273 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- 新：`src/performance/takeLibrary.ts`、`src/performance/__tests__/takeLibrary.test.ts`、`docs/discuss/20261220-演奏台B4-1b3-多Take保留执行记录.md`
- 改：`src/components/performance/TakePreviewCard.tsx`、`src/components/performance/PerformanceWorkspace.tsx`、`src/components/performance/__tests__/TakePreviewCard.test.tsx`、`src/styles/index.css`
- 临时验证（不提交）：`tmp/walkthrough/test-performance-b4-takes.mjs`、`tmp/walkthrough/b4-takes-result.json`、截图 `watch-186-b4-takes-list.png` / `watch-187-b4-takes-swap.png` / `watch-188-b4-takes-accepted.png`。

### 5.4 已知限制与风险

- 多 Take 列表仅当前演奏页内存会话，不持久化/不跨刷新；最多 8 条，超出丢最旧；列表摘要音符数为未量化原始转换，预览卡量化后数量可能略有差异；
- 不支持跨 Take 自动合并/叠加到同一 clip（可使用循环叠录层静音组合或分别接受为多个 clip）；重录仍丢弃当前活跃 Take，需保留先点「保留待选」；
- 若在 Step 模式载入/接受保留的 Step Take，与当前 Step 草稿共用 `stepTakeIdRef`，首切片不并行维护多个 Step 草稿；不写工程 schema/不新增依赖。

## 6. B4-2 CC/调制自动化首切片设计（CC7 音量 / CC10 声像，已完成 2026-12-20）

### 6.1 模型、白名单与共享调度（`Clip.ts`、`automation.ts`）

```ts
export type TrackAutomationParameter = 'volume' | 'pan'
export interface TrackAutomationPoint { timeSec: number; value: number } // value 0..1
export interface TrackAutomationLane { parameter: TrackAutomationParameter; points: TrackAutomationPoint[] }
export interface AudioTrack { /* ... */ automation?: TrackAutomationLane[] }

export const CC_VOLUME = 7
export const CC_PAN = 10
export function mapMidiCcToAutomation(controller: number, ccValue: number): { parameter; value } | null
export function automationValueToMidiCc(parameter: TrackAutomationParameter, value: number): number
export function normalizeTrackAutomation(lanes: TrackAutomationLane[] | null | undefined): TrackAutomationLane[]
export function automationLaneValueAt(lane: TrackAutomationLane | null | undefined, timeSec: number): number | null
export function evaluateTrackAutomationAt(lanes, timeSec, baseGain, basePan): { gain: number; pan: number }
export function scheduleTrackAutomationOnParams(
  gainParam, panParam, lanes, baseGain, basePan, from, to, ctxStart
): boolean
```

- 白名单首切片：CC7 → `{parameter:'volume', value: cc/127}`；CC10 → `{parameter:'pan', value: cc<=64 ? cc/128 : 0.5+(cc-64)/126}`（CC64 精确 0.5，两端 0/127→0/1，分段映射使各整数 CC 往返显示一致）；其他 CC/无效值返回 `null`，CC1/Pitch Bend/Aftertouch 由上层安全忽略并计数；
- 回放映射：volume 为 `baseGain * value`（增益乘数，0 静音，1 保持原增益）；pan 为 `clamp(value*2-1,-1,1)`（覆盖静态 pan）；无 lane 时保持静态值；
- 规范化：丢弃非法参数/点、`timeSec>=0`、value clamp 0..1、按时间排序、同时间保留最后值、输出固定 `volume→pan` 顺序、丢弃空 lane；
- 插值：区间外取首/末值；区间内相邻点线性插值；不额外平滑/量化；
- `scheduleTrackAutomationOnParams`：窗口起点 `setValueAtTime`，窗口内所有点 `linearRampToValueAtTime`（`ctxStart + (timeSec-from)`），窗口末 ramp 到末端值；无 lane/无效窗口返回 `false`；`AudioEngine.scheduleWindow` 与 `Bounce.bounceProject` 共用该函数，入参分别为 `computeTrackGain(track, tracks)`/`track.pan` 与离线轨道图。

### 6.2 显式 schema v9 迁移（`schema.ts`）

- `PROJECT_SCHEMA_VERSION = 9`；旧 v8→v9 为显式迁移：`migrateV8ToV9(p)` 写 `version:9`，各轨 `automation` 经 `normalizeTrackAutomation` 清洗，空则不写字段；
- `PersistedTrack.automation?` 为唯一新增持久化字段；`toPersisted` 规范化非空写入、空省略；`fromPersisted` 迁移链 v1→…→v8→v9 后读取轨道 automation（空→`undefined`），旧 v8 工程无隐藏字段、静态参数/音符/播放行为不变；
- 接受撤销通过 store 历史快照恢复旧 automation，不写磁盘媒体。

### 6.3 自动化事件路由与录制器（`events.ts`、`inputRouter.ts`、`midiInput.ts`、`automationRecorder.ts`）

```ts
export interface RoutedAutomationEvent { source: PerformanceSource; parameter: TrackAutomationParameter; value: number }
export interface RoutedAutomationSink { automation(event: RoutedAutomationEvent): void; ignored?(reason: string): void }
export interface PerformanceAutomationTake {
  id; targetTrackId; preset; startTime; durationSec; tempo; timeSig;
  lanes: TrackAutomationLane[]; pointCount; eventCount; ignoredCount; createdAtSec
}
export const AUTOMATION_MIN_POINT_INTERVAL_SEC = 0.02
export class PerformanceAutomationRecorder implements RoutedAutomationSink { /* ... */ }
```

- `InputRouter` 新增 `setAutomationSink`、`emitAutomation(parameter,value,source='touch')`、`handleControlChange(controller,value)`、`notifyAutomationIgnored(reason)`；CC7/CC10 映射为 `midi` 事件，其他 CC 调用 `ignored('CC<n>')`；原 `setEventSink`/Take 录制不变；
- `MidiInputService` 的 `MidiRouterLike` 增加可选 `handleControlChange`/`notifyAutomationIgnored`；CC7/CC10 更新 `lastMessage` 不再计入 `ignoredCount`，CC1/其他 CC/Pitch Bend/Aftertouch 通知自动化忽略（保留既有显示/实时弯音/延音）；
- `PerformanceAutomationRecorder`：`start(options, anchorClock?)` 记录目标 MIDI 轨/预设/tempo/timeSig/`startTime`；`record(event)`/`automation(event)`/`recordMidiCc(controller,value)` 记录相对时钟秒并 clamp；不支持事件 `ignoredCount++`；`stop(durationSec?)` 用 `buildAutomationLanesFromEvents` 输出绝对工程时间 lanes（点时间 = `startTime + 相对秒`，round 毫秒），固定时长模式 clamp 事件时间；同参数 `20ms` 内合并保留最新值并推进时间；`cancel()` 清空；
- `eventCount` 为接受的有效自动化事件数（含被合并的），`pointCount` 为合并后的点数。

### 6.4 Store 接受动作与对话框（`projectStore.ts`、`AutomationDialog.tsx`）

- `acceptTrackAutomation({trackId,lanes,label?}) => {ok,pointCount}`：仅存在的 MIDI 轨；规范化 lanes 非空；一次 `updateProject('acceptTrackAutomation', ...)` 替换该轨 automation（深拷贝点、单次 commit/撤销/重做），不改静态 `track.gain`/`track.pan`；失败不提交；
- `AutomationDialog`：
  - `data-auto-summary` 摘要；`draft.ignoredCount>0` 显示 `data-auto-ignored-notice`；无点显示 `data-auto-empty` 并禁用试听/接受；
  - lane `data-auto-lane[data-param][data-enabled][data-point-count]` 显示音量（CC7）/声像（CC10）、`data-auto-lane-enabled` 整 lane 忽略/恢复（`effectiveLanes` 过滤忽略与空 lane）；点行 `data-auto-point-row[data-param][data-index][data-time][data-value]` 含 `data-auto-point-value` 数字输入（0..127 → 经 `mapMidiCcToAutomation` 回写归一化值）与 `data-auto-point-delete`；
  - 试听 `data-auto-audition`：仅在目标轨存在且有 clips 时，用 `{...targetTrack, muted:false, solo:false, automation:effectiveLanes}` 临时克隆与目标轨 clips 调 `AudioEngine.playRange([previewTrack], trackClips, startSec, endSec, {tempoBpm: draft.tempo, timeSig: draft.timeSig})`，播放跨度 `max(0.5, min(30, draft.durationSec||1))`；不改工程；关闭/卸载/停止时 `engine.stop()` 并清定时器；无片段/无轨设错误；
  - 接受 `data-auto-accept` 传有效 lanes 给 `onAccept`，失败显示 `data-auto-error`；关闭/放弃不改工程；CSS `.automation-modal/.automation-lanes/.automation-lane*/.automation-point-*`。

### 6.5 演奏台自动化条（`PerformanceWorkspace.tsx`）

- 状态：`autoRecording/autoDraft/autoElapsed/autoVolume(127)/autoPan(64)/autoError/autoNotice`；`automationRecorderRef`（默认 `performance.now` 时钟）；`useEffect` 挂 `liveInputRouter.setAutomationSink(automationRecorder)`、卸载清空并 `cancel()`；卸载试听停止由 `AutomationDialog` 负责；
- 常显 `data-perf-automation-bar`：
  - `data-perf-auto-record` 按钮（`● 录制自动化`/`■ 停止自动化`，禁用于无已有 MIDI 轨目标、非 idle 录制状态、Take 预览、Step 模式、草稿打开）；录制时锁定目标轨选择/Step 开关/普通录制按钮；
  - `data-perf-auto-volume` 0..127、`data-perf-auto-pan` 0..127 滑杆 → `handleAutoSlider(7/10)` 更新本地值并调 `liveInputRouter.handleControlChange`（与外部 MIDI CC7/CC10 同路径）；
  - `data-perf-auto-status[data-auto-recording][data-auto-events][data-auto-ignored]` 显示“● 自动化录制中 · x.xs · 事件 N[ · 忽略 M]”或提示/接受通知；`data-perf-auto-error` 错误；
- `startAutomationRecording` 需 Router 目标为已有 MIDI 轨且非冲突状态，记录当前播放头为 `startTime`；`finishAutomationRecording` `stop()` 后 `setAutoDraft` 打开对话框；接受调 `acceptTrackAutomation`，成功后关闭并显示“已写入轨自动化：N 点（音量 CC7 / 声像 CC10）→ 轨名”；关闭对话框仅清草稿/错误；
- CSS `.perf-automation-bar/.perf-automation-title/.perf-auto-slider/.perf-automation-status`。

### 6.6 测试与模块清单

- 测试：`src/audio/__tests__/automation.test.ts` 4 项（CC7/CC10 映射与白名单/显示往返；规范化；插值/gain-pan 评估；共享调度窗口与无自动化）；`src/performance/__tests__/automationRecorder.test.ts` 3 项（绝对时间/clamp/事件忽略计数；20ms 合并与固定时长；稀疏构建/去重/cancel/CC 显示）；`AutomationDialog.test.tsx` 2 项 SSR；`automationState.test.ts` 2 项（单次 commit/undo/redo/schema v9 往返/静态参数不变；拒绝无效输入）；更新 `schema.test.ts` v9 迁移/往返 1 项、`inputRouter.test.ts` 转发/忽略 1 项、`midiInput.test.ts` 白名单断言；全量 `pnpm test` **61 文件 / 286 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- 新：`src/audio/automation.ts`、`src/performance/automationRecorder.ts`、`src/components/performance/AutomationDialog.tsx`、对应测试、`docs/discuss/20261220-演奏台B4-2-CC自动化执行记录.md`
- 改：`src/audio/Clip.ts`、`src/audio/AudioEngine.ts`、`src/audio/Bounce.ts`、`src/project/schema.ts`、`src/project/__tests__/schema.test.ts`、`src/performance/events.ts`、`src/performance/inputRouter.ts`、`src/performance/midiInput.ts`、`src/performance/__tests__/inputRouter.test.ts`、`src/performance/__tests__/midiInput.test.ts`、`src/state/projectStore.ts`、`src/components/performance/PerformanceWorkspace.tsx`、`src/styles/index.css`
- 临时验证（不提交）：`tmp/walkthrough/test-performance-b4-automation.mjs`、`tmp/walkthrough/b4-automation-result.json`、`tmp/walkthrough/b4-automation-save/project.json`、截图 `watch-189-b4-automation-dialog.png` / `watch-190-b4-automation-audition.png` / `watch-191-b4-automation-accepted.png`。

### 6.7 已知限制与风险

- 录制入口仍只在演奏台 MIDI 轨；B4-2c 已通过轨道头 AUTO 手动编辑器支持音频轨/MIDI 轨任意轨道编辑音量/声像自动化与音频轨接受；CC1 调制/Pitch Bend/Aftertouch 已识别但安全忽略/计数，不写工程；录制做 20ms 点合并 + 线性插值；B4-2b 已为草稿对话框补图形曲线/点击加点/拖动圆点/草稿级平滑与网格量化（见 6.8），播放/导出仍保持线性插值，不引入平滑滤波后处理；
- 接受为整轨替换已有 automation（非追加合并）；接受前无工程写入、静态 gain/pan 保留；试听仅目标轨临时克隆，目标轨无片段时提示不可试听但可接受；
- 共享函数保证实时/离线映射一致；真实 USB MIDI CC 硬件人工验收仍待有设备后补；`automation` 仅存于工程数据（schema v9），不存原始 CC 流/采样事件。

### 6.8 B4-2b 自动化曲线编辑与平滑/量化首切片（已完成 2026-12-20）

> 独立 spec：[261220-automation-curve/design.md](../261220-automation-curve/design.md)；执行记录：[B4-2b 自动化曲线编辑与平滑量化执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)。

- 纯函数 `automation.ts`：`AutomationGrid`/`AUTOMATION_GRID_OPTIONS`/`automationGridSeconds`（off null、1/4/1/8/1/16、tempo clamp 20..300/非法 120）；`addAutomationPoint/updateAutomationPoint/deleteAutomationPoint`（保持 lane 顺序/允许空 lane、同时间保留新点、非法忽略、不改输入）；`quantizeAutomationLanes`（网格倍数 round/同格合并保留最后/无效网格返回规范副本）；`smoothAutomationLanes`（内部点邻点均值混合、首末不变、strength 0..1 默认 0.5、passes 1..8、<3 点不变、不改输入）；
- `AutomationDialog.tsx`：每 lane SVG `data-auto-curve[data-param][data-curve-start][data-curve-end]`（背景 rect 点击按窗口比例添加点、5×5 网格、`data-auto-curve-line` 区间外保持延伸、`data-auto-curve-point` 圆点 pointer capture 拖动并限制相邻点 ±0.02s）、`data-auto-add-point`「＋点」中点添加；工具栏 `data-auto-tools`（`data-auto-quantize-grid`/`data-auto-quantize`、`data-auto-smooth-strength` 25/50/75%/`data-auto-smooth`、`data-auto-edit-notice`）；点行 CC 输入/删除接纯函数 helpers；忽略/试听/接受/空状态保持；仅内存草稿不写工程；CSS `.automation-tools/.automation-edit-notice/.automation-add-point-btn/.automation-curve*`；
- 测试：`automation.test.ts` 4→8 项、`AutomationDialog.test.tsx` 2 项 SSR 更新；全量 **64 文件 / 302 项通过**、typecheck/build 通过；Electron 实测录制 7 点→点击加第 5 点（约 0.71s/CC104）→拖动第 2 点降值（约 CC46）→平滑 75%→量化 1/8 全部时间落 0.25 倍数→声像＋点/删点→接受 5 点，无日志/基准未触碰；结果 `tmp/walkthrough/b4-automation-curve-result.json`（`ok:true`），截图 `watch-195..197`；
- 限制：不支持曲线缩放/平移/撤销栈，量化/平滑是草稿级不可逆（放弃草稿整体丢弃），仍仅 MIDI 轨自动化 UI；不改 schema/调度/导出/依赖。

### 6.9 B4-2c 音频轨自动化手动编辑器首切片（已完成 2026-12-20）

> 独立 spec：[261220-track-automation/design.md](../261220-track-automation/design.md)；执行记录：[B4-2c 音频轨自动化编辑器执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)。

- 背景：schema v9 `AudioTrack.automation?` 与 `AudioEngine`/`Bounce` 的 `scheduleTrackAutomationOnParams` 本就按轨道通用（音频/MIDI 轨均调度 gain/panner 自动化），B4-2 仅录制入口与 accept 限制 MIDI 轨；
- Store：`acceptTrackAutomation` 放宽为任意已存在轨道（`id===trackId`，不再限 MIDI），其余规范化/非空有效/单次 commit/撤销重做/静态 gain·pan 不变/空无效返回失败保持；schema 保持 v9；
- `TrackAutomationHost.tsx`（App 挂载）：监听 `mondo:openTrackAutomation` 事件；按 `trackId` 读取轨道/clips/tempo/timeSig，`ensureEditableLanes` 将现有 automation 规范化为 volume/pan 两条 lane（已有深拷贝、缺失空 lane），`presetForTrack` 构造只读预设，合成 `draft{startTime:0,durationSec:max(2,trackEnd,lastPoint+0.5),tempo,timeSig,lanes,pointCount,eventCount,ignoredCount:0}`；渲染 `<AutomationDialog key={track.id} mode="track" ...>`；接受调 `acceptTrackAutomation` 成功后关闭，失败保留；关闭/放弃不写工程；轨道被删除自动清空 editing；
- `TrackHeader.tsx`/`App.tsx`/CSS：所有轨道头新增 `AUTO` 按钮 `data-track-automation-open[=trackId]`（selectTrack + dispatch `mondo:openTrackAutomation`；`track.automation?.length` 时加 `active` 高亮）；App 挂载 `TrackAutomationHost`；CSS `.track-header-v2 .auto-btn`/`.auto-btn.active`；
- `AutomationDialog mode="track"`：标题“轨道自动化（CC7 音量 / CC10 声像）”；摘要“轨道名 · 区间 起–止s · 有效点 N · 原有 M”；`showLanes = lanes.length>0 && (mode==='track'||hasAnyPoints)` 使空 lane 也渲染空曲线可点击/＋点添加；空 lanes 轨道提示；底部轨道提示；错误通用化“目标轨不存在…”；复用 B4-2b 全部曲线/点/平滑/量化/忽略/试听（临时克隆目标轨 `playRange`，音频轨 clip 可播放）/接受有效 lanes；
- 测试：`automationState.test.ts` 2→3 项（音频轨接受/静态 gain·pan 不变/schema v9 往返/undo·redo；缺失/空/无效拒绝保留）；`AutomationDialog.test.tsx` 2→3 项（轨道模式空 lanes SSR）；全量 **64 文件 / 304 项通过**、typecheck/build 通过；Electron 实测导入 MusicXML+WAV → 两轨均有 AUTO → 音频轨 AUTO 打开空编辑器（2 空曲线/禁用状态）→ 曲线添加 3 点（1s/0.2、3s/0.8、2s/0.5）→ 试听/停止无错误 → 接受关闭/AUTO active → 独立另存校验 `version=9` 音频轨 2 lane 3 点 → 重开载入 3 点/加草稿第 4 点后放弃重开仍 3 点 → MIDI 轨 AUTO 同样可开（2 空 lane），无日志/基准未触碰；结果 `tmp/walkthrough/b4-track-automation-result.json`（`ok:true`），截图 `watch-198..200`；
- 限制：不接受 0 点清除已有 automation；无曲线缩放/撤销栈；CC1/弯音/触后参数扩展留后续；无 schema/engine/Bounce/依赖改动。

### 6.10 B4-2d 自动化草稿撤销/重做与清除轨自动化首切片（已完成 2026-12-20）

> 独立 spec：[261220-automation-history/design.md](../261220-automation-history/design.md)；执行记录：[B4-2d 自动化撤销重做与清除执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)。

- Store `clearTrackAutomation({trackId}) => {ok,removedPoints}`：缺失/无 automation/0 点返回失败不提交；成功单次 `updateProject('clearTrackAutomation')` 对目标轨解构移除 `automation` 字段、可撤销/重做、静态 gain/pan/clips/媒体不变；schema 保持 v9；
- `AutomationDialog` 草稿历史：`lanesRef` 镜像当前 lanes；`historyRef {past, future}`（past 最多 30 步）；`applyLanes(updater)` JSON 比较变化后入 history 并清 future；点击加点/＋点/CC 编辑/删除/量化/平滑接 `applyLanes`；拖动圆点 pointerDown 存 `dragStartRef`，pointerMove 直写 lanesRef 不入历史，pointerUp/Cancel 与起始 JSON 不同时入历史一次；无变化不写历史；`data-auto-undo`“↶ 撤销草稿”/`data-auto-redo`“↷ 重做”空栈禁用，提示“已撤销草稿点编辑（不是工程撤销）”/“已重做草稿点编辑”；历史只作用草稿 lanes，不影响忽略状态/工程撤销；
- 轨道模式清除 UI：Props 新增 `onClear?: () => boolean`；仅 `mode==='track' && onClear && draft.pointCount>0` 显示 `data-auto-clear-track` 按钮“清除轨自动化（原有 N 点，可撤销）”；`TrackAutomationHost` 调 store 成功关闭/失败保留并报错；
- 测试：`automationState.test.ts` 3→4 项（clear 空缺/缺失不提交、成功清 3 点/单次 commit/静态值不变/undo·redo 恢复）；`AutomationDialog.test.tsx` 3→4 项（undo/redo 文案与初始禁用、轨道模式已有自动化 clear 按钮 SSR）；全量 **64 文件 / 306 项通过**、typecheck/build 通过；Electron 实测导入 WAV 音频轨 → AUTO 打开空编辑器（撤销/重做禁用/无清除）→ 加 2 音量点→撤销 2→1（提示已撤销/重做可用）→重做恢复 2（提示已重做）→加 1 声像点（接受 3 点）→接受（AUTO active）→重开有效点 3/原有 3 且清除按钮“原有 3 点”→清除（关闭/AUTO 高亮移除）→重开 0/0 无清除按钮/空曲线→编排工具栏撤销清除→重开恢复 3 点；无日志/无对话框/基准未触碰；结果 `tmp/walkthrough/b4-automation-history-result.json`（`ok:true`），截图 `watch-201..202`；
- 限制：草稿历史仅当前对话框实例（关闭/放弃清空）、最多 30 步、不含整 lane 忽略状态；清除按钮一次移除整轨 automation 可经工程撤销恢复；仍无曲线水平缩放/平移、CC1/弯音/触后参数扩展；不改 schema/引擎/调度/依赖。

## 7. B4-3 外部 MIDI Clock / 基础 MPE / 控制器映射首切片设计（已完成 2026-12-20，真实硬件人工验收后补）

### 7.1 评估决策

- Chromium/Electron Web MIDI（`requestMIDIAccess({sysex:false})`）只暴露原始短消息与系统实时单字节，无原生 MIDI Clock 同步/MPE zone 配置接口；首切片全部在渲染进程纯 TS 解析与追踪/成员通道路由，不引入原生 Node MIDI 库；
- 真实 USB MIDI Clock 与 MPE 硬件人工验收因环境无设备列为后补，不用模拟结果冒充硬件通过。

### 7.2 Clock 解析与追踪（`midiMessages.ts`、`midiClock.ts`）

```ts
export type MidiClockMessage = 'clock' | 'start' | 'continue' | 'stop'
export function parseMidiClockMessage(data): MidiClockMessage | null
export const MIDI_CLOCK_PULSES_PER_BEAT = 24
export const MIDI_CLOCK_TIMEOUT_SEC = 0.6
export interface MidiClockSnapshot {
  enabled; receiving; bpm; transportState: 'idle'|'running'|'stopped';
  pulseCount; runningPulses; beatPosition; bpmSampleCount; messageCount;
  lastMessage; lastClockAt; lastMessageAt
}
export class MidiClockTracker {
  constructor(clock?: () => number)
  subscribe(listener): () => void
  isEnabled(): boolean
  setEnabled(enabled): void
  reset(): void
  clearMeasurements(): void
  handleMessage(message: MidiClockMessage, nowSec?: number): MidiClockSnapshot
  getSnapshot(nowSec?: number): MidiClockSnapshot
}
```

- `parseMidiClockMessage` 仅识别 `0xF8/0xFA/0xFB/0xFC`，其他 system 消息继续由 `parseMidiMessage` ignored；
- BPM 估计：保存最近最多 24 个有效 Clock 间隔（`0.0005..0.5s`，大间隔清空历史），取中位数 `60/(median*24)` 并 clamp 20..300 保留 1 位小数；不足 2 个间隔为 null；
- 传输：禁用忽略所有消息；`start` 清脉冲/拍位置/间隔并 running；`continue` 保留拍位置并 running（重置间隔采样）；`stop` stopped 保留拍位置（连续 Clock 仍估计 BPM）；仅 running 累加 `runningPulses`，`beatPosition = runningPulses / 24`；`receiving = enabled && lastClockAt !== null && now-lastClockAt <= 0.6s`。

### 7.3 MIDI 服务接入（`midiInput.ts`）

- `MidiInputSnapshot` 新增 `realtimeCount` 与 `mpe: MpeSnapshot`；`MidiClockSink` 与 `setClockSink`；
- `handleInputMessage` 在普通解析前识别 Clock 实时消息：写 `messageCount/realtimeCount/lastMessage`，不计 `ignoredCount`、不受通道过滤影响；`clock` 约 80ms 节流通知订阅者，`start/continue/stop` 立即通知，避免 24Hz 工作区重渲染；
- CC 统一走 `InputRouter.handleControlChange(controller,value,channel) => boolean`：命中显示 CC 标签并按映射记录，未命中保留 CC1 modWheel 显示/其他 CC ignored 计数且不重复通知自动化忽略；connect/disconnect/权限关闭/不支持清理 `realtimeCount` 与 MPE；
- MPE 状态：`setMpeEnabled` 切换 Lower Zone 监控与通道路由；关闭时清通道弯音；成员通道 noteOn/off 带 channel 传给路由并统计 `MpeMonitor`，pitchBend 走 `setChannelPitchBend` 不改全局，aftertouch 仅监控，释放/失焦清 MPE 活动音符与通道弯音。

### 7.4 控制器映射与 MPE 纯模型

```ts
export interface ControllerMapping {
  id: string; controller: number; channel: 'all' | number;
  parameter: 'volume' | 'pan'; enabled: boolean
}
export const DEFAULT_CONTROLLER_MAPPINGS: ControllerMapping[] // CC7 volume, CC10 pan
export function normalizeControllerMappings(raw): ControllerMapping[]
export function resolveControllerMapping(mappings, controller, channel?): ControllerMapping | null
export function resolveControllerAutomation(mappings, controller, ccValue, channel?): { mapping; parameter; value } | null
export function findControllerMappingConflicts(mappings): string[]

export const MPE_LOWER_MASTER_CHANNEL = 0
export const MPE_LOWER_MEMBER_CHANNELS = 1..15
export interface MpeSnapshot { enabled; zone; activeMemberChannels; noteCount; lastMemberChannel; lastPitchBend; lastPressure; eventCount; noteOnCount; noteOffCount; pitchBendCount; pressureCount }
export class MpeMonitor { setEnabled; reset; clearNotes; noteOn; noteOff; pitchBend; pressure; getSnapshot }
```

- 控制器映射：默认 CC7→volume、CC10→pan（与 B4-2 兼容）；`normalizeControllerMappings` 清洗/clamp/按 id 去重保留最后/保序；`resolveControllerMapping` 精确通道优先于 `'all'`、同级首个启用项；`resolveControllerAutomation` 用 `mapMidiCcValueToAutomation`（从 `automation.ts` 抽出，volume `cc/127`、pan 中心 64=0.5 且整数往返可逆）；`findControllerMappingConflicts` 检出启用映射同 CC 且通道重叠；配置仅会话内存，不改 schema v9；
- `InputRouter`：`controllerMappings` 默认值、`setControllerMappings/getControllerMappings`；`handleControlChange` 返回是否发出自动化事件，命中 `emitAutomation(...,'midi')`、未命中 `ignored('CC<n>')`；`ActiveNoteEntry.channel` 与 `noteOn/noteOff` options.channel 透传到运行时；新增 `setChannelPitchBend/clearChannelExpression`；
- `LiveInstrumentRuntime`：`LiveVoice.channel: number|null`、`LiveRuntimeLike` 可选 `setChannelPitchBend/clearChannelPitchBends`、`noteOn/noteOff` 可选 `channel` 参数（旧调用/桩兼容）；`channelBends` 表，`applyVoiceBends` 对活动 voice 应用 `clamp(globalBend+channelBend,-2,2)*2` 半音（首切片沿用 ±2）；`noteOff` 优先匹配通道；prepare/setConfig/allNotesOff 清通道弯音。

### 7.5 演奏台 UI（`PerformanceWorkspace.tsx`、`styles/index.css`）

- 外部时钟条 `data-perf-midi-clock-bar[data-clock-enabled][data-clock-receiving][data-clock-state]`：
  - 开关 `data-perf-midi-clock-toggle`（默认关）；状态 `data-perf-midi-clock-status[data-clock-messages][data-clock-pulses][data-clock-beats][data-clock-playing][data-clock-paused]` 显示未启用/等待时钟…/运行中·脉冲/拍/信号超时·最近 BPM；`data-perf-midi-clock-bpm`、工程 BPM `data-perf-midi-clock-project-bpm`、`data-perf-midi-clock-apply-bpm`（无 BPM 禁用）、`data-perf-midi-clock-notice`；
  - `runExternalClockTransport`：Start 先 `engine.stop()` 再从 0 `engine.play(...tempoBpm/timeSig/loopStart/loopEnd)`，设 `currentTime=0/playing=true/paused=false/playStartMarker(0)` 并标记 owned；Continue 仅未播放时从当前播放头 `engine.play` 并标记 owned；Stop 先取 `engine.getCurrentTime()` 再 `engine.stop()`、保留 `currentTime`、清 playing/paused/owned；异常写 notice；
  - 时钟 sink：仅 enabled 处理；`start/continue/stop` 若录制/Take 预览/自动化进行中写 notice 不驱动传输；否则调用 transport；100ms 定时刷新 receiving 超时；关闭同步时停止 owned 播放并保留播放头+提示；`handleApplyClockBpm` 显式 `setProjectTempo(clamp round 20..300)` 并提示可撤销；卸载禁用追踪器并停止 owned 播放；
- MPE 条 `data-perf-mpe-bar[data-mpe-enabled][data-mpe-note-count][data-mpe-active-channels]`：开关 `data-perf-mpe-toggle`（默认关）、状态 `data-perf-mpe-status[data-mpe-last-channel][data-mpe-last-bend][data-mpe-last-pressure]` 显示活动成员音符/通道/最近成员通道/弯音/压力；关闭说明“关闭（成员通道按普通通道处理）”；
- 控制器映射条 `data-perf-ctrl-map-bar`：音量/声像行 `data-perf-ctrl-map-row[=id]`，含 `data-perf-ctrl-map-cc` 0..127 下拉（带常用 CC 名称）、`data-perf-ctrl-map-channel`（全部/1–16）、`data-perf-ctrl-map-enabled`；同源冲突显示 `data-perf-ctrl-map-conflict`“同源冲突”；`data-perf-ctrl-map-reset` 恢复默认与仅会话提示；`useEffect` 把状态同步给 `liveInputRouter.setControllerMappings`；
- CSS `.perf-sync-bar/.perf-mpe-bar/.perf-ctrl-map-bar/.perf-sync-title/status/bpm/project-bpm/hint/notice/.perf-ctrl-map-item/hint/conflict`。

### 7.6 测试与模块清单

- 测试：`midiClock.test.ts` 3 项、`controllerMapping.test.ts` 3 项、`mpe.test.ts` 2 项；`midiInput.test.ts` 11→14 项（Clock 实时路由/计数、MPE 成员通道路由/弯音/压力/关闭清理、任意映射 CC 通道匹配/未命中忽略）；`liveInstrumentRuntime.test.ts` 8→9 项（成员通道独立弯音+全局叠加/通道 noteOff/清通道弯音）；全量 `pnpm test` **64 文件 / 298 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- 新：`src/performance/midiClock.ts`、`src/performance/controllerMapping.ts`、`src/performance/mpe.ts`、对应测试、`docs/discuss/20261220-演奏台B4-3-MIDI同步与MPE与控制器映射执行记录.md`
- 改：`src/performance/midiMessages.ts`、`src/performance/midiInput.ts`、`src/performance/inputRouter.ts`、`src/audio/automation.ts`、`src/audio/LiveInstrumentRuntime.ts`、`src/components/performance/PerformanceWorkspace.tsx`、`src/styles/index.css`、`src/performance/__tests__/midiInput.test.ts`、`src/audio/__tests__/liveInstrumentRuntime.test.ts`
- 临时验证（不提交）：`tmp/walkthrough/test-performance-b4-b3.mjs`、`tmp/walkthrough/b4-b3-result.json`、截图 `watch-192-b4-b3-clock.png` / `watch-193-b4-b3-mpe-mapping.png` / `watch-194-b4-b3-automation-dialog.png`。

### 7.7 已知限制与风险

- Clock 首切片只做监听、BPM 中位数估计与 Start/Continue/Stop 传输跟随（使用工程当前 BPM）；工程时间模型为秒，不做相位锁定、延迟补偿、动态变速/时间拉伸重排；真实 USB MIDI Clock 硬件人工验收后补；
- MPE 仅 Lower Zone 主 ch1/成员 ch2–16，成员通道独立弯音沿用 ±2 半音范围；触后仅监控不改变发声，CC74/Upper Zone/多 Zone/±48 弯音后补；关闭 MPE 清通道弯音；
- 控制器映射只作用于 B4-2 自动化事件路径（录音/拖拽自动化），未命中/禁用 CC 安全忽略计数；仅当前会话内存不持久化（如持久化需显式 schema 迁移）；同源冲突 UI 提示并精确通道优先；真实 USB 控制器人工验收后补；
- 无新增依赖，schema 保持 v9，不新增 Mixer 视图。

## 8. B4-4 音源评估结论（仅调研，已完成 2026-12-20）

> 详见 [B4-4 音源评估](../../discuss/20261220-演奏台B4-4-音源评估.md)。

- 评估范围：零付费约束下采样层/round-robin/velocity layers、增强内置合成、简化物理建模（Karplus-Strong/模态谐振器/FM 等）、GM 鼓组合成增强与原生/大型 SoundFont 的许可、包体、CPU/离线可行性与体验收益；
- 决策：不捆绑付费/第三方采样包或大型 SoundFont、不新增默认依赖、不引入原生 VST/AU 或新引擎 API；保持内置 4 波形合成、GM 鼓组合成、采样器与用户 SF2；后续质量优先方向为内置合成参数增强与单目标乐器简化物理建模原型（需另立 spec、CPU/离线基准、许可与显式 schema 迁移前置条件）；本切片无代码/schema/依赖变更。

## 9. 兼容性与现有代码关系

- `src/performance/events.ts`、`recorder.ts`、`take.ts` 的 B1 类型/行为保持向后兼容；`loopOverdub` 可选、仅内存；
- `src/audio/AudioEngine.ts` 新增独立试听调度方法，不影响 `play`/`playRange`/`Bounce` 与工程轨道图；旧 `previewMidiNotes` 行为保持；
- `PerformanceWorkspace` 复用现有记录状态机、试听/撤销/恢复逻辑；新定时器/句柄在停止/取消/异常/卸载统一清理；
- `TakePreviewCard` 对非叠录/非 Punch Take 渲染不变（仅新增可选层/Punch UI）；`acceptPerformanceTake` 新增可选 `punchRange` 输入与 `punch` 统计，未传时保持原行为，仍单次 commit/撤销与 schema v8（B4-1 当时版本）；
- `src/performance/take.ts` 的 `takeClipDuration` 增加 Punch 分支，循环叠录优先级在其前；普通 Take 行为不变；
- B4-1b2 新增独立 `StepInputController` 作为可选 InputRouter sink；未开启 Step 模式时 sink 仍为原 `PerformanceTakeRecorder`，B1/B4-1a/Punch 录制行为不变；Step 生成的 Take 复用现有预览/接受链路与 schema v8（B4-1 当时版本）；
- B4-1b3 新增 `takeLibrary.ts` 纯函数与仅内存 `retainedTakes` 状态；`TakePreviewCard` 的 `onPark` 可选，不传时渲染与 B1 完全一致；接受仍复用 `acceptPerformanceTake` 单次 commit/撤销，不持久化 Take 事件、不改 schema v8（B4-1 当时版本）；
- B4-2 显式将 `PROJECT_SCHEMA_VERSION` 升至 **9**：`PersistedTrack.automation?` + v8→v9 迁移（旧工程 `automation` 缺省未定义）；无自动化轨道 `scheduleWindow`/`Bounce` 不调度自动化，音频行为不变；`InputRouter` 新增可选自动化 sink，不影响既有事件 sink/Take 录制；`MidiInputService` CC7/CC10 从“忽略计数”改为转发自动化路由（CC64/CC1/弯音/延音行为保持）；`PerformanceWorkspace` 自动化条与 Take/Step/Punch 状态互斥并保持原流程；`acceptTrackAutomation` 独立于 `acceptPerformanceTake`，不删轨/媒体；无新增依赖，不新增 Mixer 视图；
- B4-3 保持工程 schema v9（无新增字段/迁移）；`parseMidiMessage` 对 system 的 ignored 语义保持，仅服务层先识别 Clock/Start/Continue/Stop 实时消息并不计 ignored；`InputRouter` 默认映射保持 CC7/CC10 与 B4-2 兼容；`LiveInstrumentRuntime` 新通道弯音/通道路由均为可选方法/参数，旧调用与 fake runtime 桩不破；`MidiInputService` MPE/时钟 sink 默认关闭；`PerformanceWorkspace` 外部时钟默认关闭且录制/Take/自动化期间只监控不驱动，BPM 仅经用户按钮可撤销写入；无新增依赖、无新 schema、无 Mixer 视图；
- B4-4 仅新增评估文档，不修改代码、schema、默认依赖或既有音源输出；
- B4-2b 仅扩展 `automation.ts` 草稿纯函数与 `AutomationDialog`/CSS，不改 `TrackAutomationLane` schema（仍 v9）、不改实时/离线调度与接受提交路径；新增编辑状态独立于既有忽略/试听/接受状态；无新增依赖；
- B4-2c 放宽 `acceptTrackAutomation` 到任意已存在轨道（音频轨纳入；B4-2 的 MIDI 轨行为保持），新增 `TrackAutomationHost` 与 `TrackHeader` AUTO 入口，`AutomationDialog` 默认 `mode='take'` 保持既有录制草稿调用/测试不变；沿用 schema v9 与既有 `AudioEngine`/`Bounce` 调度，无引擎/离线/依赖改动，不新增 Mixer 视图；
- B4-2d 新增 `clearTrackAutomation` 单次提交移除轨道 automation（可撤销）与 `AutomationDialog` 内部草稿撤销/重做（不影响工程 50 步撤销），`onClear` 仅轨道模式提供；不改 schema v9/引擎/离线调度/依赖，无 Mixer 视图。
