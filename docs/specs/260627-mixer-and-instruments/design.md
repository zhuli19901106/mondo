# L7 — Mixer 调音台 + 配器库 + Loop 库 — Design

> 日期：2026-06-25
> 前置：[requirements.md](./requirements.md)
> 父目录索引：[../../../specs/README.md](../../../specs/README.md)

本文档是 L7 全部阶段的设计，按阶段 1~4 整合到下面。

---

## 阶段 1：SoundFont 加载器 + 音色绑定

### 1. 架构总览

```
┌────────────────────────────────────────────────────────┐
│                  Renderer (React + Web Audio)            │
│                                                          │
│   TrackHeader ─→ InstrumentPicker (UI)                   │
│                       │                                  │
│                       ▼                                  │
│              commandBus.dispatch                          │
│                  ('multitrack:setInstrument')             │
│                       │                                  │
│                       ▼                                  │
│              useProjectStore.setInstrument()              │
│                       │                                  │
│                       ▼                                  │
│              track.instrument 写入 store                  │
│                                                          │
│                                                          │
│   AudioEngine.scheduleMidiClip()                         │
│                       │                                  │
│                       ▼                                  │
│         if (track.instrument)                            │
│           SoundFontPlayer.triggerNote(...)               │
│         else                                             │
│           SynthEngine.triggerNote(...)  ← fallback       │
│                       │                                  │
│                       ▼                                  │
│              Web Audio 调度                              │
└────────────────────────────────────────────────────────┘

        ┌──────────────────────────────────────┐
        │   Main Process (Electron)            │
        │                                      │
        │   ipcMain.handle('instruments:openSf2') │
        │       → dialog.showOpenDialog        │
        │       → 返回文件绝对路径             │
        └──────────────────────────────────────┘
```

### 2. 数据模型

#### 2.1 AudioTrack 新字段

[`src/audio/Clip.ts`](../../../src/audio/Clip.ts) 加：

```ts
export interface InstrumentRef {
  /**
   * 音色来源标识：
   * - 'built-in:<id>'   内置音色
   * - 'file:<relPath>'  用户加载的 SF2 文件（相对工程目录）
   */
  source: string
  /** SF2 内的 bank:program（如 0:0 = Acoustic Grand Piano） */
  program: number
  /** 缓存的乐器显示名（不强制，由 UI 写入） */
  name?: string
}

export interface AudioTrack {
  // ... 现有字段
  /** L7: MIDI Track 的音色选择（仅 MIDI Track 有意义） */
  instrument?: InstrumentRef
}
```

#### 2.2 PersistedProject v6

[`src/project/schema.ts`](../../../src/project/schema.ts)：

```ts
export interface PersistedInstrument {
  source: string
  program: number
  name?: string
}

export interface PersistedTrack {
  // ... 现有字段
  instrument?: PersistedInstrument
}

export const PROJECT_SCHEMA_VERSION = 6

// 迁移：v5 → v6 前向兼容，instrument 默认 undefined
function migrateV5ToV6(p: PersistedProject): PersistedProject {
  return {
    ...p,
    version: 6,
    tracks: p.tracks.map((t) => ({ ...t, instrument: t.instrument ?? undefined })),
  }
}
```

`toPersisted` 自动透传 `instrument` 字段（无需新代码）。

`fromPersisted` 在 `loadProject` 时把 `instrument` 字段直接还原到 `AudioTrack.instrument`。

### 3. SoundFont 加载器

#### 3.1 接口

[`src/audio/SoundFontLoader.ts`](../../../src/audio/SoundFontLoader.ts)（新文件）：

```ts
export interface PresetInfo {
  program: number
  bank: number
  name: string
  sampleIndex: number  // 指向哪个样本
  /** 触发该 preset 时的样本播放根音 */
  rootKey: number
}

export interface SampleInfo {
  /** AudioBuffer 数据（解码后） */
  buffer: AudioBuffer
  /** 原始采样率 */
  sampleRate: number
  /** 根音 MIDI note（用于播放时计算 ratio） */
  rootKey: number
  /** 是否循环 */
  loop: boolean
  /** 循环起点（样本内偏移） */
  loopStart: number
  /** 循环终点 */
  loopEnd: number
}

export interface SoundFont {
  presets: PresetInfo[]
  samples: SampleInfo[]
  /** 给定 bank:program 找 preset */
  findPreset(bank: number, program: number): PresetInfo | null
  /** 给定 program（GM 默认 bank=0）找 preset */
  findByProgram(program: number): PresetInfo | null
}

export async function loadSf2(
  ctx: BaseAudioContext,
  bytes: ArrayBuffer,
): Promise<SoundFont>

export class SoundFontPlayer {
  constructor(private sf: SoundFont) {}
  /**
   * 触发一个 MIDI 音符。
   * dest：连接到 effect chain 或 master 的 AudioNode
   * note：MidiNote（pitch + durationSec + velocity）
   * when：绝对时间
   */
  triggerNote(
    ctx: BaseAudioContext,
    dest: AudioNode,
    note: import('./Clip').MidiNote,
    when: number,
  ): void
}
```

#### 3.2 SF2 解析策略（最小可用）

**v1 只解析**：
- `RIFF` 头部 + `LIST` chunk 树
- `pdta` 段的 `phdr`（preset headers）+ `pbag` + `pgen`（仅取第一个 `sampleID`）
- `sdta` 段的 `smpl`（Int16 LE PCM 数据）
- 忽略 `shdr` 之外的细节（loop/coefs 用样本首尾做兜底）

**步骤**：
1. 读 RIFF header，校验 `sfbk` magic
2. 读 LIST/info 段取名称（可选）
3. 读 LIST/sdta 段取 `smpl` chunk → Int16Array
4. 读 LIST/pdta 段：
   - `phdr`：每条 preset 1 个 header（38 bytes）
   - 取每条 preset 的第一个 sample（gen[0] = sampleID）
5. 把 Int16 数组按 `shdr` 切分（v1 简化为：每个 preset 平均分一段）
6. 转 Float32 → AudioBuffer

#### 3.3 SoundFontPlayer 触发逻辑

```ts
triggerNote(ctx, dest, note, when): void {
  const preset = this.sf.findByProgram(note.program ?? 0)
  if (!preset) return  // 没找到，silent fallback
  const sample = this.sf.samples[preset.sampleIndex]
  if (!sample) return

  const src = ctx.createBufferSource()
  src.buffer = sample.buffer

  // 频率适配：note.pitch vs preset.rootKey
  const semitones = note.pitch - preset.rootKey
  src.playbackRate.value = Math.pow(2, semitones / 12)

  // 速度 → gain
  const vel = Math.max(0, Math.min(1, note.velocity / 127))
  const gain = ctx.createGain()
  gain.gain.value = 0
  gain.gain.setValueAtTime(0, when)
  gain.gain.linearRampToValueAtTime(vel, when + 0.005)
  gain.gain.setValueAtTime(vel, when + note.durationSec)
  gain.gain.linearRampToValueAtTime(0, when + note.durationSec + 0.05)

  src.connect(gain).connect(dest)
  src.start(when)
  src.stop(when + note.durationSec + 0.06)
}
```

#### 3.4 v1 占位策略（**重要**）

**本阶段 v1 不内嵌真实 SF2 文件**（50MB 太大且版权复杂）。SoundFontLoader 完整实现 + SoundFontPlayer 完整实现，但内置音色列表只列 4 个 SynthEngine 已有波形：

```ts
const BUILT_IN_INSTRUMENTS: InstrumentRef[] = [
  { source: 'built-in:sine',     program: 80, name: 'Sine Lead' },
  { source: 'built-in:square',   program: 81, name: 'Square Lead' },
  { source: 'built-in:sawtooth', program: 82, name: 'Saw Lead' },
  { source: 'built-in:triangle', program: 83, name: 'Triangle Lead' },
]
```

调度时如果 `source` 是 `built-in:*`，直接 fallback 到 SynthEngine 对应波形。**接口完全对齐**，等真实 SF2 就位后只换查找逻辑。

### 4. UI 组件

#### 4.1 InstrumentPicker

[`src/components/InstrumentPicker.tsx`](../../../src/components/InstrumentPicker.tsx)（新文件）：

```tsx
interface Props {
  trackId: string
  current?: InstrumentRef
  onClose: () => void
  position: { x: number; y: number }
}

export function InstrumentPicker({ trackId, current, onClose, position }: Props) {
  // 列出 builtin + user SF2 加载的音色
  // 选中 → commandBus.dispatch('multitrack:setInstrument', { trackId, instrument })
  // "Load .sf2..." 按钮 → window.mondo.openInstrumentFile()
}
```

#### 4.2 TrackHeader 集成

[`src/components/TrackHeader.tsx`](../../../src/components/TrackHeader.tsx)：
- MIDI Track（`track.kind === 'midi'`）显示一个 `<button className="instrument-btn">`
- 显示当前音色名（无则"No Instrument"）
- 点按钮 → dispatch `mondo:openInstrumentPicker` CustomEvent（带 trackId + x/y）
- 新增 `InstrumentPickerHost` 组件监听事件，挂载 Picker

### 5. 命令与 IPC

#### 5.1 命令注册

[`src/commands/ids.ts`](../../../src/commands/ids.ts) 加：
```ts
INSTRUMENTS_PICK: 'instruments:pick',
INSTRUMENTS_LOAD_SF2: 'instruments:loadSf2',
MULTITRACK_SET_INSTRUMENT: 'multitrack:setInstrument',
```

[`src/commands/registry.ts`](../../../src/commands/registry.ts) 加 `registerInstrumentCommands()`：
```ts
export function registerInstrumentCommands(): void {
  commandBus.register({
    id: CMD.MULTITRACK_SET_INSTRUMENT,
    label: 'Set Instrument',
    payloadSchema: z.object({ trackId: z.string(), instrument: InstrumentRefSchema }),
    run: (payload) => useProjectStore.getState().setInstrument(payload.trackId, payload.instrument),
  })
}
```

`registerAllCommands()` 加 `registerInstrumentCommands()`。

#### 5.2 IPC（main + preload + api）

[`electron/main/index.ts`](../../../electron/main/index.ts)：
```ts
ipcMain.handle('instruments:openSf2', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Open SoundFont',
    properties: ['openFile'],
    filters: [{ name: 'SoundFont', extensions: ['sf2'] }, { name: 'All Files', extensions: ['*'] }],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]!
  const name = filePath.split(/[\\/]/).pop() ?? filePath
  return { path: filePath, name }
})
```

[`electron/preload/index.ts`](../../../electron/preload/index.ts)：
```ts
openInstrumentFile: (): Promise<{ path: string; name: string } | null> =>
  ipcRenderer.invoke('instruments:openSf2'),
```

[`src/api/mondoApi.ts`](../../../src/api/mondoApi.ts)：
```ts
openInstrumentFile: () => Promise<{ path: string; name: string } | null>
```

### 6. Store 集成

[`src/state/projectStore.ts`](../../../src/state/projectStore.ts) 加：

```ts
import type { InstrumentRef } from '../audio/Clip'

interface ProjectState {
  // ... 现有
  setInstrument: (trackId: string, instrument: InstrumentRef | undefined) => void
}

// initial state: 无新增字段

// actions:
setInstrument: (trackId, instrument) => {
  set((s) => ({
    project: {
      ...s.project,
      tracks: s.project.tracks.map((t) =>
        t.id === trackId ? { ...t, instrument } : t,
      ),
    },
    isDirty: true,
  }))
},
```

`newProject` / `loadProject` 不需要特殊处理（`instrument` 是可选字段）。

### 7. AudioEngine 集成

[`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) 调度 MIDI clip 时（伪代码）：

```ts
// 在 scheduleMidiClip 内
for (const note of clip.notes) {
  if (track.instrument) {
    // 解析 instrument.source → SoundFontPlayer 或 SynthEngine
    if (track.instrument.source.startsWith('built-in:')) {
      // v1 占位：fallback 到 SynthEngine
      const wf = track.instrument.source.replace('built-in:', '') as Waveform
      SynthEngine.triggerNote(ctx, dest, note, when, { ...DEFAULT_SYNTH, waveform: wf })
    } else {
      // file:*：从 sfCache 查 SoundFontPlayer
      const player = sfCache.get(track.instrument.source)
      if (player) player.triggerNote(ctx, dest, note, when)
    }
  } else {
    SynthEngine.triggerNote(ctx, dest, note, when, DEFAULT_SYNTH)
  }
}
```

### 8. 阶段 1 不做（明确边界）

- Wasm 合成器
- 完整 SF2 modulators/coefs 解析
- SF3 / DLS 格式
- 音色试听按钮（v2）
- 音色搜索 / 收藏
- 用户音色库的浏览界面（v1 只显示当前 Track 可选列表）

---

## 阶段 2：4 段 EQ + Compressor 效果器

### 1. 数据模型

**无需新增字段**——`EffectInstance.type` 联合已包含 `'eq' | 'compressor'`（M7.1 扩展）。

`params` 结构：

```ts
// EQ
{
  lowFreq: 100,    // Hz
  lowGain: 0,      // dB
  midFreq: 1000,   // Hz
  midGain: 0,      // dB
  midQ: 1,         // 0.1 ~ 10
  highFreq: 8000,  // Hz
  highGain: 0,     // dB
}

// Compressor
{
  threshold: -24,  // dB
  knee: 30,        // dB
  ratio: 4,        // 1 ~ 20
  attack: 0.003,   // 秒
  release: 0.25,   // 秒
}
```

### 2. 工厂实现

#### 2.1 EQ 工厂

[`src/audio/effects/index.ts`](../../../src/audio/effects/index.ts)：

```ts
eq: {
  build(ctx, params) {
    const low = ctx.createBiquadFilter()
    low.type = 'lowshelf'
    low.frequency.value = params.lowFreq ?? 100
    low.gain.value = params.lowGain ?? 0

    const mid = ctx.createBiquadFilter()
    mid.type = 'peaking'
    mid.frequency.value = params.midFreq ?? 1000
    mid.gain.value = params.midGain ?? 0
    mid.Q.value = params.midQ ?? 1

    const high = ctx.createBiquadFilter()
    high.type = 'highshelf'
    high.frequency.value = params.highFreq ?? 8000
    high.gain.value = params.highGain ?? 0

    // 串联：low → mid → high
    low.connect(mid)
    mid.connect(high)
    // 返回复合节点（input = low, output = high）
    ;(low as any).__eqOutput = high
    return low as unknown as AudioNode  // buildEffectNode 用 input 即可
  },
}
```

`update()` 实现：

```ts
} else if (next.type === 'eq') {
  const filters = (node as unknown as { __filters?: BiquadFilterNode[] }).__filters
  if (filters) {
    const [low, mid, high] = filters
    low.frequency.setTargetAtTime(next.params.lowFreq ?? 100, ctx.currentTime, 0.01)
    low.gain.setTargetAtTime(next.params.lowGain ?? 0, ctx.currentTime, 0.01)
    mid.frequency.setTargetAtTime(next.params.midFreq ?? 1000, ctx.currentTime, 0.01)
    mid.gain.setTargetAtTime(next.params.midGain ?? 0, ctx.currentTime, 0.01)
    mid.Q.setTargetAtTime(next.params.midQ ?? 1, ctx.currentTime, 0.01)
    high.frequency.setTargetAtTime(next.params.highFreq ?? 8000, ctx.currentTime, 0.01)
    high.gain.setTargetAtTime(next.params.highGain ?? 0, ctx.currentTime, 0.01)
  }
}
```

但当前 `buildEffectNode` 假设工厂返回单个 AudioNode。需要重构：把复合节点作为 `{ input, output }` 返回，或在 build 时附加元数据到 node 上。

**简化方案**：把 low/mid/high 存在 ctx 上的隐藏 map 里（用 WeakMap）。

#### 2.2 Compressor 工厂

```ts
compressor: {
  build(ctx, params) {
    const c = ctx.createDynamicsCompressor()
    c.threshold.value = params.threshold ?? -24
    c.knee.value = params.knee ?? 30
    c.ratio.value = params.ratio ?? 4
    c.attack.value = params.attack ?? 0.003
    c.release.value = params.release ?? 0.25
    return c
  },
}
```

`update()` 实现：

```ts
} else if (next.type === 'compressor') {
  const c = node as DynamicsCompressorNode
  c.threshold.setTargetAtTime(next.params.threshold ?? -24, ctx.currentTime, 0.01)
  c.knee.setTargetAtTime(next.params.knee ?? 30, ctx.currentTime, 0.01)
  c.ratio.setTargetAtTime(next.params.ratio ?? 4, ctx.currentTime, 0.01)
  c.attack.setTargetAtTime(next.params.attack ?? 0.003, ctx.currentTime, 0.01)
  c.release.setTargetAtTime(next.params.release ?? 0.25, ctx.currentTime, 0.01)
}
```

### 3. Effect Rack UI

[`src/components/EffectRack.tsx`](../../../src/components/EffectRack.tsx)：
- 每个 effect 一行
- 已有 5 种类型（gain / pan / invertPhase / eq / compressor）
- 每种类型显示对应参数：旋钮（拖动改值）或数值输入（双击）
- 旁路/启用 checkbox
- 移除按钮

**旋钮组件** [`src/components/Knob.tsx`](../../../src/components/Knob.tsx)（新文件）：
- 接受 `value`、`min`、`max`、`step`、`onChange`
- 显示当前值（保留 2 位小数）
- 拖动改变值
- 双击重置为默认值

### 4. 命令注册

[`src/commands/ids.ts`](../../../src/commands/ids.ts) 加：
```ts
EFFECTS_ADD_EQ: 'effects:addEq',
EFFECTS_ADD_COMPRESSOR: 'effects:addCompressor',
```

[`src/commands/registry.ts`](../../../src/commands/registry.ts) `registerEffectsCommands()` 加两条，复用现有 `addEffect(trackId, type)` 模式。

### 5. 阶段 2 风险

| 风险 | 等级 | 缓解 |
|---|---|---|
| BiquadFilter 复合节点（3 段串接）超出 `buildEffectNode` 的单节点假设 | 🟡 中 | 用 WeakMap 存 low/mid/high 引用 |
| Knob 组件样式需协调 TrackHeader 与 Effect Rack | 🟢 低 | 复用 CSS 变量 |
| DynamicsCompressor threshold 设错导致 silent | 🟢 低 | 默认值 -24 dB 不至于完全 silent |

---

## 阶段 3：Loop 库（内置 16 + 外部导入 + 拖入 Arrange）

### 1. 数据模型

[`src/audio/Loop.ts`](../../../src/audio/Loop.ts)：

```ts
export type LoopKind = 'audio' | 'midi'

export interface Loop {
  id: string
  /** builtin:<id> 或 user:<relPath> */
  source: string
  kind: LoopKind
  name: string
  /** MIDI Loop 用：默认根音（用于 transposing） */
  rootNote?: number
  /** 工程 BPM（拖入时） */
  bpm?: number
  category: 'builtin-drums' | 'builtin-bass' | 'builtin-chords' | 'builtin-ambient' | 'user'
  trackName: string
  /** 长度（小节） */
  bars: number
}
```

#### 1.1 内置 Loop 库（16 个）

`src/assets/loops/`：
- **drums/**：kick-snare-hat-90 / four-on-floor-120 / shuffle-100 / breakbeat-140
- **bass/**：walking-c-major / sub-pattern / rock-eighths / funk-slap
- **chords/**：pop-progression-1564 / jazz-ii-v-i / epic-i-v / ambient-pad
- **ambient/**：drone-c / arpeggio-em / riser-impact / fx-sweep

每个 MIDI 文件含 1-2 小节音符序列。

> **v1 实现策略**：不实际生成 16 个 MIDI 文件（需要脚本和外部 MIDI 文件）。内置 Loop 用 4 个程序化生成的鼓/贝斯/和弦/氛围 pattern（runtime 生成 MIDI notes），通过 category 切换。**接口完全对齐**，等真实 .mid 文件就位后只需替换 source 数据。

### 2. 外部导入

[`electron/main/index.ts`](../../../electron/main/index.ts)：
- `loops:importAudio`：dialog.showOpenDialog，filter=`.wav`，复制到工程目录 `media/loops/`
- `loops:importMidi`：filter=`.mid`，复制到工程目录 `media/loops/`

`media/loops/` 目录在 project.json 里以 `media:` 段记录，所有 media 一并管理。

### 3. UI

#### 3.1 MediaBrowser Loops 标签

[`src/components/MediaBrowser.tsx`](../../../src/components/MediaBrowser.tsx)：
- 加一个 "Loops" 标签
- 列出 builtin + user
- 每条 Loop 项：name + bars + category
- **可拖动**

#### 3.2 拖入逻辑

- `dataTransfer.setData('application/x-mondo-loop', loopId)` 标识
- 拖到 ArrangeView：
  - 拖到空区域 → 自动创建新 Track + Clip
  - 拖到现有 Track 上 → 在该 Track 创建 Clip
- 在 [`src/components/TrackLane.tsx`](../../../src/components/TrackLane.tsx) 实现 drop handler

### 4. 命令注册

[`src/commands/ids.ts`](../../../src/commands/ids.ts) 加：
```ts
LOOPS_IMPORT_AUDIO: 'loops:importAudio',
LOOPS_IMPORT_MIDI: 'loops:importMidi',
LOOPS_DROP_TO_ARRANGE: 'loops:dropToArrange',
```

### 5. 阶段 3 风险

| 风险 | 等级 | 缓解 |
|---|---|---|
| 16 个内置 MIDI 文件实际内容 | 🟢 低 | v1 用 runtime 生成 notes，接口对齐 |
| 拖放时计算 Track 索引 | 🟡 中 | 复用 TrackLane 现有拖拽逻辑 |
| user Loop 路径相对化 | 🟢 低 | 用 project dir 相对路径 |

---

## 阶段 4：Mixer 调音台视图 + Reverb Bus

### 1. 数据模型

[`src/state/projectStore.ts`](../../../src/state/projectStore.ts)：

```ts
interface UiState {
  // ...
  /** L7: 当前主视图 */
  view: 'arrange' | 'detail' | 'mixer'
  /** L7: Reverb Bus 开关 */
  reverbBusEnabled: boolean
  /** L7: Reverb Bus 全局电平（0~1） */
  reverbBusLevel: number
}

interface AudioTrack {
  // ...
  /** L7: 每轨 send 量 */
  sends?: { reverb?: number }
}
```

**Reverb Bus 引擎层**（[`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts)）：

```ts
class AudioEngine {
  // ...
  private reverbInput: GainNode | null = null
  private reverbConvolver: ConvolverNode | null = null
  private reverbLevel: GainNode | null = null
  private trackSendNodes = new Map<string, GainNode>()  // trackId -> send gain

  /** L7: 初始化 Reverb Bus + 合成 impulse response */
  initReverbBus(): void
  /** L7: 调整单轨 send */
  setTrackSend(trackId: string, amount: number): void
  /** L7: Reverb Bus 总开关 */
  setReverbBusEnabled(enabled: boolean): void
  setReverbBusLevel(level: number): void
}
```

每轨的 effect chain 出口 → Send GainNode → Reverb Bus Convolver → reverbLevel → master。

### 2. UI

#### 2.1 MixerView 布局

[`src/views/MixerView.tsx`](../../../src/views/MixerView.tsx)（新文件）：

横向滚动 + 每轨一列：

```
| Master | Track 1 | Track 2 | Track 3 | ...
| LR     | Drums   | Bass    | Vocal   |
| Vol ●  | Vol ▮●  | Vol ▮●  | Vol ●▮  |
| Pan ─● | Pan ─●  | Pan ──● | Pan ───●|
|        | M S R   | M S R   | M S R   |
|        | Insert: | Insert: | Insert: |
|        | EQ      | Gain    | Comp    |
|        | Comp    |         | EQ      |
|        | Send    | Send    | Send    |
|        | Rev ──● | Rev ─── | Rev ──● |
```

每列：
- **Vol**：垂直推子（双击可输入 dB），写入 `track.gain`
- **Pan**：水平旋钮，写入 `track.pan`
- **M / S / R**：3 个按钮，写入 `track.muted / solo / armed`
- **Insert chain**：列出 `track.effects`，点击展开/折叠
- **Send**：1 个 Reverb 旋钮，写入 `track.sends.reverb`

#### 2.2 视图切换器

`src/components/ViewSwitcher.tsx`（新文件）or 直接在 TransportBar 加 3 个按钮：Arrange / Detail / Mixer。

### 3. 命令注册

[`src/commands/ids.ts`](../../../src/commands/ids.ts) 加：
```ts
VIEW_SWITCH_ARRANGE: 'view:switchArrange',
VIEW_SWITCH_DETAIL: 'view:switchDetail',
VIEW_SWITCH_MIXER: 'view:switchMixer',
REVERB_BUS_TOGGLE: 'reverbBus:toggle',
```

[`electron/main/index.ts`](../../../electron/main/index.ts) View 菜单追加 View Mode 子菜单：

```ts
{ label: 'View Mode', submenu: [
  { label: 'Arrange', type: 'radio' },
  { label: 'Detail', type: 'radio' },
  { label: 'Mixer', type: 'radio' },
]}
```

### 4. 阶段 4 风险

| 风险 | 等级 | 缓解 |
|---|---|---|
| Mixer 切换跨多个文件状态 | 🟡 中 | 视图切换不改 store，只改 ui.view |
| Reverb Convolver impulse response 体积 | 🟢 低 | 合成 IR 几十 KB |
| 视图切换时 EffectRack 状态保留 | 🟢 低 | EffectRack 全局挂载，不随视图销毁 |
