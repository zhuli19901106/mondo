# 实施计划：演奏台 B4 进阶能力（performance-deck-b4）

> 状态：**B4-1 全部首切片已完成（B4-1a 循环叠录、B4-1b1 Punch 区间替换、B4-1b2 Step 输入、B4-1b3 多 Take 保留；2026-12-20）**；**B4-2 CC/调制自动化首切片（CC7 音量 / CC10 声像，schema v9；2026-12-20）已完成**；**B4-2b 自动化曲线编辑与平滑/量化首切片已完成（2026-12-20）**；**B4-2c 音频轨自动化手动编辑器首切片已完成（2026-12-20）**；**B4-2d 自动化草稿撤销/重做与清除轨自动化首切片已完成（2026-12-20）**；**B4-3 外部 MIDI Clock 同步/基础 MPE/外接控制器映射首切片已完成（2026-12-20，真实硬件人工验收后补）**；**B4-4 音源评估调研完成（2026-12-20，仅调研不集成）**
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每完成一个切片需跑 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI/实时音频需 Electron 实测并回写执行记录。

## 阶段 B4-1a - 循环叠录首切片（已完成 2026-12-20）

- [x] 模型与 Recorder：`events.ts` 新增 `PerformanceTakeLoopOverdub` 与可选 `PerformanceTake.loopOverdub`；`recorder.ts` 支持 `overdubLoopLengthSec`、`stop()` 生成 `loopOverdub{loopLengthSec, passCount(1..64)}`、绝对时间事件不单遍截断、只读 `peek()`、`cancel()`/普通 Take 清理元数据。
- [x] 转换 `take.ts`：`loopPassIndices` 按遍过滤、`loopTruncated` 统计；先跨遍配对 noteOn/noteOff/踏板，再折回循环时间线、跨循环末端截断并中文警告、循环末量化回绕；`takeClipDuration` 对叠录返回循环长度（clamp 0.25..600）；非叠录行为不变。
- [x] 已录层监听：`AudioEngine.schedulePreviewMidiNotes(track, notes, atCtxTime): {stop}`（兼容旧 `previewMidiNotes`）；`PerformanceWorkspace` 在循环边界调度 `recorder.peek()` + 前遍转换监听，显示“已录监听 N 层”`data-perf-overdub-monitor`；停止/取消/异常/卸载清 timer 并 stop 句柄。
- [x] 录制条 UI：新增「循环叠录」`data-perf-loop-overdub`，与「循环区间单遍」互斥、仅有效循环可用、无效/清除自动取消；叠录不自动停止、手动停止进预览；状态显示“● 叠录中 · 第 N 遍 · x.xs”及 `data-perf-record-pass`/`data-perf-overdub`；更新循环字段提示。
- [x] `TakePreviewCard` 叠录层：根节点 `data-take-overdub*`；叠录 meta/循环末收尾统计；层 chips `data-take-layer[data-pass][data-muted]` 静音/恢复、`data-take-layers-restore` 全部恢复；原始/量化/试听/接受/Seed 跟随有效层音符数；CSS `.take-overdub-*` / `.perf-overdub-monitor`。
- [x] 自动测试：`src/performance/__tests__/overdub.test.ts` 6 项（折回/跨边界截断+警告/层过滤+空层/量化回绕/Recorder 元数据+peek/普通 Take+cancel）；`TakePreviewCard.test.tsx` 新增叠录 SSR 1 项；全量 `pnpm test` **54 文件 / 259 项通过**、`pnpm typecheck`、`pnpm build` 通过。
- [x] Electron 实测：全新工程 → 演奏页 → 临时正弦波预设 → 循环 0–2s → 循环叠录 → 第 1 遍 C4（第 1 遍/监听 0 层）→ 跨 2s 第 2 遍/监听 1 层 → 第 2 遍 D4 → 手动停止 → 预览卡 2 遍 2 音（每层 1 音）→ 静音第 1 遍得 1 音/参与 1/2 → 全部恢复 2 音 → 接受新建轨 → 钢琴卷帘 2 音符 MIDI 片段 → 返回编排 1 轨/1 MIDI clip；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-result.json`（`ok:true`），截图 `watch-180..181`。
- [x] 文档回写：[B4-1 执行记录](../../discuss/20261220-演奏台B4-1循环叠录执行记录.md) + B4 spec + performance-deck 主 spec/总体设计/路线现状/README/specs 索引。

## 阶段 B4-1b1 - Punch 区间替换首切片（已完成 2026-12-20）

- [x] 模型与纯函数：`events.ts` 新增内存 `PerformanceTake.punchRange`；`take.ts` `takeClipDuration` 对 Punch 返回区间长度；新增 `src/performance/punch.ts` `removeNotesInPunchRange`（目标轨 MIDI clip 区间内音符移除、区间外保留、跨边界左/右段裁剪或拆分、残片 <0.01s 丢弃、清理后空 clip 移除、其他轨/音频 clip 不变、不修改输入、无效区间返回原样拷贝）。
- [x] store `acceptPerformanceTake`：输入可选 `punchRange`、返回可选 `punch` 统计；新 clip 起点=区间起点/时长覆盖区间、音符按 startTime 差异平移、清理旧 clip 后与新 clip 单次 commit/撤销；不写 schema v8、不删轨道/媒体；无 punchRange 保持 B1。
- [x] 演奏台 UI：新增「区间替换（Punch）」`data-perf-punch`（复用循环起止区间，仅有效循环且目标为已有 MIDI 轨可用；与单遍/叠录互斥；临时预设/清除循环/无效区间自动取消）；Punch 从区间起点单遍录制到终点自动停止，状态“● Punch 录制中 · x.xs”/`data-perf-punch=true`；`finishTakeRecording` 附加 `punchRange`；接受后状态条显示替换区间与清理/裁剪数。
- [x] 预览卡：根节点 `data-take-punch*`；徽标“Punch 预览”；`data-take-punch-meta` 说明替换区间/区间外保留/单次提交可撤销；接受按钮“接受并替换区间（N 音）”；CSS Punch 配色；非 Punch 渲染保持原样。
- [x] 自动测试：`punch.test.ts` 4 项（清理/跨界拆分/非零 offset/空 clip/无效区间/时长）；`performanceTake.test.ts` 新增 Punch 单次提交与 undo/redo 1 项；`TakePreviewCard.test.tsx` 新增 Punch SSR 1 项；全量 `pnpm test` **55 文件 / 265 项通过**、`pnpm typecheck`、`pnpm build` 通过。
- [x] Electron 实测：全新工程导入 8 音符 4s MusicXML → 演奏页选已有轨目标 → 循环 0–1s → 勾选 Punch → 单遍自动停止 → 预览 Punch 预览/接受并替换区间（1 音）/0.00s–1.00s/区间外保留 → 接受状态“已替换区间 0.00–1.00s（清理 2 音）” → 钢琴卷帘新 clip 1 个音符 → 返回编排 1 轨/2 MIDI clip；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-punch-result.json`（`ok:true`），截图 `watch-182..183`。
- [x] 文档回写：[B4-1b Punch 执行记录](../../discuss/20261220-演奏台B4-1b-Punch区间替换执行记录.md) + B4 spec + performance-deck 主 spec/总体设计/路线现状/README/specs 索引。

## 阶段 B4-1b2 - Step 输入首切片（已完成 2026-12-20）

- [x] 纯 TS 控制器 `src/performance/stepInput.ts`：`StepGrid`/`STEP_GRID_OPTIONS`/`stepGridSeconds`；`StepInputController implements RoutedPerformanceSink`（`setConfig` clamp、noteOn/noteOff/oneShot/sustain、同键去重、同音高和弦去重、全部松开提交和弦并自动推进、`source:'step'` + 固定力度 + 成对 noteOn/noteOff、`cursorSec` 与 `stepsAdvanced` 独立、`skipStep/clearPending/undoStep/clear/getEvents/getSnapshot/subscribe/buildTake`）。
- [x] 演奏台接入：录制条「Step 输入」`data-perf-step-toggle`（录制/预览中禁用，开启时普通录制按钮禁用）；路由事件出口切换 `stepMode ? stepInput : recorder` 并在切换时 `allNotesOff`/清 pending；Step 控制条 `data-perf-step-bar`（步长/时值/力度、状态 `data-perf-step-status[data-step-*]`、回退/休止跳过/清除/生成 Take 预览、提示文案、CSS）；`handleStepToTake` 用 Router 目标预设与当前播放头生成 B1 兼容 Take 进入既有预览卡；接受清空 Step 草稿/id、拒绝保留草稿、重录清空草稿并停留 Step 模式；不写工程 schema。
- [x] 自动测试 `src/performance/__tests__/stepInput.test.ts` 5 项（网格/配置 clamp；单音/和弦/固定力度/source/订阅；去重/oneShot/skip/undo/clear；buildTake 空/两音与 B1 转换；改 tempo/网格 cursor 保持）；全量 `pnpm test` **56 文件 / 270 项通过**、`pnpm typecheck`、`pnpm build` 通过。
- [x] Electron 实测：全新工程游玩页选临时正弦波预设 → 勾选 Step 输入 → 改力度 96 → 按住 `a`/`s` pending=2/已录 0 → 全部松开提交 2 音/stepIndex=1/cursor=0.25 → 按 `d` 得 3 音/0.50 → 回退 2 音/0.25 → 再按 `d` 恢复 3 音/0.50 → 休止跳过 stepIndex=3/cursor=0.75 → 生成 Take 预览（3 音/6 事件/录制 0.75s/量化后 0.75s/接受写入（3 音））→ 接受后草稿清空（0 音/0.00s）、新建轨写入 → 钢琴卷帘 3 音符 MIDI 片段 → 编排 1 轨/1 MIDI clip；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-step-result.json`（`ok:true`），截图 `watch-184..185`。
- [x] 文档回写：[B4-1b2 Step 输入执行记录](../../discuss/20261220-演奏台B4-1b-Step输入执行记录.md) + B4 spec + performance-deck 主 spec/总体设计/路线现状/README/specs 索引。

## 阶段 B4-1b3 - 多 Take 保留/选择/丢弃首切片（已完成 2026-12-20）

- [x] 纯函数 `src/performance/takeLibrary.ts`：`MAX_RETAINED_TAKES=8`、`RetainedTakeKind`/`RetainedTakeEntry`、`isStepTake`、`takeKind`（Punch→Overdub→Step→Take）、`takeKindLabel`（Take/叠录×N/Punch/Step）、`summarizeTakeForLibrary`（未量化 noteCount + `takeClipDuration` 时长）、`addRetainedTake`（去重/上限丢最旧）、`removeRetainedTake`、`selectRetainedTake`（移出选中，若活跃不同则保留活跃实现交换/替换；缺失 null）。
- [x] `TakePreviewCard` 可选 `onPark`：传入时显示「保留待选」`data-take-park`（空/提交中禁用），未传保持原渲染；`PerformanceWorkspace` 仅内存 `retainedTakes` 状态与 `handleParkTake/handleSelectRetainedTake/handleDeleteRetainedTake/handleClearRetainedTakes`；Step 来源停车清 Step 草稿/id；`handleStepToTake` 在 `take!==null` 时禁用；保留列表条 `data-perf-takes-bar` + 单条 `data-perf-retained-take[data-take-id][data-kind][data-note-count]` + `data-perf-retained-select/delete` + `data-perf-takes-clear`；CSS `.perf-takes-bar/.perf-retained-*`；接受/拒绝/重录仍只作用于当前活跃 Take。
- [x] 自动测试：`src/performance/__tests__/takeLibrary.test.ts` 2 项（四类摘要/时长/kind/label；去重/上限/删除/选择与交换/同 id 不重复/缺失 null）；`TakePreviewCard.test.tsx` 新增 onPark 显示/缺省不显示 1 项；全量 `pnpm test` **57 文件 / 273 项通过**、`pnpm typecheck`、`pnpm build` 通过。
- [x] Electron 实测：全新工程演奏页临时正弦波预设 → 录第 1 个单音 Take → 预览 1 音/有保留按钮 → 保留待选（卡关闭、录制恢复、列表 1 条 take/1 音）→ 录第 2 个 2 音和弦 Take → 保留（列表 2 条：1 音、2 音）→ 选第 1 条载入预览 1 音/列表剩 2 音 → 选剩余条载入预览 2 音/列表剩 1 音（交换）→ 删除剩余保留条（列表隐藏、预览仍 2 音）→ 接受 2 音 Take（新建轨写入）→ 钢琴卷帘 2 音符 MIDI 片段 → 编排 1 轨/1 MIDI clip；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-takes-result.json`（`ok:true`），截图 `watch-186..188`。
- [x] 文档回写：[B4-1b3 多 Take 保留执行记录](../../discuss/20261220-演奏台B4-1b3-多Take保留执行记录.md) + B4 spec + performance-deck 主 spec/总体设计/路线现状/README/specs 索引。

## 阶段 B4-2 - CC/调制自动化录制与回放（已完成 2026-12-20）

> 首切片决策：白名单 CC7 音量（0..1 增益乘数）与 CC10 声像（0..1→-1..1，中心 CC64 精确 0.5 且整数 CC 往返显示一致）；CC1 调制/其他 CC/弯音/触后识别后安全忽略/计数；20ms 点合并 + 线性插值，无额外平滑/量化；显式 schema v9（`AudioTrack.automation?`，旧 v8 工程迁移 automation 缺省未定义）；实时 AudioEngine 与离线 Bounce 共用 `scheduleTrackAutomationOnParams`。

- [x] 纯模型/映射/共享调度 `src/audio/automation.ts`：`TrackAutomationParameter/Point/Lane` 与 `AudioTrack.automation?`；`mapMidiCcToAutomation`（仅 CC7/CC10、非法返回 null）、`automationValueToMidiCc`（CC10 分段逆映射）、`normalizeTrackAutomation`、`automationLaneValueAt`、`evaluateTrackAutomationAt`、`scheduleTrackAutomationOnParams`；`AudioEngine.scheduleWindow` 与 `Bounce.bounceProject` 接入同一调度，无自动化行为不变。
- [x] Schema v9 显式迁移：`PROJECT_SCHEMA_VERSION=9`、`PersistedTrack.automation?`、`toPersisted/fromPersisted` 规范化、`migrateV8ToV9` 清洗旧轨 automation；新增 roundtrip + v8→v9 旧工程加载测试。
- [x] 事件路由与录制器：`RoutedAutomationEvent/Sink`；`InputRouter.setAutomationSink/emitAutomation/handleControlChange/notifyAutomationIgnored`；`MidiInputService` CC7/CC10 转发自动化、CC1/其他 CC/弯音/触后通知忽略并保留既有显示/弯音/延音；`PerformanceAutomationRecorder`（可注入时钟、20ms 合并保留最新值/推进时间、绝对工程时间 lanes、固定时长 clamp、ignoredCount、cancel、`automationPointCc`）。
- [x] Store `acceptTrackAutomation`：仅存在 MIDI 轨、规范化非空有效 lanes、一次 `updateProject('acceptTrackAutomation')` 替换 automation（深拷贝、50 步撤销/重做、不改变静态 gain/pan、不删轨/媒体）；无效输入失败不提交。
- [x] `AutomationDialog`：摘要/忽略警告/空状态、volume/pan lane 点列表、逐点 CC 值编辑/删除、整 lane 忽略/恢复（有效点数联动）、试听仅目标轨临时克隆（`playRange`，不改工程、停止/清理）、接受有效 lanes、关闭/放弃不写工程、错误提示与 CSS。
- [x] 演奏台接入：常显 `data-perf-automation-bar`（`data-perf-auto-record`、音量 `data-perf-auto-volume` 0..127、声像 `data-perf-auto-pan` 0..127、状态 `data-perf-auto-status[data-auto-recording][data-auto-events][data-auto-ignored]`、错误）；需要已有 MIDI 轨目标，与 Take 预览/Step/普通录制/草稿打开互斥锁定；滑杆经 `liveInputRouter.handleControlChange(7/10)`；停止打开对话框，接受显示“已写入轨自动化：N 点（音量 CC7 / 声像 CC10）→ 轨名”；事件出口挂载与卸载 `cancel()`。
- [x] 自动测试：`src/audio/__tests__/automation.test.ts` 4 项、`src/performance/__tests__/automationRecorder.test.ts` 3 项、`AutomationDialog.test.tsx` 2 项 SSR、`automationState.test.ts` 2 项；更新 `schema.test.ts` v9 往返与 v8→v9 迁移 1 项、`inputRouter.test.ts` CC7/CC10 转发/忽略 1 项、`midiInput.test.ts` 白名单断言；全量 `pnpm test` **61 文件 / 286 项通过**、`pnpm typecheck`、`pnpm build` 通过（仅既有 Bounce 动态导入警告）。
- [x] Electron 实测：全新工程导入 8 音符 MusicXML（`Follow Lead`）→ 演奏页选已有 MIDI 轨目标 → 自动化条初始 127/64 → 录制后移动音量 100/40、声像 20/110（事件 4/忽略 0）→ 停止打开对话框（摘要/2 lane 各 2 点/接受 4 点）→ 编辑 volume 首点 CC80 → 忽略 volume lane（有效 2/4/接受 2 点）→ 恢复（4/4/接受 4 点）→ 试听（停止试听/无错误）→ 停止试听 → 接受显示“已写入轨自动化：4 点（音量 CC7 / 声像 CC10）→ Follow Lead”→ 另存独立临时工程校验 `version=9` 与 volume/pan 两 lane（volume 首点 80/127）；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-automation-result.json`（`ok:true`），截图 `watch-189..191`。
- [x] 文档回写：[B4-2 CC 自动化执行记录](../../discuss/20261220-演奏台B4-2-CC自动化执行记录.md) + B4 spec + performance-deck 主 spec/总体设计/路线现状/README/specs 索引；注明 schema v9 迁移/旧工程兼容与首切片限制。

## 阶段 B4-2b - 自动化曲线编辑与平滑/量化首切片（已完成 2026-12-20）

> 独立 spec：[261220-automation-curve/tasks.md](../261220-automation-curve/tasks.md)；执行记录：[B4-2b 自动化曲线编辑与平滑量化执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)。

- [x] 纯函数 `automation.ts`：`AutomationGrid`/`AUTOMATION_GRID_OPTIONS`/`automationGridSeconds`；`addAutomationPoint/updateAutomationPoint/deleteAutomationPoint`；`quantizeAutomationLanes`；`smoothAutomationLanes`（不改输入、clamp、边界行为与测试覆盖）。
- [x] `AutomationDialog.tsx`：每 lane SVG 曲线（点击背景加点、5×5 网格、折线区间外延伸、圆点 pointer capture 拖动限制相邻点 ±0.02s）、＋点按钮；工具栏量化网格/量化按钮、平滑强度/平滑按钮、编辑提示；点行 CC 输入/删除接纯函数；仅内存草稿；CSS `.automation-tools/.automation-edit-notice/.automation-add-point-btn/.automation-curve*`。
- [x] 自动测试：`automation.test.ts` 4→8 项、`AutomationDialog.test.tsx` SSR 更新；全量 `pnpm test` **64 文件 / 302 项通过**、`pnpm typecheck`、`pnpm build` 通过。
- [x] Electron 实测：导入 MusicXML → 演奏页已有 MIDI 轨目标 → 录制 7 点 → 2 曲线同步 → 点击曲线加第 5 点（约 0.71s/CC104）→ 拖动圆点降值（约 CC46）→ 平滑 75% → 量化 1/8 落 0.25 倍数 → 声像＋点/删点 → 接受 5 点；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-automation-curve-result.json`（`ok:true`），截图 `watch-195..197`。
- [x] 文档回写：[B4-2b 执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md) + 独立 spec + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；不改 schema v9/调度/依赖。

## 阶段 B4-2c - 音频轨自动化手动编辑器首切片（已完成 2026-12-20）

> 独立 spec：[261220-track-automation/tasks.md](../261220-track-automation/tasks.md)；执行记录：[B4-2c 音频轨自动化编辑器执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)。

- [x] Store `acceptTrackAutomation` 接受任意已存在轨道（MIDI/音频），缺失/空/全无效仍拒绝；单次 submit/撤销重做/静态 gain·pan 不变/schema v9 往返。
- [x] `TrackAutomationHost.tsx` 监听 `mondo:openTrackAutomation`，规范化已有 automation + 缺失补空 volume/pan lane，合成草稿（start=0、时长覆盖轨道 clips/已有点、tempo/timeSig），打开 `AutomationDialog mode="track"`；接受成功关闭/失败保留/关闭放弃不写工程；轨道删除清理。
- [x] `TrackHeader.tsx`/`App.tsx`/CSS：所有轨道头新增 `AUTO` 按钮 `data-track-automation-open[=trackId]`（已有 automation active 高亮），App 挂载宿主；`AutomationDialog` 新增 `mode='track'`（标题/摘要/空曲线 lane/轨道提示/通用错误文案），默认 `'take'` 保持兼容。
- [x] 自动测试：`automationState.test.ts` 2→3 项（音频轨接受/静态值不变/schema v9 往返/undo·redo）；`AutomationDialog.test.tsx` 2→3 项（轨道模式空 lanes SSR）；全量 `pnpm test` **64 文件 / 304 项通过**、`pnpm typecheck`、`pnpm build` 通过。
- [x] Electron 实测：全新工程导入 MusicXML + WAV → 两轨均有 AUTO → 音频轨 AUTO 打开空编辑器（2 空曲线/禁用）→ 曲线添加 3 点（约 1s/0.2、3s/0.8、2s/0.5）→ 试听/停止无错误 → 接受关闭/AUTO active → 独立另存校验 version 9 音频轨 2 lane 3 点 → 重开载入 3 点/加草稿第 4 点放弃重开仍 3 点 → MIDI 轨 AUTO 同开手动编辑器；无记录日志/基准未触碰；结果 `tmp/walkthrough/b4-track-automation-result.json`（`ok:true`），截图 `watch-198..200`。
- [x] 文档回写：[B4-2c 执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md) + 独立 spec + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；不改 schema v9/引擎/离线调度/依赖。

## 阶段 B4-2d - 自动化草稿撤销/重做与清除轨自动化首切片（已完成 2026-12-20）

> 独立 spec：[261220-automation-history/tasks.md](../261220-automation-history/tasks.md)；执行记录：[B4-2d 自动化撤销重做与清除执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)。

- [x] Store `clearTrackAutomation({trackId})`：缺失/无 automation/0 点失败不提交；成功单次 `updateProject('clearTrackAutomation')` 解构移除 automation、可撤销/重做、静态 gain·pan 不变；schema 保持 v9。
- [x] `AutomationDialog` 草稿撤销/重做：`lanesRef`/`historyRef`（past 30 步、future）、`applyLanes` JSON 变化检测；加/改/删/＋点/量化/平滑入历史；拖动 pointerDown 存起始、pointerMove 不写历史、pointerUp/Cancel 合并一条；无变化不写；工具栏 `data-auto-undo`/`data-auto-redo` 空栈禁用与提示。
- [x] 清除 UI：`onClear?` prop；轨道模式已有自动化显示 `data-auto-clear-track`“清除轨自动化（原有 N 点，可撤销）”；`TrackAutomationHost` 调 store 成功关闭/失败报错；清除后 AUTO 高亮移除/重开空曲线。
- [x] 自动测试：`automationState.test.ts` 3→4 项、`AutomationDialog.test.tsx` 3→4 项；全量 `pnpm test` **64 文件 / 306 项通过**、`pnpm typecheck`、`pnpm build` 通过。
- [x] Electron 实测：导入 WAV 音频轨 → AUTO 空编辑器（撤销/重做禁用/无清除）→ 加 2 音量点→撤销 2→1→重做恢复 2→加声像点（接受 3 点）→接受（AUTO active）→重开有效点 3/原有 3 与清除按钮→清除（关闭/AUTO 高亮移除）→重开 0/0 无清除按钮/空曲线→编排工具栏撤销清除→重开恢复 3 点；无日志/无对话框/基准未触碰；结果 `tmp/walkthrough/b4-automation-history-result.json`（`ok:true`），截图 `watch-201..202`。
- [x] 文档回写：[B4-2d 执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md) + 独立 spec + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；不改 schema v9/引擎/离线调度/依赖。

## 阶段 B4-3 - 外部 MIDI Clock 同步 / 基础 MPE / 外接控制器映射首切片（已完成 2026-12-20，真实硬件人工验收后补）

> 首切片决策：Chromium/Electron Web MIDI 无原生 Clock 同步/MPE zone 配置；渲染进程纯 TS 解析实时消息与成员通道路由。时钟手动开关默认关，Start/Continue/Stop 驱动工程传输、BPM 仅显式可撤销按钮写入；MPE 仅 Lower Zone 成员通道独立弯音（±2 半音）与触后监控；控制器映射默认 CC7/CC10、任意 CC/通道/启用可配置、仅会话内存不改 schema v9；真实 USB/MPE 硬件人工验收后补。

- [x] 评估与实时消息解析：`midiMessages.ts` 新增 `MidiClockMessage`/`parseMidiClockMessage`（仅 0xF8/FA/FB/FC，其他 system 保持旧 ignored 语义）；`midiClock.ts` `MidiClockTracker`（可注入时钟/订阅、0.6s 超时、BPM clamp 20..300、最近 24 间隔中位数、Start 清拍位置/Continue 保留/Stop 保留、runningPulses 与 beatPosition、禁用忽略、receiving 超时）。
- [x] MIDI 服务接入：`MidiInputSnapshot` 新增 `realtimeCount`/`mpe`；`setClockSink`；Clock 实时消息先于普通解析路由、不受通道过滤影响、不计 ignored、`clock` 约 80ms 节流通知；`handleControlMessage` 统一交由 `InputRouter.handleControlChange(controller,value,channel) => boolean`（命中标签/未命中 CC1 显示与其他 CC 忽略计数且不重复通知）；connect/disconnect/权限/不支持路径清理新状态。
- [x] 控制器映射模块与路由：`controllerMapping.ts` 默认 CC7→volume/CC10→pan、`normalizeControllerMappings`、精确通道优先于 all、`resolveControllerAutomation`、`findControllerMappingConflicts`；`automation.ts` 抽取 `mapMidiCcValueToAutomation`；`InputRouter.setControllerMappings/getControllerMappings` 与 `handleControlChange` 返回命中布尔。
- [x] 基础 MPE：`mpe.ts` Lower Zone 常量/`MpeMonitor`（成员音符按通道:音高去重、活动通道、最近弯音/压力 clamp、分类计数、禁用/重置空快照）；`LiveInstrumentRuntime` 新增可选通道弯音/`noteOn/noteOff` channel（voice 通道、`channelBends` 与全局弯音叠加 ±2、通道 noteOff、prepare/setConfig/allNotesOff 清理）；`InputRouter` 透传 channel、`setChannelPitchBend/clearChannelExpression`；`MidiInputService.setMpeEnabled` 与成员通道路由/压力监控/关闭清理。
- [x] 演奏台 UI：外部时钟条 `data-perf-midi-clock-bar`（开关默认关、状态/脉冲/拍/BPM/工程 BPM/应用外部 BPM/notice/playing·paused 属性、Start 从 0 播放/Continue 续播/Stop 保留播放头/录制·预览·自动化仅监控/关闭停止 owned 播放并提示/100ms receiving 刷新/卸载清理）；MPE 条 `data-perf-mpe-bar`（开关默认关、活动成员音符/通道/最近弯音/压力、关闭说明）；控制器映射条 `data-perf-ctrl-map-bar`（CC 0..127/通道/启用、同源冲突提示、恢复默认、仅会话提示）；CSS `.perf-sync-bar/.perf-mpe-bar/.perf-ctrl-map-bar/.perf-sync-*`。
- [x] 自动测试：新增 `midiClock.test.ts` 3 项、`controllerMapping.test.ts` 3 项、`mpe.test.ts` 2 项；更新 `midiInput.test.ts`（11→14 项：Clock 实时路由/计数、MPE 成员弯音/压力/清理、任意映射 CC 通道/未命中忽略）、`liveInstrumentRuntime.test.ts`（8→9 项：成员通道弯音叠加/通道 noteOff/清通道弯音）；全量 `pnpm test` **64 文件 / 298 项通过**、`pnpm typecheck`、`pnpm build` 通过（仅既有 Bounce 动态导入警告）。
- [x] Electron 实测：全新工程导入 8 音符 MusicXML → 页面内存注入模拟 MIDI 设备 → 演奏页初始时钟关/MPE 关/映射 CC7·CC10 → 启用时钟 Start + 26 × Clock（约 25ms 间隔，估计约 77.6 BPM）→ 运行中/脉冲 26/1.08 拍/playing true → 应用外部 BPM → 工程速度 78/顶部速度 78/可撤销提示 → Stop 停止/playing false → Continue + Clock 续接 1.33 拍/playing true → 运行中关闭同步停止 owned 播放并提示；MPE ch2 C4/ch3 E4 + ch2 弯音最大 + 压力 80 → 活动 2 音/通道 ch2·ch3/键位高亮/最近 ch2 +1.00/80 → 分通道 NoteOff 递减至 0 → 关闭；映射 volume→CC11 通道 2 + pan→CC11 双冲突 → pan 回 CC10 冲突消失；自动化录制 ch1 CC11 忽略、ch2 CC11 100 音量、CC10 64 声像、CC1 忽略 → 事件 2/忽略 2；停止对话框摘要有效点 2/2/忽略 2/音量 CC100/声像 CC64 → 放弃不写工程且无已写入通知/无错误 → 恢复默认 CC7/CC10 all；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-b3-result.json`（`ok:true`），截图 `watch-192..194`。
- [x] 文档回写：[B4-3 MIDI 同步与 MPE 与控制器映射执行记录](../../discuss/20261220-演奏台B4-3-MIDI同步与MPE与控制器映射执行记录.md) + B4 spec + performance-deck 主 spec/总体设计/路线现状/README/specs 索引；注明无新增 schema/依赖、真实硬件人工验收后补与首切片限制。

## 阶段 B4-4 - 采样层/物理建模音源评估（仅调研，已完成 2026-12-20）

- [x] 评估采样层/round-robin/velocity layers、增强内置合成、简化物理建模（Karplus-Strong/模态谐振器/FM 等）、GM 鼓组合成增强与大型 SoundFont/原生路线的许可、包体、CPU/离线可行性与体验收益；
- [x] 输出明确决策与后续前置条件：[B4-4 音源评估](../../discuss/20261220-演奏台B4-4-音源评估.md) — 不捆绑付费/第三方采样包或大型 SoundFont、不新增默认依赖/原生 VST/新引擎 API；保留内置 4 波形合成、GM 鼓组合成、采样器与用户 SF2；后续优先内置合成参数增强与单目标乐器简化物理建模原型（需另立 spec 与基准/许可/schema 前置）；本切片无代码/schema/依赖变更。

## 后续建议起点

1. B4-1 全部首切片、B4-2 CC7/CC10 自动化首切片、B4-2b 曲线编辑/平滑/量化首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 草稿撤销重做与清除轨自动化首切片、B4-3 Clock/MPE/控制器映射首切片与 B4-4 音源评估调研均已完成；下一步按需推进 B4-2 后续增强（CC1/弯音/触后目标参数、曲线水平缩放/平移）、B4-3 后续增强（Clock 相位锁定/动态变速重排、Upper Zone/±48/触后发声、映射持久化）或 B4-4 后续音源原型（需另立 spec 与基准），保持每项预览/接受/拒绝/撤销闭环。
2. 在需要持久化 Take 原始事件/控制器映射/新合成参数前，先显式设计 schema 升版本/迁移/回滚测试，不隐藏字段（当前 schema v9 已显式加入轨道 automation）；跨 Take 自动合并/多层叠加可单独评估。
3. 真实 USB MIDI（含 Clock/MPE/控制器）硬件人工验收与 A5-1 真实人声/演奏样本后补；风格改编 MVP 保持冻结等待验收清单。
