# 需求文档：演奏台 B4-2c 音频轨自动化手动编辑器首切片（track-automation）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 所属：演奏台 B4-2 自动化后续增强第二切片（任意轨道手动编辑/接受音量与声像自动化；沿用 schema v9，不改播放/导出调度）
> 前序：[B4 spec](../261220-performance-deck-b4/requirements.md)、[B4-2 执行记录](../../discuss/20261220-演奏台B4-2-CC自动化执行记录.md)、[B4-2b 执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)
> 执行记录：[B4-2c 音频轨自动化编辑器执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)

## 简介

B4-2 的自动化录制入口在演奏台、只针对已有 MIDI 轨，接受动作也仅接受 MIDI 轨；但工程 schema v9 的 `AudioTrack.automation?` 与实时 `AudioEngine`/离线 `Bounce` 调度本已按轨道通用（音频轨与 MIDI 轨共用 gain/panner 自动化调度）。本切片补齐**轨道自动化手动编辑器**：在编排视图轨道头提供 AUTO 按钮，打开可复用的自动化对话框（手动模式），对任意已存在轨道（含**音频轨**与 MIDI 轨）编辑音量/声像自动化（曲线点击加点/拖动圆点/＋点、平滑、量化、CC 精确输入/删除、整 lane 忽略/恢复、试听目标轨临时克隆），接受后经 `acceptTrackAutomation` 单次提交写入（可撤销）。

## 用户故事

作为用户（尤其在编排音频轨时），我希望不必进入演奏台录制，就能在轨道头打开自动化编辑器，用曲线手动绘制或修改这条音频轨/ MIDI 轨的音量与声像自动化，试听确认后单次接受写入；关闭/放弃不改变工程，接受可撤销且不改动静态轨道音量/声像。

## 验收标准

1. Store 接受动作扩展（`src/state/projectStore.ts`）：
   - `acceptTrackAutomation({trackId,lanes,label?})` 接受任意**已存在**轨道（MIDI 轨或音频轨），不再限制 `kind==='midi'`；
   - 缺失轨、空 lanes、全部无效点仍返回 `{ok:false,pointCount:0}` 且不提交；
   - 成功仍单次 `updateProject('acceptTrackAutomation')` 提交/撤销/重做，替换该轨 `automation`（深拷贝点），不改静态 `track.gain`/`track.pan`、不删轨/媒体；schema 保持 v9，持久化往返保留音频轨 automation；
2. 轨道自动化手动编辑器宿主（`src/components/performance/TrackAutomationHost.tsx`）：
   - 监听 `mondo:openTrackAutomation` CustomEvent（detail `{trackId}`），按 `trackId` 打开 `AutomationDialog mode="track"`；轨道被删除时自动清理；
   - 初始 lanes：对 `track.automation` 规范化后按 `TRACK_AUTOMATION_PARAMETERS`（volume、pan）补齐两条可编辑 lane（已有 lane 深拷贝保留点；缺失 lane 为空点数组），保证空轨也能直接在曲线上添加点；
   - 合成只读草稿元数据：`startTime=0`、`durationSec = max(2, 该轨全部 clip 的最晚结束时间, 已有自动化最晚点时间+0.5)`、当前工程 tempo/timeSig、`lanes/pointCount/eventCount` 基于轨道现有自动化、`ignoredCount=0`、默认 `InstrumentPreset`；接受调 `acceptTrackAutomation({trackId,lanes})` 成功后关闭，关闭/放弃不写工程；
3. 编排轨道头入口（`src/components/TrackHeader.tsx`、`src/App.tsx`）：
   - 每条轨道（音频与 MIDI）在轨道头提供 `AUTO` 按钮 `data-track-automation-open[=trackId]`，title 说明可编辑音量/声像（音频轨与 MIDI 轨）；点击 selectTrack 并派发 `mondo:openTrackAutomation`；已有 automation 时按钮带 `active` 高亮样式；
   - `App.tsx` 挂载 `TrackAutomationHost`；不新增独立 Mixer 视图；
4. 复用自动化对话框轨道模式（`AutomationDialog.tsx`）：
   - 新增可选 `mode?: 'take' | 'track'`（默认 `'take'` 保持既有录制草稿行为/测试不变）；`mode='track'` 标题“轨道自动化（CC7 音量 / CC10 声像）”，摘要显示“轨道名 · 区间 起–止s · 有效点 N · 原有 M”；
   - 轨道模式始终渲染现有 lane 卡片与 SVG 曲线（即使 0 点也可点击曲线/＋点添加；空 lane 显示“该参数已无自动化点（接受时忽略）”但曲线仍可编辑）；空 lanes 数组时显示轨道空提示；
   - 保留 B4-2b 曲线编辑、平滑、量化、CC 列表、整 lane 忽略/恢复、试听（仅目标轨临时克隆 + `AudioEngine.playRange`，音频轨片段可用）、接受有效 lanes 与错误提示；接受仍要求至少 1 个有效点；试听/接受错误文案改为通用“目标轨不存在…”；
   - 轨道模式底部提示说明直接编辑轨道音量/声像自动化（含音频轨与 MIDI 轨）、接受单次提交可撤销、不改静态增益/声像、关闭/放弃不写工程；
5. 自动测试：
   - `src/state/__tests__/automationState.test.ts` 2→3 项：保留缺失/空/无效拒绝；新增音频轨接受（3 点、单次 commit、静态 gain=0.7/pan=-0.2 不变、schema v9 持久化往返、undo 清空/redo 恢复）；
   - `AutomationDialog.test.tsx` 2→3 项：新增轨道模式空 lanes SSR 检查（标题/摘要/2 空 lane/2 曲线/无空状态/空点提示/底部提示/量化·平滑·接受禁用）；
   - 全量测试、typecheck、build 通过；不改播放/离线调度与 schema；
6. Electron 实测：全新工程导入 MusicXML（MIDI 轨 `Follow Lead`）+ WAV（音频轨 `a5-follow`）→ 两条轨道头均有 AUTO 按钮 → 点击音频轨 AUTO 打开轨道自动化对话框（标题/摘要 `a5-follow · 区间 0.00–4.00s · 有效点 0 · 原有 0`/2 条空 lane 曲线/量化·平滑·接受禁用/无空状态）→ 点击音量曲线 25%/80% 与 75%/20% 添加 2 点（约 1s/0.2、3s/0.8）、声像曲线 50%/50% 添加 1 点（约 2s/0.5）→ 试听（按钮变停止试听/无错误）→ 停止试听 → 接受（3 点）对话框关闭且音频轨 AUTO 变 active → 另存独立临时目录校验 `version=9` 且音频轨 automation 2 lane/3 点/值时间正确 → 重新打开载入原有 3 点（有效点 3/原有 3）→ 点击曲线加草稿第 4 点（接受文案 4 点）→ 放弃后重开仍为 3 点（草稿未写工程）→ 点击 MIDI 轨 AUTO 同样打开手动编辑器（2 空 lane）→ 放弃关闭；无 console error/warning、无对话框，基准工程未触碰；
7. 文档回写：新 spec 三件套 + 执行记录 + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；注明沿用 schema v9、无需 engine/Bounce 修改（调度已通用）、不改静态 gain/pan、无新增依赖。

## 范围外

- 不支持通过手动编辑器接受 0 点来清除已有 automation（如需清除另立操作/确认流程）；
- 不做自动化曲线缩放/平移/撤销栈（沿用 B4-2b 限制）；
- 不实现 CC1/弯音/触后目标参数扩展、不新增独立自动化 lane 视图/混音视图；
- 不修改 schema v9/实时与离线调度/导出、不引入新依赖。
