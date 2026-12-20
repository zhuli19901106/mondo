# 需求文档：演奏台 B4 进阶能力（performance-deck-b4）

> 日期：2026-12-20
> 状态：**B4-1a 循环叠录首切片已完成（2026-12-20）**；**B4-1b1 Punch 区间替换首切片已完成（2026-12-20）**；**B4-1b2 Step 输入首切片已完成（2026-12-20）**；**B4-1b3 多 Take 保留/选择/丢弃首切片已完成（2026-12-20）**；**B4-2 CC/调制自动化首切片（CC7 音量 / CC10 声像，schema v9）已完成（2026-12-20）**；**B4-2b 自动化曲线编辑与平滑/量化首切片已完成（2026-12-20）**；**B4-2c 音频轨自动化手动编辑器首切片已完成（2026-12-20）**；**B4-2d 自动化草稿撤销/重做与清除轨自动化首切片已完成（2026-12-20）**；**B4-3 外部 MIDI Clock 同步/基础 MPE/外接控制器映射首切片已完成（2026-12-20，真实硬件人工验收后补）**；**B4-4 音源评估调研完成（2026-12-20，仅调研不集成）**
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)
> 前序：[performance-deck B0–B3](../261219-performance-deck/requirements.md)
> 范围：B4-1 循环叠录/punch/step/多 Take、B4-2 CC/调制自动化（含 B4-2b 曲线编辑/平滑/量化、B4-2c 音频轨自动化手动编辑器、B4-2d 草稿撤销重做与清除轨自动化）、B4-3 MIDI Clock/MPE/控制器映射、B4-4 音源评估；B4-1 全部首切片、B4-2/2b/2c/2d 首切片、B4-3 首切片与 B4-4 调研均已完成。

## 简介

B0–B3 已让演奏台具备实时演奏底座、Keys/Pads/Strings 三套 surface、Take 录制/预览/接受写入普通 MIDI clip、Web MIDI 外接输入与统一预设目录。B4 面向“多遍叠加、局部替换、自动化与外部同步”的进阶工作流：

- 先把 B1 明确后置的**循环叠录**做成可交付首切片：围绕循环区间多遍录制、监听已录层、预览卡按层静音/恢复、合并接受写入一个 MIDI clip（单次提交/可撤销）；
- 后续再分别规划 punch in/out、step input、多 Take 保留/替换、CC 自动化、MIDI Clock/MPE/控制器映射；每项继续保持“调试只试听、接受才写工程、单次 commit 可撤销、不隐藏 schema 字段”原则；
- 不引入原生引擎/VST/付费采样包；离线/实时路径复用现有音源与 AudioEngine。

## 需求 1 - B4-1a 循环叠录首切片（已完成 2026-12-20）

> 实现与验证见 [B4-1 执行记录](../../discuss/20261220-演奏台B4-1循环叠录执行记录.md)。

**用户故事：** 作为演奏者，我希望在同一个循环区间里连续录几遍（例如第 1 遍底鼓/旋律、第 2 遍加和声或另一声部），后续遍能听到前面已录的层，停止后可以按层决定是否参与并一次接受写入 MIDI 片段；我不想工程被自动修改或产生多份难管理的草稿。

### 验收标准

1. 录制模式与元数据：
   - 演奏台录制条保留 B1「循环区间单遍」`loopOnce`（到循环终点自动停止），新增「循环叠录」复选框 `data-perf-loop-overdub`；两者互斥，仅有效循环区间（`loopEnd - loopStart >= 0.25s`）可勾选，录制/预备拍期间锁定；清除循环或无效区间时自动取消；
   - 叠录从 `loopStart` 开始、循环长度 `loopLength = loopEnd - loopStart`，播放伴奏（若开启）按循环区间循环，**不自动停止**，用户手动停止后进入 Take 预览；
   - `PerformanceTake` 增加可选内存元数据 `loopOverdub?: { loopLengthSec, passCount }`（不写入工程 schema/不持久化）；`PerformanceTakeRecorder` 支持 `overdubLoopLengthSec`，`stop()` 生成 `loopOverdub`（`passCount = max(1, min(64, ceil(duration/loopLength - 1e-9)))`），叠录事件保持绝对录制时间且不按单遍截断；`peek()` 返回当前录制快照而不停止；`cancel()`/普通非叠录 Take 清除元数据；
   - 录制状态 UI 显示“● 叠录中 · 第 N 遍 · x.xs”，状态节点带 `data-perf-record-pass`、`data-perf-overdub`；`N = floor(elapsed / loopLength) + 1`（上限 64）。
2. 已录层监听：
   - 第 2 遍起（循环边界 n≥1）在边界时刻通过当前目标轨（或临时预设合成轨）试听此前已录 0..n-1 遍折回循环时间线的音符；监听只走 master 预览总线/现有音色调度，不改工程、不写入轨道、不受目标轨后续变化影响；
   - `AudioEngine` 提供 `schedulePreviewMidiNotes(track, notes, atCtxTime)` 返回可 `stop()` 的句柄（清除定时器、淡出并断开临时输出）；`previewMidiNotes` 保持兼容；
   - 停止录制、取消预备拍、异常、卸载页面时清除监听边界定时器并 `stop()` 全部监听句柄；界面显示“已录监听 N 层”`data-perf-overdub-monitor`（无已录音符时为 0 层），停止后恢复隐藏/清零；
   - 监听定时抖动仅影响监听播放，不影响录音事件按 AudioContext 锚点归一化。
3. 叠录转换（`take.ts` 纯函数）：
   - `TakeConversionOptions` 新增 `loopPassIndices?: number[]`（仅叠录 Take 有效；省略含全部遍，空数组得到 0 音与现有“没有可转换的音符”警告）；`TakeConversionStats` 新增 `loopTruncated`；
   - 先按绝对时间跨所有入选事件配对 noteOn/noteOff、合并 sustain、应用移调/力度曲线；未抬手音符按录制结束收尾；
   - 每个闭合音符折回循环时间线：`wrappedStart = max(0,start) % loopLength`；时值 clamp 至 `[minDuration, min(maxDuration, loopLength)]`；`wrappedStart + duration > loopLength` 时在循环末截断并累计 `loopTruncated`；量化起点后若 ≥ loopLength 折回 0，若量化后再次越过循环末且余量 ≥ minDuration 再截断/回绕并计数；
   - 警告含“跨循环边界音符 N 个已在循环末收尾。”；`takeClipDuration` 对叠录 Take 返回 `max(0.25, min(600, loopLengthSec))`，非叠录 Take 行为不变。
4. Take 预览卡：
   - 叠录 Take 根节点带 `data-take-overdub="true"`、`data-take-overdub-passes`、`data-take-overdub-length`；meta 显示“循环叠录 · N 遍 · 循环长度 x.xxs · 参与 k/N 层”，统计显示“循环末收尾 M 音”（当 `loopTruncated > 0`）；
   - 新增叠录层区域 `data-take-layers`：每层按钮 `data-take-layer[data-pass][data-muted]` 显示“第 N 遍 / x 音 / 参与|已静音”，点击静音/恢复该层；有静音层时显示“全部恢复”`data-take-layers-restore`；标题说明仅影响本次预览/试听/接受范围、不改原始 Take；
   - 原始/量化结果均按当前有效层重算，试听、接受（“接受写入（N 音）”）、Seed、重录、拒绝流程与 B1 一致；全部层静音时接受/试听禁用；切换 Take 时层静音状态重置；
   - 接受仍由 `acceptPerformanceTake` 单次 commit 写入目标轨/新轨普通 MIDI clip（可撤销，clip 时长=循环长度），不写入 `loopOverdub` 元数据。
5. 自动测试：
   - `src/performance/__tests__/overdub.test.ts` 6 项：多遍折回循环时间线/`takeClipDuration`；跨循环边界截断/警告/`loopTruncated`；`loopPassIndices` 过滤/空层/非叠录不生效；循环末量化回绕；Recorder 跨遍元数据/`peek` 不停止/绝对时间；`cancel` 与普通 Take 清理元数据；
   - `TakePreviewCard.test.tsx` 新增叠录 SSR 检查（`data-take-overdub*`、叠录 meta、层按钮与每层音符数、总音符数/接受标签）。
6. Electron 实测：全新工程 → 演奏页 → 临时正弦波预设 → 循环 0–2s → 勾选循环叠录 → 第 1 遍弹 C4（`recordPass=1`、监听 0 层）→ 跨 2s 后显示第 2 遍/监听 1 层 → 第 2 遍弹 D4 → 手动停止 → 预览卡 2 遍/2 音/每层 1 音 → 静音第 1 遍得 1 音/参与 1/2 → 全部恢复回 2 音 → 接受 → 状态显示新建轨写入 → 钢琴卷帘 2 音符 MIDI 片段可见 → 返回编排 1 轨/1 MIDI clip；无 console error/warning，基准工程不被触碰。
7. 文档回写：B4 spec + B4-1 执行记录 + performance-deck 主 spec/总体设计/路线现状/README/specs 索引状态；明确首切片限制与后续规划。

## 需求 2 - B4-1b1 Punch 区间替换首切片（已完成 2026-12-20）

> 实现与验证见 [B4-1b Punch 执行记录](../../discuss/20261220-演奏台B4-1b-Punch区间替换执行记录.md)。

**用户故事：** 作为用户，我希望在已有 MIDI 片段的某个时间区间内只重录这一小段（Punch），区间外内容保持不变，并在预览确认后才替换，替换结果可一次撤销。

### 验收标准

1. 模型与纯函数：
   - `PerformanceTake` 增加可选内存 `punchRange?: { startTime, endTime }`（不写工程 schema/不持久化）；`takeClipDuration` 对有效 Punch Take 返回 `max(0.25, min(600, endTime - startTime))`；
   - 新增 `src/performance/punch.ts` `removeNotesInPunchRange(clips, trackId, range)`：仅处理目标轨 MIDI clip；以绝对时间判断音符与 `[start,end)` 相交；区间外保留、区间内移除并计 `removedNotes`；跨区间起点保留左段、跨终点保留右段、跨两端拆分为左/右两段（右段新 id），残片 <0.01s 丢弃，每条跨界原音符计 `trimmedNotes`；目标轨清理后变空的 MIDI clip 移除并计 `removedClips`；其他轨/音频 clip 不变、不修改输入；无效/反向区间返回原样浅拷贝与 0 计数。
2. store 动作：
   - `acceptPerformanceTake` 输入新增可选 `punchRange`；返回新增可选 `punch: { startTime, endTime, removedNotes, trimmedNotes, removedClips }`；
   - 有效 Punch 时新 clip 起点=区间起点、时长覆盖整个区间（与 `startTime` 不一致时按差异平移音符对齐）；清理目标轨旧音符后与新 clip 一起在**单次** `updateProject('acceptPerformanceTake')` 提交/撤销；无 `punchRange` 保持 B1 原行为；不写 schema v8。
3. 演奏台录制条 UI：
   - 新增「区间替换（Punch）」复选框 `data-perf-punch`，复用循环起止输入作为 Punch 区间；仅有效循环区间（≥0.25s）且目标为已有 MIDI 轨时可用（临时预设 disabled），与「循环区间单遍」「循环叠录」互斥；切换临时预设/清除循环/无效区间自动取消；
   - Punch 从区间起点单遍录制，在区间终点自动停止进入 Take 预览（不进入叠录监听）；状态显示“● Punch 录制中 · x.xs”并带 `data-perf-punch="true"`；
   - `finishTakeRecording` 给 Take 附加 `punchRange`；`handleAcceptTake` 传入 store；状态条显示“已替换区间 x.xx–y.yys（清理 N 音[，裁剪 M 音]）”。
4. `TakePreviewCard`：
   - 根节点 `data-take-punch="true"` / `data-take-punch-start` / `data-take-punch-end`；徽标显示“Punch 预览”；meta `data-take-punch-meta` 说明将替换目标轨区间、区间外保留、单次提交可撤销；
   - 接受按钮文案“接受并替换区间（N 音）”，title 明确替换区间；空 Take 仍禁用；试听/量化/Seed/重录/拒绝与 B1 一致；CSS 增加 Punch 徽标/提示配色。
5. 自动测试：
   - `src/performance/__tests__/punch.test.ts` 4 项（区间内移除/外保留/跨边界截断/跨两端拆分且输入不变；非零 clip offset/空 clip 移除/其他轨保留；无效区间/空 trackId；Punch `takeClipDuration`）；
   - `performanceTake.test.ts` 新增 1 项（接受只替换区间内音符、返回 punch 统计、单次 undo 恢复旧 clip 3 音 / redo 恢复 2 clips）；
   - `TakePreviewCard.test.tsx` 新增 1 项 Punch SSR（属性/徽标/meta/按钮标签）。
6. Electron 实测：全新工程导入 8 音符 4s MusicXML → 演奏页选已有轨目标 → 循环 0–1s → 勾选 Punch → 单遍自动停止 → 预览“Punch 预览/接受并替换区间（1 音）/0.00s–1.00s/区间外保留” → 接受状态显示“已替换区间 0.00–1.00s（清理 2 音）” → 钢琴卷帘新 clip 1 个音符 → 返回编排 1 轨/2 个 MIDI clip（旧 clip 保留区间外 6 音 + 新 Punch clip）；无 console error/warning，基准工程不被触碰。
7. 文档回写：B4 spec + B4-1b Punch 执行记录 + performance-deck 主 spec/总体设计/路线现状/README/specs 索引。

## 需求 3 - B4-1b2 Step 输入首切片（已完成 2026-12-20）

> 实现与验证见 [B4-1b2 Step 输入执行记录](../../discuss/20261220-演奏台B4-1b-Step输入执行记录.md)。

**用户故事：** 作为用户，我希望不急着跟节拍实时弹奏，而是设置步长/时值/力度后逐音（或同时按住多个键组成和弦）按键录入，并支持休止跳过、回退/清除，最后预览确认接受写入 MIDI 片段。

### 验收标准

1. 纯 TS 控制器 `src/performance/stepInput.ts`：
   - `StepGrid = '1/4'|'1/8'|'1/16'`、`STEP_GRID_OPTIONS`、`stepGridSeconds(grid, tempo)`（1/4=beat、1/8=beat/2、1/16=beat/4；tempo clamp 20..300，非法回退 120）；
   - `StepInputController implements RoutedPerformanceSink`：`setConfig({tempo,stepGrid,noteGrid,velocity})`（速度/力度 clamp，默认 1/8、1/8、100）、`noteOn/noteOff/oneShot/sustain`（sustain 忽略；同 source+pointerId+pitch 重复 noteOn 忽略；不同 pointer 同音高在提交时按 pitch 去重）、`skipStep()`、`clearPending()`、`undoStep()`、`clear()`、`getEvents()`、`getSnapshot()`、`subscribe()`、`buildTake(input)`；
   - 单音/和弦：按键加入 pending；`noteOff` 标记松开；全部按住键松开后 `commitChord()` 把当前和弦按音高排序写入当前步并自动前进；和弦各音共享同一步起点/时值；`oneShot` 在无按住和弦时立即提交单音一步，有 pending 时不抢占；
   - 步进事件 `source:'step'`、固定力度（config.velocity）、`pointerId=step:<stepIndex>:<idx>:<source>`，每音成对 noteOn/noteOff（起止差 = noteDurationSec）；
   - 时间线维护显式 `cursorSec`/`stepsAdvanced`：提交/skip 前进；改变 tempo/网格时当前 cursor 秒数保持，只影响后续步；`skipStep` 在 pending 时返回 false；`undoStep` 优先清 pending，否则弹出最后提交步并恢复 cursor/步数；`clear` 全清；
   - `getSnapshot()` 含 tempo/stepGrid/noteGrid/velocity/stepSec/noteDurationSec/cursorSec/stepIndex/stepNumber/eventCount/noteCount/pendingCount/pendingPitches/durationSec；
   - `buildTake({targetTrackId,preset,tempo?,timeSig,startTime,createdAtSec?,id?})`：空草稿返回 null；否则返回 B1 兼容 `PerformanceTake`（克隆事件、预设快照、tempo/timeSig、startTime、durationSec=max(cursorSec,最后事件时间)），可直接进入 `TakePreviewCard`/`convertTakeToMidiNotes`/`acceptPerformanceTake`。
2. 演奏台 UI（`PerformanceWorkspace`）：
   - 录制条新增「Step 输入」`data-perf-step-toggle`（录制/预备拍/有 Take 预览时禁用）；开启时普通录制按钮禁用并提示；路由事件出口切换为 `stepMode ? stepInput : recorder`，切换前后 `allNotesOff`，关闭时清 pending/延音跟踪；
   - Step 控制条 `data-perf-step-bar`：步长 `data-perf-step-grid`、时值 `data-perf-step-note-grid`、力度 `data-perf-step-velocity`（1..127）；状态 `data-perf-step-status[data-step-index][data-step-cursor][data-step-notes][data-step-pending]` 显示第 N 步/起点秒/已录音数/当前按住和弦提示；按钮「回退」`data-perf-step-undo`、「休止/跳过」`data-perf-step-skip`、「清除」`data-perf-step-clear`、「生成 Take 预览」`data-perf-step-generate`（空草稿或 pending 时禁用）与不写工程提示；
   - 生成 Take：`handleStepToTake` 使用当前 Router 目标/预设/目标 MIDI 轨快照、当前播放头为 startTime、项目 tempo/timeSig 调 `stepInput.buildTake`，打开既有 `TakePreviewCard`；记录 `stepTakeIdRef`：接受后单次 `acceptPerformanceTake` 并清空 Step 草稿/id；拒绝保留草稿（不写工程）；重录时若 Take 来自 Step 则清空草稿并关闭预览（停留在 Step 模式），不启动实时录制；普通 Take 行为不变；
   - 实时监听/八度/移调/预设/目标轨仍复用 InputRouter + LiveInstrumentRuntime，接受的音符写入普通 MIDI clip（可撤销），不改 schema。
3. 自动测试：`src/performance/__tests__/stepInput.test.ts` 5 项（网格秒数/config clamp；单音提交/重复忽略/和弦待全部松开/固定力度与 source/订阅；同音高去重/oneShot/skip pending 阻止/undo/clear；buildTake 空/两音与 B1 转换；改 tempo/网格 cursor 保持）；全量测试通过、typecheck/build 通过。
4. Electron 实测：全新工程 → 演奏页 → 临时正弦波预设 → 勾选 Step 输入 → 改力度 96 → 同时按住 `a`/`s` 显示 pending=2/已录 0 → 松开全部后提交 2 音/stepIndex=1/cursor=0.25 → 按 `d` 得 3 音/stepIndex=2/cursor=0.50 → 回退得 2 音/stepIndex=1/cursor=0.25 → 再按 `d` 恢复 3 音/0.50 → 休止/跳过到 stepIndex=3/cursor=0.75 → 生成 Take 预览（3 音/6 事件/录制 0.75s/量化后时长 0.75s/接受写入（3 音））→ 接受后预览卡关闭、状态显示新建轨写入、Step 草稿清空（已录 0 音/起点 0.00s）→ 钢琴卷帘 3 音符 MIDI 片段 → 返回编排 1 轨/1 MIDI clip；无 console error/warning，基准工程不被触碰。
5. 文档回写：B4 spec + B4-1b2 Step 输入执行记录 + performance-deck 主 spec/总体设计/路线现状/README/specs 索引。

## 需求 4 - B4-1b3 多 Take 保留/选择/丢弃首切片（已完成 2026-12-20）

> 实现与验证见 [B4-1b3 多 Take 保留执行记录](../../discuss/20261220-演奏台B4-1b3-多Take保留执行记录.md)。

**用户故事：** 作为用户，我希望录完一次 Take 后先保留下来，再录/Step 另一版，随后在 Take 列表里回选、比较、删除或分别接受，不想每次重录都把上一版丢掉。

### 验收标准

1. 纯函数 Take 列表 `src/performance/takeLibrary.ts`：
   - `MAX_RETAINED_TAKES = 8`；`RetainedTakeKind = 'take'|'overdub'|'punch'|'step'`；`RetainedTakeEntry { id, kind, label, presetName, noteCount, durationSec, createdAtSec, take }`；
   - `isStepTake(take)`（events 非空且全部 `source:'step'`）；`takeKind(take)` 优先级有效 `punchRange`→punch、有效 `loopOverdub`→overdub、step→step、否则 take；`takeKindLabel` 输出 `Take`/`叠录×N`（passCount clamp 1..64）/`Punch`/`Step`；
   - `summarizeTakeForLibrary(take)` 用未量化 `convertTakeToMidiNotes` 得音符数、`takeClipDuration` 得接受可见时长（循环叠录=循环长度、Punch=区间长度、其余=Take/音符末尾），不修改 take/不写工程；
   - `addRetainedTake(list, take, max=8)` 同 id 去重追加、超上限保留最近 max 项；`removeRetainedTake`；`selectRetainedTake(list, id, activeTake, max=8)` 移出选中项返回 `{nextList, selected}`，若存在不同的活跃 Take 则追加保留进 `nextList`（预览↔列表交换/替换），缺失 id 返回 null。
2. 预览卡与演奏台 UI：
   - `TakePreviewCard` 新增可选 `onPark?: () => void`；传入时显示「保留待选」`data-take-park`（空 Take/提交中禁用，title 说明仅内存草稿/不写工程）；未传入时保持原渲染；
   - `PerformanceWorkspace` 新增仅内存 `retainedTakes` 状态；`handleParkTake` 把当前 Take 保留进列表（来自 Step 则清空 Step 草稿/id）并关闭预览；`handleSelectRetainedTake` 载入选中 Take 到预览（当前预览自动保留进列表交换/替换；Step 来源时清理 Step 草稿/设置 `stepTakeIdRef`）；`handleDeleteRetainedTake`/`handleClearRetainedTakes` 删除单个/清空；
   - 保留列表条 `data-perf-takes-bar`（列表为空时隐藏）显示“保留 Take（N/8）”；每条 `data-perf-retained-take[data-take-id][data-kind][data-note-count]`，主按钮 `data-perf-retained-select` 显示类型/预设/`N 音 · x.xxs` 可回选，删除按钮 `data-perf-retained-delete`「×」，底部 `data-perf-takes-clear`「清空保留」；
   - `handleStepToTake` 在已有活跃预览 Take 时禁用生成，避免覆盖；接受/拒绝/重录仅作用于当前活跃 Take，其他保留 Take 留在列表并可稍后载入接受（每次接受仍单次 commit/撤销）；Punch/叠录/Step 逻辑不变；仅内存、不写工程 schema v8、不持久化原始事件。
3. 自动测试：`src/performance/__tests__/takeLibrary.test.ts` 2 项（四类摘要/kind/label/时长；去重/上限/删除/选择与交换/同 id 不重复/缺失 id）；`TakePreviewCard.test.tsx` 新增 onPark 显示/缺省不显示 1 项；全量测试、typecheck/build 通过。
4. Electron 实测：全新工程 → 演奏页 → 临时正弦波预设 → 录第 1 个单音 Take → 预览 1 音/有保留按钮 → 保留待选 → 卡关闭/录制恢复可用/列表 1 条（take、1 音）→ 再录第 2 个 2 音和弦 Take → 保留 → 列表 2 条（1 音、2 音）→ 选第 1 条载入预览 1 音/列表剩余 2 音 → 选剩余条载入预览 2 音/列表剩余 1 音（交换生效）→ 删除剩余保留条（列表隐藏、预览仍 2 音）→ 接受当前 2 音 Take → 新建轨写入、钢琴卷帘 2 音符 MIDI 片段、编排 1 轨/1 MIDI clip；无 console error/warning，基准工程不被触碰。
5. 文档回写：B4 spec + B4-1b3 执行记录 + performance-deck 主 spec/总体设计/路线现状/README/specs 索引；注明 B4-1 全部首切片完成，多 Take 持久化/跨 Take 合并留后续。

## 需求 5 - B4-2 CC/调制自动化首切片：CC7 音量 / CC10 声像（已完成 2026-12-20）

> 实现与验证见 [B4-2 CC 自动化执行记录](../../discuss/20261220-演奏台B4-2-CC自动化执行记录.md)。

**用户故事：** 作为用户，我希望把界面滑杆或外接 MIDI CC 的音量/声像动作录成自动化草稿，能预览、逐点编辑、整 lane 忽略/恢复与试听，明确接受后才写入轨道自动化；接受前不改变工程，接受后播放与离线导出行为一致，且旧工程仍能正常加载。

### 验收标准

1. 模型、白名单与共享映射（`src/audio/Clip.ts`、`src/audio/automation.ts`）：
   - `TrackAutomationParameter = 'volume'|'pan'`；`TrackAutomationPoint{timeSec,value}`；`TrackAutomationLane{parameter,points}`；`AudioTrack.automation?: TrackAutomationLane[]`；
   - 首切片白名单：**CC7 音量**（`cc/127` → 0..1，回放为 `baseGain * value` 增益乘数）与 **CC10 声像**（0..1，CC64 精确 0.5，回放为 `clamp(value*2-1,-1,1)` 覆盖 pan；分段映射使 CC 整数往返显示一致）；CC1 调制、其他 CC、Pitch Bend、Aftertouch 安全忽略并计数；`automationValueToMidiCc` 用于显示 0..127；
   - `normalizeTrackAutomation` 丢弃非法参数/点、clamp、排序、同时间保留最后值、固定 volume→pan；`automationLaneValueAt` 线性插值/区间外首末值；`evaluateTrackAutomationAt` 无 lane 保持静态 gain/pan；
   - `scheduleTrackAutomationOnParams(gainParam, panParam, lanes, baseGain, basePan, from, to, ctxStart)` 在窗口起点设值、窗口内点线性 ramp、窗口末 ramp 到末端值；实时 `AudioEngine.scheduleWindow` 与离线 `Bounce.bounceProject` 共用同一函数（无自动化时行为不变）。
2. 显式 schema v9 迁移（`src/project/schema.ts`）：
   - `PROJECT_SCHEMA_VERSION = 9`；`PersistedTrack.automation?`；`toPersisted` 规范化非空写入、空省略；
   - `migrateV8ToV9` 补 `version:9` 并清洗各轨 automation；旧 v8 工程加载后 `automation` 缺省未定义、无隐藏字段、静态参数/播放不变；v8→v9 迁移与 roundtrip 测试、回滚（接受撤销）覆盖。
3. 事件路由与录制器（`events.ts`、`inputRouter.ts`、`midiInput.ts`、`automationRecorder.ts`）：
   - `RoutedAutomationEvent{source,parameter,value}` / `RoutedAutomationSink{automation,ignored?}`；`InputRouter` 新增 `setAutomationSink`、`emitAutomation`（clamp）、`handleControlChange`（CC7/CC10 映射为 `midi` 事件，其他 CC 通知 ignored）、`notifyAutomationIgnored`；
   - `MidiInputService` CC7/CC10 转给路由器并更新 `lastMessage`，CC1/其他 CC/Pitch Bend/Aftertouch 通知自动化忽略/计数（既有实时显示/弯音/延音行为保持）；
   - `PerformanceAutomationRecorder`（可注入时钟）：`AUTOMATION_MIN_POINT_INTERVAL_SEC=0.02`，按 20ms 合并同参数点并保留最新值/推进时间；`PerformanceAutomationTake` 含目标轨/预设/起点/时长/tempo/timeSig/绝对工程时间 lanes/pointCount/eventCount/ignoredCount/createdAtSec；`buildAutomationLanesFromEvents` 排序/合并/round 毫秒；`stop(durationSec?)` 固定时长 clamp 事件时间；`cancel` 清空；`recordMidiCc` 仅 CC7/CC10 写事件、其他计数。
4. Store 接受动作：`acceptTrackAutomation({trackId,lanes,label?}) => {ok,pointCount}`；B4-2 首切片接受存在的 MIDI 轨，**B4-2c 起扩展为任意已存在轨道（MIDI 轨或音频轨）**；规范化 lanes 非空有效；成功一次 `updateProject('acceptTrackAutomation')` 替换该轨 automation（50 步撤销/重做），不改变静态 `track.gain`/`track.pan`、不删轨道/媒体、无隐藏字段；缺失轨/空或无效 lanes 返回失败不提交。
5. 自动化对话框（`AutomationDialog.tsx`）：
   - 摘要 `data-auto-summary`、忽略警告 `data-auto-ignored-notice`（ignoredCount>0 时）、空状态 `data-auto-empty`；
   - lane 卡片 `data-auto-lane[data-param][data-enabled][data-point-count]` 显示音量（CC7）/声像（CC10），`data-auto-lane-enabled` 切换整 lane 忽略/恢复（忽略不参与有效点数/试听/接受）；点行 `data-auto-point-row[data-param][data-index][data-time][data-value]`、数字输入 `data-auto-point-value` 编辑 CC 0..127、`data-auto-point-delete` 删除；
   - `data-auto-audition` 仅用目标轨临时克隆（带当前有效 lanes、无静音/独奏）与目标轨 clips 调 `AudioEngine.playRange` 试听，不改工程；播放中显示停止试听，关闭/卸载停止并清定时器；无片段/无轨给出错误；
   - `data-auto-accept` 显示有效点数并接受当前有效 lanes；关闭/放弃不写工程。
6. 演奏台 UI（`PerformanceWorkspace`）：
   - 常显自动化条 `data-perf-automation-bar`：录制按钮 `data-perf-auto-record`（需已有 MIDI 轨目标，与 Take 预览/Step/普通录制/已有草稿互斥锁定）、音量滑杆 `data-perf-auto-volume` 0..127、声像滑杆 `data-perf-auto-pan` 0..127（64 居中），滑杆经 `liveInputRouter.handleControlChange(7/10,value)` 与外部 MIDI 共用录制路径；
   - 状态 `data-perf-auto-status[data-auto-recording][data-auto-events][data-auto-ignored]` 显示录制耗时/事件/忽略数或提示/已写入通知；错误 `data-perf-auto-error`；停止录制打开对话框，接受后关闭并显示“已写入轨自动化：N 点（音量 CC7 / 声像 CC10）→ 轨名”；事件出口挂 `setAutomationSink(automationRecorder)`，卸载清空/`cancel()`。
7. 自动测试：
   - `src/audio/__tests__/automation.test.ts` 4 项（映射/白名单/显示往返；规范化；插值与 gain/pan 评估；共享调度窗口/中段/无自动化）；
   - `src/performance/__tests__/automationRecorder.test.ts` 3 项（CC7/CC10 绝对时间/clamp/事件与忽略计数；20ms 合并与固定时长；稀疏构建/去重/cancel/CC 显示）；
   - `src/components/performance/__tests__/AutomationDialog.test.tsx` 2 项 SSR（lane/点/忽略提示/试听接受；空状态禁用）；
   - `src/state/__tests__/automationState.test.ts` 2 项（单次 commit/撤销/重做/schema v9 往返/静态参数不变；缺失/非 MIDI/空无效拒绝不提交）；
   - 更新 `schema.test.ts` v9 往返与 v8→v9 迁移 1 项、`inputRouter.test.ts` CC7/CC10 转发/忽略 1 项、`midiInput.test.ts` 白名单断言；全量测试、typecheck、build 通过。
8. Electron 实测：全新工程导入 8 音符 MusicXML（已有 MIDI 轨）→ 演奏页选已有轨目标 → 自动化条初始 127/64 → 录制后依次移动音量 100/40、声像 20/110（4 事件/忽略 0）→ 停止打开对话框摘要/2 lane 各 2 点/接受 4 点 → 编辑 volume 首点 CC80 → 忽略 volume lane（有效 2/4/接受 2 点）→ 恢复（4/4/接受 4 点）→ 试听（停止试听、无错误）→ 停止试听 → 接受显示“已写入轨自动化：4 点（音量 CC7 / 声像 CC10）→ Follow Lead” → 另存独立临时工程校验 `version=9` 与两条 automation lane/编辑后点值；无 console error/warning，基准工程不被触碰。
9. 文档回写：B4 spec + B4-2 执行记录 + performance-deck 主 spec/总体设计/路线现状/README/specs 索引；明确 schema v9 迁移/旧工程兼容与首切片限制（仅 MIDI 轨 UI、无图形曲线/平滑/量化、CC1/弯音/触后忽略、整轨覆盖接受）。

### 后续增强 - B4-2b 自动化曲线编辑与平滑/量化首切片（已完成 2026-12-20）

> 独立 spec：[automation-curve](../261220-automation-curve/requirements.md)；执行记录：[B4-2b 自动化曲线编辑与平滑量化执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)。

- 纯函数 `src/audio/automation.ts`：`AutomationGrid`/`AUTOMATION_GRID_OPTIONS`/`automationGridSeconds`（off null、1/4·1/8·1/16、tempo clamp 20..300/非法回退 120）；`addAutomationPoint/updateAutomationPoint/deleteAutomationPoint`（保持 lane 顺序/允许空 lane、同时间保留新点、非法忽略、不修改输入）；`quantizeAutomationLanes`（网格倍数 round/同格合并保留最后/无效网格回退规范副本）；`smoothAutomationLanes`（内部点邻点均值混合、首末不变、strength clamp 0..1 默认 0.5、passes 1..8、<3 点不变、不修改输入）；
- `AutomationDialog`：每 lane SVG 曲线 `data-auto-curve`（背景点击添加点、5×5 网格、`data-auto-curve-line` 区间外保持延伸、`data-auto-curve-point` 圆点 pointer capture 拖动并限制相邻点 ±0.02s）、`data-auto-add-point`「＋点」中点添加；工具栏 `data-auto-tools`（`data-auto-quantize-grid`/`data-auto-quantize`、`data-auto-smooth-strength` 25/50/75%/`data-auto-smooth`、`data-auto-edit-notice`）；点行 CC 输入/删除改用纯函数 helpers；保留忽略/试听/接受/空状态；仅内存草稿不写工程；新增 `.automation-tools/.automation-edit-notice/.automation-add-point-btn/.automation-curve*` CSS；
- 测试：`automation.test.ts` 4→8 项、`AutomationDialog.test.tsx` 2 项 SSR 更新；全量 **64 文件 / 302 项通过**、typecheck/build 通过；Electron 实测录制 7 点→2 曲线同步→点击加第 5 点（约 0.71s/CC104）→拖动第 2 点降值（约 CC46）→平滑 75%→量化 1/8 全部落 0.25 倍数→声像＋点/删点→接受 5 点，无日志/基准未触碰；
- 不改 schema v9/播放调度/导出/依赖；仍仅 MIDI 轨自动化 UI，曲线缩放/撤销栈/音频轨自动化/CC1/弯音/触后参数扩展留后续。

### 后续增强 - B4-2c 音频轨自动化手动编辑器首切片（已完成 2026-12-20）

> 独立 spec：[track-automation](../261220-track-automation/requirements.md)；执行记录：[B4-2c 音频轨自动化编辑器执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)。

- 背景：schema v9 `AudioTrack.automation?` 与实时 `AudioEngine`/离线 `Bounce` 的 `scheduleTrackAutomationOnParams` 调度本已对所有轨道通用；B4-2 录制入口仅在演奏台 MIDI 轨、accept 仅 MIDI 轨；本切片补任意轨道手动编辑器与音频轨接受；
- Store：`acceptTrackAutomation` 接受任意已存在轨道（MIDI/音频），其余规范化/非空有效/单次 commit/撤销重做/静态 gain·pan 不变/空无效拒绝逻辑保持；schema v9 往返保留音频轨 automation；
- `TrackAutomationHost.tsx`：监听 `mondo:openTrackAutomation`，用轨道现有 automation + 缺失补空 lane（volume/pan）构造草稿（`startTime=0`、`durationSec=max(2,轨道 clips 最晚结束,已有点+0.5)`、当前 tempo/timeSig），打开 `AutomationDialog mode="track"`；接受成功后关闭、关闭/放弃不写工程、轨道删除清理；
- `TrackHeader.tsx`/`App.tsx`/CSS：所有轨道头新增 `AUTO` 按钮 `data-track-automation-open[=trackId]`（selectTrack + 派发事件、已有 automation 时 active 高亮），App 挂载宿主；不新增 Mixer 视图；
- `AutomationDialog mode="track"`：标题“轨道自动化（CC7 音量 / CC10 声像）”、摘要“轨道名·区间·有效点·原有”、始终显示空曲线 lane（可点击/＋点添加）、轨道空状态/底部提示/通用目标轨错误；复用 B4-2b 曲线/点/平滑/量化/忽略/试听临时克隆目标轨（含音频轨 clip）/接受有效 lanes；
- 测试：`automationState.test.ts` 2→3 项（新增音频轨接受/静态 gain·pan 不变/schema v9 往返/undo·redo）；`AutomationDialog.test.tsx` 2→3 项（轨道模式空 lanes SSR）；全量 **64 文件 / 304 项通过**、typecheck/build 通过；Electron 实测导入 MusicXML+WAV → 音频轨 AUTO 打开空编辑器 → 曲线添加 3 点（1s/0.2、3s/0.8、2s/0.5）→ 试听/停止无错误 → 接受关闭/AUTO active → 独立另存校验 `version=9` 音频轨 automation 2 lane 3 点 → 重开载入原有 3 点/加草稿第 4 点后放弃重开仍 3 点 → MIDI 轨 AUTO 同样可开手动编辑器（2 空 lane），无日志/基准未触碰；
- 不改 schema v9/播放调度/导出/依赖；不接受 0 点清除已有自动化，曲线缩放/撤销栈/CC1·弯音·触后参数扩展留后续。

### 后续增强 - B4-2d 自动化草稿撤销/重做与清除轨自动化首切片（已完成 2026-12-20）

> 独立 spec：[automation-history](../261220-automation-history/requirements.md)；执行记录：[B4-2d 自动化撤销重做与清除执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)。

- Store `clearTrackAutomation({trackId}) => {ok,removedPoints}`：缺失/无 automation/0 点失败不提交；成功单次 `updateProject('clearTrackAutomation')` 解构移除 automation、最多 50 步撤销/重做、静态 gain·pan/clips/媒体不变；schema 保持 v9；
- `AutomationDialog` 草稿点编辑历史：`lanesRef`/`historyRef`（past 30 步、future）、`applyLanes` JSON 变化检测；曲线点击添加/＋点/CC 编辑/删除/量化/平滑入历史；拖动圆点 pointerDown 保存起始、pointerMove 实时更新不写历史、pointerUp/Cancel 与起始不同时合并为一条历史；无变化不写；工具栏 `data-auto-undo`（“↶ 撤销草稿”）/`data-auto-redo`（“↷ 重做”）空栈禁用，提示“已撤销草稿点编辑（不是工程撤销）”/“已重做草稿点编辑”；历史只作用草稿 lanes，不影响忽略状态与工程撤销；
- 轨道模式清除 UI：`onClear?: () => boolean` prop；仅 `mode==='track' && onClear && draft.pointCount>0` 显示 `data-auto-clear-track`“清除轨自动化（原有 N 点，可撤销）”；`TrackAutomationHost` 调 `clearTrackAutomation` 成功关闭/失败保留报错；清除后 AUTO 高亮移除、重开显示有效点0/原有0、无清除按钮、空曲线；
- 测试：`automationState.test.ts` 3→4 项（clear 空缺/缺失不提交、成功清 3 点/单次 commit/静态值不变/undo·redo）；`AutomationDialog.test.tsx` 3→4 项（clear 轨道 SSR+undo/redo 初始禁用）；全量 **64 文件 / 306 项通过**、typecheck/build 通过；Electron 实测导入 WAV 音频轨 → AUTO 打开空编辑器（撤销/重做禁用/无清除）→ 加 2 音量点→撤销 2→1（提示已撤销/重做可用）→重做恢复 2（提示已重做）→加 1 声像点→接受 3 点（AUTO active）→重开原有 3 点与清除按钮→清除（关闭/AUTO 高亮移除）→重开 0/0 无清除按钮/空曲线→编排工具栏撤销清除→重开恢复 3 点；无日志/无对话框/基准未触碰；
- 不改 schema v9/引擎/离线调度/依赖；草稿历史不跨会话、不含 lane 忽略状态；曲线水平缩放/CC1·弯音·触后参数扩展仍留后续。

## 需求 6 - B4-3 外部 MIDI Clock 同步 / 基础 MPE / 外接控制器映射首切片（已完成 2026-12-20；真实硬件人工验收后补）

> 实现与验证见 [B4-3 MIDI 同步与 MPE 与控制器映射执行记录](../../discuss/20261220-演奏台B4-3-MIDI同步与MPE与控制器映射执行记录.md)。

**用户故事：** 作为用户，我希望演奏台能以手动开关接收外部 MIDI Clock 并跟随 Start/Continue/Stop 驱动播放、在需要时显式采用外部 BPM；可选择基础 MPE 下区让成员通道音符独立弯音并查看压力表达；可把外接 CC 旋钮/推子手动映射到音量/声像白名单参数，且不强制启用、不隐藏写工程。

### 验收标准

1. 评估结论（已落执行记录）：Chromium/Electron Web MIDI 以 `{sysex:false}` 暴露原始短消息与系统实时单字节，无原生 MIDI Clock 同步/MPE zone 配置；首切片在渲染进程自行解析实时消息/成员通道路由，符合不引入原生 Node MIDI 库约束；真实 USB MIDI Clock 与 MPE 硬件人工验收因无设备后补，不造假通过。
2. 实时消息解析与 Clock 追踪：
   - `midiMessages.ts` 新增 `MidiClockMessage='clock'|'start'|'continue'|'stop'` 与 `parseMidiClockMessage` 仅识别 `0xF8/0xFA/0xFB/0xFC`，其他 system 消息保持原 `parseMidiMessage` ignored 语义；
   - `midiClock.ts` `MidiClockTracker`（可注入时钟/订阅）：`MIDI_CLOCK_PULSES_PER_BEAT=24`、超时 0.6s、BPM clamp 20..300；最近最多 24 个有效间隔中位数估计 BPM（>0.5s 清空、<0.0005s 忽略）；`start` 清脉冲/拍位置/间隔并 running、`continue` 保留拍位置并 running、`stop` 保留拍位置/继续可估计 BPM；仅 running 累加 `runningPulses`、`beatPosition=runningPulses/24`；禁用忽略全部消息；`getSnapshot` 计算 receiving 超时。
3. MIDI 服务接入：`MidiInputSnapshot` 新增 `realtimeCount` 与 `mpe: MpeSnapshot`；`setClockSink`；Clock 实时消息先于普通解析路由、不受通道过滤影响、不计 ignored，`clock` 刷新节流约 80ms、`start/continue/stop` 立即通知；connect/disconnect/权限关闭/不支持路径重置 `realtimeCount` 与 MPE；MPE 开关/成员事件/通道弯音/压力监控按第 5 条接入；CC 统一走 `InputRouter.handleControlChange(controller,value,channel) => boolean`（命中显示标签、未命中保持 CC1 显示/其他 CC 忽略计数且不重复通知 ignored）。
4. 外接控制器映射：
   - `controllerMapping.ts`：`ControllerMapping{id,controller(0..127),channel:'all'|0..15,parameter:'volume'|'pan',enabled}`；默认 `volume` CC7 all、`pan` CC10 all（与 B4-2 兼容）；`normalizeControllerMappings` 清洗/clamp/按 id 去重保留最后/保序；`resolveControllerMapping` 精确通道优先于 all、同级首个启用项；`resolveControllerAutomation` 用 `mapMidiCcValueToAutomation`（volume `cc/127`；pan 中心 64=0.5 且整数往返可逆）；`findControllerMappingConflicts` 检出同 CC 且通道重叠（同通道或任一 all）的启用映射；
   - `Audio/automation.ts` 抽取 `mapMidiCcValueToAutomation(parameter,ccValue)` 并保持 `mapMidiCcToAutomation` 旧行为；`InputRouter` 新增 `setControllerMappings/getControllerMappings`，`handleControlChange` 使用当前映射并返回命中布尔值，命中 `emitAutomation(...,'midi')`、未命中 `ignored('CC<n>')`；
   - 映射配置仅当前会话内存，不持久化、不改 schema；如需跨会话保存须显式升 schema 并迁移/回滚测试。
5. 基础 MPE（Lower Zone）：
   - `mpe.ts`：主通道 0 / 成员通道 1..15（显示主 ch1 / 成员 ch2–16）；`MpeMonitor` 成员音符按通道:音高去重、活动通道排序、最近成员通道/弯音(-1..1 clamp)/压力(0..127 clamp)、分类计数；关闭/重置空快照；
   - `LiveInstrumentRuntime` 新增可选 `setChannelPitchBend/clearChannelPitchBends` 与 `noteOn/noteOff` 可选 `channel` 参数；voice 记录通道、`channelBends` 表按同一公式应用 `(globalBend+channelBend)` 与全局弯音叠加（首切片沿用 ±2 半音）；`noteOff` 优先匹配通道；prepare/setConfig/allNotesOff 清通道弯音；`InputRouter` 传 `channel` 并暴露 `setChannelPitchBend/clearChannelExpression`；
   - 成员通道 pitch bend 不发全局弯音、不改全局 `pitchBend` 监控；成员通道触后仅监控/计数不发声变化；主通道/非成员通道走原路径；关闭 MPE 清通道弯音。
6. 演奏台 UI（`PerformanceWorkspace`、`styles/index.css`）：
   - 外部时钟条 `data-perf-midi-clock-bar[data-clock-enabled][data-clock-receiving][data-clock-state]`：手动开关 `data-perf-midi-clock-toggle`（默认关）、状态 `data-perf-midi-clock-status[data-clock-messages][data-clock-pulses][data-clock-beats][data-clock-playing][data-clock-paused]`（未启用/等待时钟…/运行中·脉冲/拍/信号超时·最近 BPM）、`data-perf-midi-clock-bpm`、工程 BPM `data-perf-midi-clock-project-bpm`、`data-perf-midi-clock-apply-bpm`（无 BPM 禁用）、提示与 `data-perf-midi-clock-notice`；
   - 同步规则：启用后 Start 先停再从 0 播放、Continue 未播放时从当前播放头继续、Stop 停止并保留播放头；关闭同步时停止外部 owned 播放并保留播放头并提示；录制/Take 预览/自动化进行中只监控不驱动传输（提示）；“应用外部 BPM”显式经可撤销 `setProjectTempo(clamp round 20..300)` 写入并提示，不自动改写；卸载禁用追踪器并停止 owned 播放；100ms 刷新 receiving 超时；
   - MPE 条 `data-perf-mpe-bar[data-mpe-enabled][data-mpe-note-count][data-mpe-active-channels]`：开关 `data-perf-mpe-toggle`（默认关）、状态 `data-perf-mpe-status[data-mpe-last-channel][data-mpe-last-bend][data-mpe-last-pressure]` 显示活动成员音符/通道/最近弯音/压力，关闭显示关闭说明；
   - 控制器映射条 `data-perf-ctrl-map-bar`：音量/声像行 `data-perf-ctrl-map-row[=id]`，`data-perf-ctrl-map-cc` 0..127 下拉（带常用 CC 名称）、`data-perf-ctrl-map-channel`（全部/1–16）、`data-perf-ctrl-map-enabled`，冲突行显示 `data-perf-ctrl-map-conflict`“同源冲突”；`data-perf-ctrl-map-reset` 恢复默认；不写工程提示；CSS `.perf-sync-bar/.perf-mpe-bar/.perf-ctrl-map-bar/.perf-ctrl-map-*`。
7. 自动测试：
   - 新增 `midiClock.test.ts` 3 项（实时解析/禁用忽略/100 BPM 估计/Start·Continue·Stop 拍位置与超时/禁用重置/订阅；BPM clamp 与大间隔重置）；`controllerMapping.test.ts` 3 项（默认与清洗/去重；精确通道优先/启用/映射值；冲突检测）；`mpe.test.ts` 2 项（主成员识别/禁用忽略；音符去重/活动通道/弯音压力 clamp/clear/关闭重置）；
   - 更新 `midiInput.test.ts`（11→14 项）：Clock 实时路由与计数/断开 sink 仍计数；MPE 成员音符/通道弯音/压力/关闭清理与主通道全局弯音；任意映射 CC 通道匹配/未命中忽略；`liveInstrumentRuntime.test.ts`（8→9 项）：成员通道独立弯音与全局叠加/通道 noteOff/清通道弯音；全量测试/typecheck/build 通过且无新依赖。
8. Electron 实测：全新工程导入 8 音符 MusicXML → 页面内存注入模拟 MIDI 设备 → 演奏页初始时钟关闭/MPE 关闭/默认映射 CC7·CC10；启用时钟后 Start + 26 × Clock 约 25ms → 状态运行/脉冲 26/约 1.08 拍/BPM 估计并可用、播放状态 true；应用外部 BPM → 工程速度取整写入与可撤销提示；Stop → 停止/播放 false；Continue + Clock → 恢复运行/拍位置续接/播放 true；运行中关闭同步 → 停止外部 owned 播放并提示；MPE 下区 ch2 C4/ch3 E4 + ch2 弯音最大 + 压力 80 → 活动 2 音/通道 ch2·ch3/键位高亮/最近 ch2/+1.00/80，分通道 NoteOff 递减至 0，关闭恢复关闭说明；映射 volume→CC11 通道 2、pan→CC11 出现两行冲突、pan 改回 CC10 冲突消失；开始自动化录制，ch1 CC11 忽略、ch2 CC11 100 音量点、CC10 64 声像点、CC1 忽略 → 事件 2/忽略 2；停止对话框摘要有效点 2/2/忽略 2、音量 CC100、声像 CC64；放弃不写工程、无已写入通知、无错误；恢复默认映射回 CC7/CC10 all；无 console error/warning，基准工程未触碰。
9. 文档回写：B4 spec + B4-3 执行记录 + performance-deck 主 spec/总体设计/路线现状/README/specs 索引；明确 Clock 首切片不做相位锁定/动态变速重排、MPE 仅 Lower Zone 独立弯音/触后监控、映射仅会话内存不改 schema v9、真实硬件人工验收后补。

## 需求 7 - B4-4 采样层/物理建模音源评估（仅调研，已完成 2026-12-20）

> 评估与决策见 [B4-4 音源评估](../../discuss/20261220-演奏台B4-4-音源评估.md)。

- 在离线/零付费约束下评估采样层/round-robin/velocity layers、更丰富内置合成、简化物理建模（Karplus-Strong/模态谐振器/FM 等）的许可、包体、CPU/离线可行性与体验收益；不新增默认依赖、不捆绑付费采样包/大型 SoundFont；
- 已记录评估结论与明确决策：不捆绑第三方采样包/付费库、不引入原生 VST 或新引擎 API；保留内置 4 波形合成、GM 鼓组合成、采样器与用户 SF2；后续质量优先方向为内置合成参数增强与单目标乐器简化物理建模原型（需另立 spec 与基准/许可/schema 前置条件）；本切片无代码/schema/依赖变更。

## 范围外

- 原生 VST/AU、原生 MIDI 驱动/Node 原生 MIDI 库（除非 Web MIDI 实测不可用后另评估）；
- 云端模型/付费音源/无确认的 AI 自动写轨或替代演奏；
- 物理建模级音源与捆绑付费采样包；
- 改动风格改编冻结范围；
- 跨 Take 自动合并/叠加、多 Take 原始事件持久化/跨会话恢复不在当前完成范围（B4-1a 循环叠录、B4-1b1 Punch、B4-1b2 Step 输入、B4-1b3 多 Take 保留首切片、B4-2 CC7/CC10 自动化首切片、B4-3 Clock/MPE/控制器映射首切片与 B4-4 音源评估调研已分别完成）；B4-2 后续增强（CC1/弯音/触后目标参数、曲线水平缩放/平移）、B4-3 后续增强（Clock 相位锁定/动态变速重排、Upper Zone/多 Zone、±48 半音与触后/CC74 发声映射、映射持久化、真实硬件人工验收）与 B4-4 后续实际音源集成均不在当前完成范围。

## 依赖与约束

- 复用现有 `AudioEngine` 实时/预览/离线链路、`LiveInstrumentRuntime`、`InputRouter`、`PerformanceTake`/`recorder.ts`/`take.ts`、`TakePreviewCard`、`acceptPerformanceTake`；实时与离线音色参数一致；
- B4-1 各切片保持不修改工程 schema v8、不新增持久化字段（`loopOverdub`/`punchRange`/Take 草稿均仅内存）；B4-2 为持久化轨道自动化**显式升 schema v9**（`PersistedTrack.automation?`），提供 v8→v9 迁移、往返与撤销/回滚测试，旧 v8 工程加载后 `automation` 缺省未定义、无隐藏字段；B4-3 保持 schema v9 不新增字段（时钟/MPE/控制器映射均会话内存，BPM 应用走既有可撤销 `setProjectTempo`）；B4-2b 仅扩展自动化内存草稿编辑/纯函数，不改 schema v9/播放调度/依赖；B4-2c 放宽 acceptTrackAutomation 到音频轨并新增手动编辑器，不改 schema v9/播放调度/依赖；B4-2d 新增 clearTrackAutomation 与草稿撤销/重做/清除 UI，不改 schema v9/引擎/调度/依赖；B4-4 调研不新增依赖/代码/字段；后续需要持久化必须显式升版本 + 迁移/测试；
- 接受 Take 仍走普通 MIDI clip + 50 步撤销；调试/录制/预览不自动写工程；不修改/删除磁盘媒体；
- UI 改动必须 Electron/CDP 实测并记录；不新增 Mixer 视图；每阶段需 `pnpm typecheck`、`pnpm test`、`pnpm build` 通过并回写文档。
