# 设计文档：演奏台 B4-2c 音频轨自动化手动编辑器首切片（track-automation）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 需求：[requirements.md](requirements.md)
> 执行记录：[B4-2c 音频轨自动化编辑器执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)

## 1. 架构与数据流

B4-2 的实时/离线调度（`AudioEngine.scheduleWindow`、`Bounce.bounceProject`）已遍历所有轨道并对带 `automation` 的音频/MIDI 轨调用同一个 `scheduleTrackAutomationOnParams`；schema v9 也已持久化任意轨道的 `automation`。本切片只补齐“手动入口 + 音频轨允许接受 + 轨道模式 UI”：

```text
TrackHeader AUTO 按钮 (data-track-automation-open)
  → selectTrack(trackId) + dispatch CustomEvent('mondo:openTrackAutomation',{trackId})
  → TrackAutomationHost（App 挂载）
      · 读取 track / clips / tempo / timeSig
      · ensureEditableLanes(track)（volume/pan 两条，已有保留、缺失为空）
      · 合成 PerformanceAutomationTake 元数据（startTime=0，duration 覆盖 clip/已有点）
      → AutomationDialog mode="track"
          · 复用 B4-2b 曲线/点编辑/平滑/量化/忽略/试听（临时克隆目标轨）
          · 接受 onAccept(lanes)
  → store.acceptTrackAutomation({trackId,lanes})
      · 任意已存在轨道（MIDI 或 audio）
      · 单次 updateProject('acceptTrackAutomation')，可撤销/重做，不改静态 gain/pan
```

## 2. Store 扩展（`src/state/projectStore.ts`）

- `acceptTrackAutomation` 查找条件由 `track.id===input.trackId && track.kind==='midi'` 改为 `track.id===input.trackId`；
- 其余逻辑不变：规范化 lanes、要求非空有效点、单次 `updateProject` 深拷贝点替换该轨 `automation`、保留静态 gain/pan、缺失/空/全无效返回 `{ok:false,pointCount:0}`；
- 音频轨与 MIDI 轨共用同一个持久化结构（schema v9，无迁移/新增字段）。

## 3. 手动编辑器宿主（`src/components/performance/TrackAutomationHost.tsx`）

- 监听 `window` 的 `mondo:openTrackAutomation`，detail 内 `trackId` 存入 `editingTrackId`；卸载移除监听；若轨被删除（找不到）清空 editing；
- `editingTrackId` 对应 track 存在时构造：
  - `ensureEditableLanes(track)`：`normalizeTrackAutomation(track.automation)` 后按 `TRACK_AUTOMATION_PARAMETERS`（`['volume','pan']`）顺序返回两条 lane：已有 lane 深拷贝 points，缺失 lane 返回 `{parameter, points: []}`；保证空轨可直接在曲线上添加；
  - `presetForTrack(track)`：根据 track 的 drumKit/sampler/instrument/音频兜底构造只读 `InstrumentPreset`（仅用于对话框元数据，不写工程）；
  - `durationSec = Math.max(2, trackEnd, lastPoint + 0.5)`，其中 `trackEnd = max(clip.startTime + clip.duration)` 针对该轨全部 clips；`startTime=0`；`pointCount/eventCount` 为原有自动化点数；`ignoredCount=0`；`tempo/timeSig` 取工程当前值；
- 渲染 `<AutomationDialog key={track.id} mode="track" draft={draft} targetTrack={track} targetLabel={track.name} ... />`；
- `onAccept(nextLanes)` 调 `useProjectStore.getState().acceptTrackAutomation({trackId: track.id, lanes: nextLanes})`，成功关闭编辑器并返回 true，失败保留对话框并让对话框显示错误；
- `onClose` 清空 editingTrackId；关闭/放弃不写工程。

## 4. 轨道入口（`TrackHeader.tsx`、`App.tsx`、`styles/index.css`）

- `TrackHeader` 顶部行（音色按钮/FX 之间）新增：
  ```tsx
  <button
    className={`mini-btn auto-btn ${track.automation?.length ? 'active' : ''}`}
    title="轨道自动化（音量 / 声像；音频轨与 MIDI 轨均可编辑）"
    data-track-automation-open={trackId}
    onClick={(e) => { e.stopPropagation(); selectTrack(trackId); dispatchEvent(new CustomEvent('mondo:openTrackAutomation',{detail:{trackId}})) }}
  >AUTO</button>
  ```
- `App.tsx` 在 `InstrumentPickerHost` 后挂载 `<TrackAutomationHost />`；
- CSS `.track-header-v2 .auto-btn` 沿用 `.fx-btn` 紧凑样式；`.auto-btn.active` 橙色高亮提示已有自动化。

## 5. 对话框轨道模式（`AutomationDialog.tsx`）

- `AutomationDialogProps` 增加 `mode?: 'take' | 'track'`（默认 `'take'`）；既有演奏台录制调用/SSR 测试不变；
- 标题：`mode==='track'` 显示“轨道自动化（CC7 音量 / CC10 声像）”，否则原“自动化草稿（CC7 音量 / CC10 声像）”；
- 摘要：`mode==='track'` 显示 `{targetLabel} · 区间 {start}–{end}s · 有效点 {pointCount} · 原有 {draft.pointCount}`；take 模式保留原事件/录制/忽略信息；
- 可见 lane 条件：`showLanes = lanes.length > 0 && (mode === 'track' || hasAnyPoints)`；轨道模式下即使 2 条 lane 都 0 点也显示 lane 卡片与空曲线（可点击曲线/＋点添加；空 lane 提示“该参数已无自动化点（接受时忽略）”）；
- 空状态：take 模式保持原录制空提示；轨道模式在 lanes 为空时显示“该轨道暂无可编辑的自动化 lane。”；
- 底部提示：轨道模式显示“直接编辑轨道音量/声像自动化（含音频轨与 MIDI 轨）…”；试听/接受错误文案改为通用“目标轨不存在…”；
- 其他（B4-2b 曲线/点/平滑/量化/忽略/试听/接受）复用不变；接受仍要求有效点 >0。

## 6. 测试与模块清单

- `src/state/__tests__/automationState.test.ts` 2→3 项：缺失/空/无效拒绝保持；新增音频轨 `Audio Bed`（静态 gain 0.7/pan -0.2）接受 3 点（volume 2 + pan 1）单次 commit、静态值不变、schema v9 往返、undo 清空/redo 恢复；
- `AutomationDialog.test.tsx` 2→3 项：新增 `mode="track"` 空 lanes 草稿 SSR（标题/摘要“Lead · 区间 0.00–4.00s · 有效点 0 · 原有 0”/2 空 lane/2 曲线/无空状态/空点提示/轨道提示/量化·平滑·接受禁用）；
- 全量 `pnpm test` **64 文件 / 304 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- Electron：`tmp/walkthrough/test-performance-b4-track-automation.mjs`、`b4-track-automation-result.json`（`ok:true`）、截图 `watch-198-b4-2c-track-empty.png` / `watch-199-b4-2c-track-edited.png` / `watch-200-b4-2c-track-accepted.png`；基准工程未触碰；
- 新：`src/components/performance/TrackAutomationHost.tsx`、`docs/specs/261220-track-automation/*`、`docs/discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md`
- 改：`src/components/performance/AutomationDialog.tsx`、`src/components/performance/__tests__/AutomationDialog.test.tsx`、`src/components/TrackHeader.tsx`、`src/App.tsx`、`src/state/projectStore.ts`、`src/state/__tests__/automationState.test.ts`、`src/styles/index.css`、文档回写。

## 7. 已知限制与风险

- 轨道模式不能以 0 点接受来清除已有 automation（接受要求 ≥1 个有效点）；如需清除另立操作；
- 仅手动编辑音量/声像白名单；CC1/弯音/触后、曲线缩放/撤销栈仍留后续；
- 轨道编辑器与演奏台共享同一 `AutomationDialog` 草稿编辑逻辑；`take` 模式行为/测试保持兼容；
- 沿用 schema v9 与既有实时/离线调度，无 schema 迁移、无新依赖、无新 Mixer 视图。
