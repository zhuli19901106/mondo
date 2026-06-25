# L6 菜单与轨道头重做 —— Design

> 日期：2026-06-24
> 父总览：[README.md](./README.md)
>
> 本文档是 L6 全部阶段的**设计**集合。阶段 1~6 的设计按章节整合到下面，保留原始 API 草稿、数据流、交叉引用。

---

## 阶段 1：菜单骨架 + File 菜单

### 1.1 模块结构
```
src/commands/
  bus.ts              // commandBus：注册 / dispatch / 订阅 enable 变化
  registry.ts         // 命令注册表（所有 id、label、shortcut、run）
  shortcut.ts         // 全局键盘监听 + 派发
  ids.ts              // 命令 id 常量
electron/main/index.ts // 重写 buildAppMenu，使用 registry 同源
src/components/MenuBar.tsx  // 顶栏 7+ 菜单组件
```

### 1.2 commandBus 接口
```ts
type CommandCtx = { source: 'menu' | 'shortcut' | 'button' }
type Command = {
  id: string
  label: string
  shortcut?: string                  // e.g. 'Ctrl+Z'
  enabled?: () => boolean            // 实时求值
  run: (ctx: CommandCtx) => void | Promise<void>
}
class CommandBus {
  register(cmd: Command): () => void
  unregister(id: string): void
  dispatch(id: string, ctx: CommandCtx): Promise<void>
  isEnabled(id: string): boolean
  list(): Command[]
  subscribe(listener: () => void): () => void  // 用于驱动菜单重渲染
}
```

### 1.3 MenuBar 渲染
- 8 个按钮：File / Edit / Multitrack / Clip / Effects / Favorites / View / Window / Help
- 点击展开下拉，下拉关闭由 outside-click 控制。
- **本阶段只实现 File 下拉**；其余 7 个下拉**渲染但内容为「(待 L6.2~6.6 实现)」占位**，结构占好。

### 1.4 现有按钮迁移
- TitleBar 的 New / Open / Save / Save As / Recent / Undo / Redo / Bounce 按钮 **暂时保留**作为 fallback，避免回归；下阶段逐步下沉。
- TransportBar 的 Open WAV / + MIDI / ● Rec / ✂ Split 暂保留。
- 阶段 1 完成后，所有按钮 **同时**出现在菜单栏，原 TitleBar 按钮作为 alias；待阶段 3 完成后，TitleBar 按钮清理。

### 1.5 IPC 协议
- 新增 IPC `command:dispatch(id, source)`：renderer 把非 File 命令也可经 main 派发（如 Quit）。
- 现有 `menu:action` 保持，作为「main → renderer 命令下发」通道。
- renderer 不再使用 `app.quit` 等 main-only API；统一由 main 侧 Quit 命令处理。

---

## 阶段 2：Edit 菜单 + Multitrack 菜单

### 2.1 Store 增量
- 新增 action：
  - `setTrackColor(trackId, color: string)`
  - `setTrackArmed(trackId, armed: boolean)`
  - `bulkSetMuted(muted: boolean)`：遍历 tracks 设 muted，但保留 solo 状态。
  - `bulkSetSolo(solo: boolean)`：同上。
  - `duplicateSelection()`：把当前选中 clip（ArrangeView 选中 = `currentClipId`，多选先只支持单选）复制到末尾。
- 新增字段：
  - `AudioTrack.armed?: boolean`（默认 false）

### 2.2 命令注册
- `src/commands/registry.ts` 新增 Edit / Multitrack 两段命令注册函数 `registerEditCommands(bus)` / `registerMultitrackCommands(bus)`。
- 复用阶段 1 的 commandBus。

### 2.3 Solo 互斥实现
```ts
toggleSolo: (trackId) => {
  const state = get()
  const track = state.project.tracks.find((t) => t.id === trackId)
  if (!track) return
  updateProject('toggleSolo', (p) => {
    const wasSolo = track.solo
    return {
      ...p,
      tracks: p.tracks.map((t) => {
        if (t.id === trackId) return { ...t, solo: !wasSolo }
        // 互斥：其他 track 全 unsolo
        return wasSolo ? t : { ...t, solo: false }
      }),
    }
  })
}
```
- `bulkSetSolo(true)` 等价于把所有 track 切到 solo：保留"单选"语义不变（遍历找到第一个 toggle，其他 unsolo）。
- 实操建议：`bulkSetSolo(true)` 实际上**不支持"全选"语义**（因为互斥）；改名为 `unsoloAll()` 是更准确的语义。文档里写：
  - **Solo All** → disabled（互斥机制下"全选"无意义）
  - **Unsolo All** → 清空所有 solo

### 2.4 Track Color 选择器
- 复用 `TRACK_COLORS` 8 色；外加自定义 hex（`<input type="color">`）。
- 弹窗用简单 portal + 颜色色块网格。

### 2.5 Duplicate 实现
- 单选场景：找到当前 clip，浅拷贝 + `startTime += duration + 0.1s`，挂到同 track。
- 复制音频 clip 时 buffer 也要复制（用 `sliceAudioBuffer(buffer, 0, buffer.duration)`）；这样保存时不共享 filePath。
- 复制 MIDI clip 时 notes 深拷贝。
- DetailView 选区场景的 Duplicate → 调 Copy + Paste（同 pasteAtPlayhead 但位移 0.1s）。

### 2.6 Select All / Deselect
- 现阶段 store 没有"多选"概念（只有 `currentClipId` 单选）。
- **本阶段不引入真正的多选** —— Select All 只设置 `currentClipId = firstClip.id`；Deselect 清空 `currentClipId`。
- 多选留到 L6.3（Clip 菜单）一并做。

---

## 阶段 3：Clip 菜单 + Track Header 重做

### 3.1 Store 增量
- 新增字段：
  - `selectedClipIds: string[]`
  - `Project.clips[i].color?: string`
  - `Project.clips[i].locked?: boolean`
- 新增字段（Group）：
  - `Project.groups: Group[]`
  - `interface Group { id: string; name: string; clipIds: string[]; color?: string }`
- 新增 action：
  - `selectClips(ids: string[], mode: 'replace' | 'toggle' | 'add')`
  - `renameClip(clipId, name)`
  - `setClipColor(clipId, color)`
  - `setClipGain(clipId, gain)`
  - `toggleClipLock(clipId)`
  - `groupSelectedClips()` / `ungroupSelectedClips()`
  - `snapClipToZeroCrossings(clipId)`：5ms 内搜索最近过零点。
  - `splitSelectedAtPlayhead()`：批量切多选 clip 在播放头。
  - `getClip(clipId)` 已存在。

### 3.2 多选交互规则
- 单击 clip：`selectedClipIds = [id]`；同时 `currentClipId = id`。
- Ctrl + 单击：toggle 该 id（加入 / 移除）。
- Shift + 单击：范围选（从上次 `currentClipId` 到当前）。
- Esc（已有 EDIT_DESELECT）：清 `selectedClipIds` + `currentClipId`。
- 单击空白区域：`selectedClipIds = []`、`currentClipId = null`。

### 3.3 Snap to Zero Crossings 算法
```ts
function nearestZeroCrossing(buffer: AudioBuffer, samplePos: number, searchRangeMs = 5): number {
  const sr = buffer.sampleRate
  const range = Math.floor((searchRangeMs / 1000) * sr)
  const ch = buffer.getChannelData(0)
  const start = Math.max(1, samplePos - range)
  const end = Math.min(ch.length - 1, samplePos + range)
  for (let d = 0; d <= range; d++) {
    for (const sign of [-1, 1]) {
      const p = samplePos + sign * d
      if (p < 1 || p >= ch.length) continue
      // sign change in [-1, 1]
      const a = ch[p - 1]!, b = ch[p]!
      if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) return p
    }
  }
  return samplePos
}
```
- 应用到 audio clip 边界：左边界 → `startTime + offset`，右边界 → `startTime + duration + offset`。
- 计算出新 startTime / duration 后走 `updateProject('snapToZeroCrossings', ...)`，落 undo 栈。

### 3.4 Group 实现
- Group 不阻塞原 clip 操作（move / split / delete 仍按 clip 自身走）。
- 渲染时 TrackLane 上读 `groups.find(g => g.clipIds.includes(clip.id))`，给组内 clip 加边框颜色 `g.color`。
- 移动一个 clip 时若它在 group 内 → **整组一起移**（用户视角是组）。
- 拆 / 删 clip 时同步从 group.clipIds 移除。

### 3.5 Track Header 重做布局
```
┌────┬──────┬─────────────────┬─────┬─────┬─────────┬──────────────────┐
│竖条│ A/M  │  Track Name     │ M   │ S   │ R       │ ×                │
│  颜色│      │                │     │     │(仅audio) │                  │
├────┴──────┴────────────────┴─────┴─────┴─────────┴──────────────────┤
│ Gain: -3.0 dB [━━━━━●━━━━━]   Pan: [━━●━━━] C   LevelMeter         │
└──────────────────────────────────────────────────────────────────────┘
```
- dB 输入：双击 gain 数字区弹 `<input type="number">`，Enter 提交，Esc 取消。
- Pan 标识：`0 → "C"`、`-1 → "L100"`、`+1 → "R100"`。

### 3.6 菜单接入
- Clip 菜单在 MenuBar 的 CLIP 分组：
  - `CLIP_RENAME` / `CLIP_COLOR` / `CLIP_GAIN` / `CLIP_PROPERTIES`
  - `CLIP_SPLIT_AT_PLAYHEAD` / `CLIP_SPLIT_AT_SELECTION`
  - `CLIP_GROUP` / `CLIP_UNGROUP`
  - `CLIP_LOCK` / `CLIP_UNLOCK`
  - `CLIP_SNAP_TO_ZERO`
- 主进程 Menu.buildFromTemplate 同步接入；renderer MenuBar 同步显示。

---

## 阶段 4：Effects 占位架构

### 4.1 Effect 节点工厂
```ts
// src/audio/effects/factory.ts
export interface EffectFactory {
  type: EffectType
  build(ctx: BaseAudioContext, params: EffectParams): AudioNode
  defaultParams(): EffectParams
}

const factories: Record<EffectType, EffectFactory> = {
  gain: {
    type: 'gain',
    defaultParams: () => ({ gain: 1 }),
    build(ctx, params) {
      const n = ctx.createGain()
      n.gain.value = (params as { gain: number }).gain
      return n
    },
  },
  pan: { ... },
  invertPhase: { ... },
}
```

### 4.2 AudioEngine 串接
- `AudioEngine.applyLiveTrackChanges(tracks)`：根据 tracks 重建每条 track 的 effect chain。
- effect chain 作为 track 级常驻节点；clip 调度时复用。
- live 调度时按 clip.kind 分流：
  - audio clip → clip.source → effect chain → track.gain → output
  - midi clip → synth → effect chain → track.gain → output
- Bypass：直接连 effect 前后的两个节点（跳过中间 bypassed 节点）；或对 disabled effect 设 `GainNode.gain = 1`。

### 4.3 EffectInstance 数据模型（持久化）
```ts
interface EffectInstance {
  id: string
  type: 'gain' | 'pan' | 'invertPhase'
  enabled: boolean
  params: Record<string, number>
}
```
- v3 → v4 migration：`migrateV3ToV4` 给所有 track 加 `effects: []`。

### 4.4 抽屉面板
- `src/components/EffectRack.tsx`：受 store 中 `effectRackOpen: boolean` 控制。
- 顶部 close 按钮 → toggle false。
- 列表 → 选中 effect 显示参数编辑（gain 数值输入、pan 滑块）。

---

## 阶段 5：Favorites + View

### 5.1 Favorites 渲染算法
```ts
// MenuBar 收到 favorites: string[]
const items: MenuItem[] = []
for (const id of favorites) {
  const cmd = commandBus.getCommand(id)
  if (!cmd) continue // 找不到就跳过（兼容旧 id）
  items.push({
    id,
    label: cmd.label,
    shortcut: cmd.shortcut,
    enabled: cmd.enabled?.() ?? true,
    onClick: () => commandBus.dispatch(id),
  })
}
if (items.length === 0) {
  items.push({ id: '__empty__', label: '(Empty) Add via right-click', enabled: false })
}
```

### 5.2 Add to Favorites 子菜单生成
```ts
// TrackLane / TrackHeader 右键菜单挂载点
const candidates = ['view:zoomIn', 'view:zoomOut', 'view:zoomFit', 'view:zoomSelection',
                    'view:snapGrid', 'view:snapClipEdges', 'view:snapPlayhead']
                  .filter(id => !favorites.includes(id))
items.push({
  label: 'Add to Favorites',
  submenu: candidates.map(id => ({
    id: `addFav:${id}`,
    label: commandBus.getCommand(id)?.label ?? id,
    onClick: () => addToFavorites(id),
  })),
})
```

### 5.3 Snapping 算法（TrackLane 拖拽）
```ts
function snapPosition(rawX: number, ctx: SnapContext): number {
  if (!ctx.snapping.grid && !ctx.snapping.clipEdges && !ctx.snapping.playhead) return rawX
  let best = rawX
  let bestDist = SNAP_THRESHOLD_PX // 默认 6 px
  // grid 候选
  if (ctx.snapping.grid) {
    const gridSec = 60 / ctx.tempo / 4 // 1/4 拍
    const gridPx = gridSec * ctx.pixelsPerSecond
    const snapped = Math.round(rawX / gridPx) * gridPx
    if (Math.abs(snapped - rawX) < bestDist) { best = snapped; bestDist = Math.abs(snapped - rawX) }
  }
  // clipEdges 候选（其它 clip startTime/endTime）
  // playhead 候选
  return best
}
```

### 5.4 View 字段增量
```ts
// useProjectStore 新增
ui: {
  showTimeRuler: true,
  showMiniMap: true,
  showHeaderDetails: true,
  showMediaBrowser: true,
  showLevelMeters: true,
  trackHeight: 'M' as 'S' | 'M' | 'L',
}

snapping: {
  grid: true,
  clipEdges: true,
  playhead: false,
}

favorites: string[] // 默认 []
```

### 5.5 持久化 + migration
- `PersistedProject.ui?: { trackHeight?: 'S' | 'M' | 'L' }`
- `PersistedProject.snapping?: { grid: boolean; clipEdges: boolean; playhead: boolean }`
- `PersistedProject.favorites?: string[]`
- `migrateV4ToV5`：老工程全部补默认值；不破坏已有 tracks / clips。
- `PROJECT_SCHEMA_VERSION = 5`。

### 5.6 命令 ID（`src/commands/ids.ts` 新增）
```ts
// Favorites
FAVORITES_ADD_ZOOM_IN: 'favorites:addZoomIn',   // 实际是 dispatcher，不存 registry
// (Favorites 不再单列 id 段，dispatcher 直接复用 View 命令 id)

// View
VIEW_ZOOM_IN: 'view:zoomIn'
VIEW_ZOOM_OUT: 'view:zoomOut'
VIEW_ZOOM_FIT: 'view:zoomFit'
VIEW_ZOOM_SELECTION: 'view:zoomSelection'
VIEW_SNAP_GRID: 'view:snapGrid'
VIEW_SNAP_CLIP_EDGES: 'view:snapClipEdges'
VIEW_SNAP_PLAYHEAD: 'view:snapPlayhead'
VIEW_SHOW_TIME_RULER: 'view:showTimeRuler'
VIEW_SHOW_MINI_MAP: 'view:showMiniMap'
VIEW_SHOW_HEADER_DETAILS: 'view:showHeaderDetails'
VIEW_SHOW_MEDIA_BROWSER: 'view:showMediaBrowser'
VIEW_SHOW_LEVEL_METERS: 'view:showLevelMeters'
VIEW_TRACK_HEIGHT_S: 'view:trackHeightS'
VIEW_TRACK_HEIGHT_M: 'view:trackHeightM'
VIEW_TRACK_HEIGHT_L: 'view:trackHeightL'
```

### 5.7 菜单结构（MenuBar.tsx / electron/main/index.ts 同步）
```
View
├── Zoom In               Ctrl+=
├── Zoom Out              Ctrl+-
├── Zoom to Fit           Ctrl+0
├── Zoom to Selection     Ctrl+Shift+0
├── ─────────────────
├── Snapping              ▶
│   ├── ✓ Snap to Grid
│   ├── ✓ Snap to Clip Edges
│   └──   Snap to Playhead
├── ─────────────────
├── Show / Hide           ▶
│   ├── ✓ Time Ruler
│   ├── ✓ Mini-map
│   ├── ✓ Track Header Details
│   ├── ✓ Media Browser
│   └── ✓ Level Meters
├── Track Height          ▶
│   ├──   Small
│   ├── ✓ Medium
│   └──   Large

Favorites
├── (Empty) Add via right-click    (无 favorites 时)
└── ...                           (有 favorites 时渲染命令)
```

---

## 阶段 6：Window + Help + 端到端贯通

### 6.1 Window — 多窗口架构
```ts
// electron/main/index.ts
function createProjectWindow() {
  const win = new BrowserWindow({ /* ... */ })
  win.loadFile(path.join(__dirname, '../../dist/index.html'))
  return win
}

ipcMain.handle('window:newProject', () => createProjectWindow())
ipcMain.handle('window:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close())
```
- renderer 端通过 `window.mondo.newWindow()` / `closeWindow()` 调主进程。
- 每个 BrowserWindow 是独立 OS 窗口，**进程内独立**；project store 在每个 renderer 里独立实例化（renderer 是独立 React 树）。
- 状态不跨窗口共享（L7 再考虑多窗口同步）。

### 6.2 Window — 快捷键与菜单

| 命令 | 快捷键 | 行为 |
|---|---|---|
| `WINDOW_NEW` | `Ctrl+Shift+N` | 开新窗口 |
| `WINDOW_CLOSE` | `Ctrl+W` | 关当前窗口 |
| `WINDOW_FULLSCREEN` | `F11` | 切换全屏 |
| `WINDOW_DEVTOOLS` | `Ctrl+Shift+I` | 开/关 DevTools |

- `WINDOW_DEVTOOLS` 仅在 `process.env.NODE_ENV === 'development'` 时注册。

### 6.3 Help — Modal 复用
- 复用阶段 1~5 的 `*.tsx` Modal 风格（`.modal-overlay` + `.modal-card`）。
- 3 个 Modal：`DocumentationModal.tsx` / `ShortcutsModal.tsx` / `AboutModal.tsx`。
- `ShortcutsModal` 从 `commandBus.getAllCommands()` 收集，过滤 `shortcut` 非空的项，按分类（File/Edit/...）分组渲染。

### 6.4 Help — Open Logs Folder
```ts
// electron/main/index.ts
ipcMain.handle('shell:openLogs', async () => {
  const dir = path.join(app.getPath('userData'), 'logs')
  await fs.promises.mkdir(dir, { recursive: true })
  await shell.openPath(dir)
})
```
- preload 暴露 `openLogsFolder()`。

### 6.5 命令 ID（`src/commands/ids.ts` 新增）
```ts
// Window
WINDOW_NEW: 'window:new'
WINDOW_CLOSE: 'window:close'
WINDOW_FULLSCREEN: 'window:fullscreen'
WINDOW_DEVTOOLS: 'window:devtools'

// Help
HELP_DOCUMENTATION: 'help:documentation'
HELP_SHORTCUTS: 'help:shortcuts'
HELP_ABOUT: 'help:about'
HELP_OPEN_LOGS: 'help:openLogs'
```

### 6.6 菜单结构（MenuBar.tsx / electron/main/index.ts 同步）
```
Window
├── New Project Window        Ctrl+Shift+N
├── Close Window              Ctrl+W
├── ─────────────────
├── Toggle Full Screen        F11
├── Toggle DevTools           Ctrl+Shift+I

Help
├── Documentation
├── Shortcuts
├── ─────────────────
├── About Mondo
├── Open Logs Folder
```

### 6.7 端到端贯通流（章节 12，5 条）

**12.1 流 1 — 新建工程 → 录音 → Bounce → 关闭 → 重开 → 还原**

| # | 步骤 | 预期 | 涉及命令 / IPC |
|---|------|------|---------------|
| 1 | File → New Project | 工程清空，TrackHeader 重置为 1 条空轨 | `file:new` |
| 2 | Multitrack → Add Audio Track | 新增 1 条 Audio Track | `multitrack:addAudioTrack` |
| 3 | TransportBar 点 ● Rec，按 Space 录 5 秒，按 Space 停 | 出现一条 AudioClip，长度 ~5s | `transport:record` |
| 4 | File → Bounce to WAV... → 选 `~/Desktop/test1.wav` | 导出成功弹窗；文件可播放 | `file:bounce` |
| 5 | File → Save Project... → 选工程目录 | `project.json` + `media/` 写入 | `file:save` |
| 6 | File → Close Project | 回到无工程状态 | `file:close` |
| 7 | File → Open Project... → 选刚才工程目录 | TrackHeader + Clip 全部还原 | `file:open` |
| 8 | 验证：clip 数量、startTime、duration、fader 值与步骤 5 完全一致 | — | — |

**关键 IPC 链路**：
- `file:save` → `project:save` → `toPersisted(..., { ui, snapping, favorites })` → 写盘
- `file:open` → `project:open` → `fromPersisted`（含 schema v4→v5 migration）→ `engine.loadWav` × N

**12.2 流 2 — 导入 SMF → MIDI Track → 播放 → Bounce**

| # | 步骤 | 预期 |
|---|------|------|
| 1 | Multitrack → Add MIDI Track | 新增 1 条 MIDI Track |
| 2 | File → Import → MIDI File → 选 .mid | 自动落到该 MIDI track |
| 3 | Space 播放 | 听到合成器发声 |
| 4 | File → Bounce to WAV | bounce 出 WAV 含合成器音 |

**12.3 流 3 — 导入 MusicXML → 编辑 → 导出 MusicXML 回环**

| # | 步骤 | 预期 |
|---|------|------|
| 1 | File → Import → MusicXML | 导入 MusicXML 到 MIDI track |
| 2 | DetailView 打开 | 改一个音符 pitch |
| 3 | File → Export → MusicXML | 导出 |
| 4 | diff 验证 | 修改落地，其他不变 |

**12.4 流 4 — 多选 clip → 批量 Mute / Split → Undo / Redo**

| # | 步骤 | 预期 |
|---|------|------|
| 1 | ArrangeView 上 Ctrl+Click 多选 3 个 clip | `selectedClipIds` 更新 |
| 2 | Clip → Split at Playhead | 3 个 clip 全部切 |
| 3 | 多选另一组 2 个 clip → Clip → Properties → 静音（gain=0） | gain=0 落地 |
| 4 | Edit → Undo | 还原 mute |
| 5 | Edit → Undo | 还原 split |
| 6 | Edit → Redo | 重做 split |
| 7 | Edit → Redo | 重做 mute |

**12.5 流 5 — 菜单项快捷键与按钮状态同步**

- `Ctrl+S` 触发 Save（菜单高亮 + File:Save 项 enabled 同步）
- `Ctrl+Z` / `Ctrl+Shift+Z` 触发 Undo/Redo
- `Ctrl+A` 在 ArrangeView 选中所有 clip
- `Esc` 清选
- `Space` 切换播放
- `Ctrl+=` / `Ctrl+-` / `Ctrl+0` 触发 Zoom
- `Ctrl+Shift+I`（dev only）开/关 DevTools
- 每个菜单项的 enabled 状态与按钮/快捷键同步（无 undo 栈时 Undo disabled 等）
