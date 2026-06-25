# L8 设计

> 日期：2026-06-25
> 前置：[requirements.md](./requirements.md)
> 父总览：[../README.md](../../README.md)

---

## 1. 数据模型

### 1.1 Project 扩展（[src/audio/Clip.ts](../../src/audio/Clip.ts)）

```ts
export type TimeSignature = '4/4' | '3/4' | '6/8' | '7/8'
export type KeyRoot = 'C' | 'G' | 'D' | 'A' | 'E' | 'B' | 'F#'
export type KeyMode = 'major' | 'minor'
export interface ProjectKey { root: KeyRoot; mode: KeyMode }

export interface Project {
  name: string
  sampleRate: number
  tempo: number                  // BPM
  timeSignature: TimeSignature   // L8 新增，默认 '4/4'
  key: ProjectKey                // L8 新增，默认 { root: 'C', mode: 'major' }
  tracks: AudioTrack[]
  clips: AnyClip[]
  groups?: ClipGroup[]
  /** L8: 节拍器总线开关（与工程一起保存） */
  metronomeEnabled?: boolean
}
```

`createProject()` 默认值：

```ts
export function createProject(): Project {
  return {
    name: 'Untitled',
    sampleRate: 44100,
    tempo: 120,
    timeSignature: '4/4',                 // L8
    key: { root: 'C', mode: 'major' },    // L8
    tracks: [],
    clips: [],
    groups: [],
  }
}
```

### 1.2 ProjectState 新增（[src/state/projectStore.ts](../../src/state/projectStore.ts)）

```ts
// 新增 actions
setProjectTempo: (bpm: number) => void
setProjectTimeSignature: (ts: TimeSignature) => void
setProjectKey: (k: ProjectKey) => void
toggleMetronome: () => void
```

每个 setter 必须：
1. 调用 `commit('setProjectTempo' | ...)` 走 undo 链路
2. 同步通知 `getAudioEngine()`（tempo 改 → 重排节拍器；metronome toggle → 静音/恢复）

### 1.3 PersistedProject v7（[src/project/schema.ts](../../src/project/schema.ts)）

```ts
export const PROJECT_SCHEMA_VERSION = 7

export interface PersistedProject {
  // ... 现有
  timeSignature?: TimeSignature   // v7
  key?: ProjectKey                // v7
  metronomeEnabled?: boolean      // v7
}

// 新增迁移函数
function migrateV6ToV7(p: PersistedProject): PersistedProject {
  return {
    ...p,
    version: 7,
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    metronomeEnabled: false,
  }
}

// migrateProject 主调度
function migrateProject(p: PersistedProject): PersistedProject {
  let cur = p
  if (cur.version < 6) cur = migrateV5ToV6(cur)
  if (cur.version < 7) cur = migrateV6ToV7(cur)
  return cur
}
```

### 1.4 AudioEngine 扩展（[src/audio/AudioEngine.ts](../../src/audio/AudioEngine.ts)）

```ts
class AudioEngine {
  // 已有 masterGain / masterAnalyser
  private metronomeBus: GainNode | null = null  // L8 新增
  private metronomeEnabled = false              // L8 新增

  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled
    if (this.metronomeBus) this.metronomeBus.gain.value = enabled ? 0.6 : 0
  }

  scheduleMetronomeClicks(
    fromTime: number,
    toTime: number,
    tempoBpm: number,
    timeSig: TimeSignature,
  ): void {
    // 1. 决定基本间隔：
    //    4/4 / 3/4 / 7/8 → 按 beat (1/4 音符)
    //    6/8 → 按 1/8 音符（secPerBeat / 2）
    // 2. 决定重拍规则：
    //    4/4 → 第 1 拍
    //    3/4 → 第 1 拍
    //    6/8 → 第 1 + 第 4 拍
    //    7/8 → 第 1 拍
    // 3. 在 [fromTime, toTime] 区间内对每个 beat 创建 OscillatorNode：
    //    - 重拍：square 1000 Hz，gain 0.4，duration 0.04s
    //    - 弱拍：sine 800 Hz，gain 0.2，duration 0.04s
    // 4. 连接到 metronomeBus → masterAnalyser → ctx.destination
  }
}
```

`play()` 在排程 MIDI clip 之后，调用 `scheduleMetronomeClicks` 在相同区间排程节拍器。

---

## 2. 命令系统扩展（[src/commands/ids.ts](../../src/commands/ids.ts)）

```ts
// Transport
TRANSPORT_SET_TEMPO:           'transport:setTempo'           // payload: number (bpm)
TRANSPORT_SET_TIME_SIG:        'transport:setTimeSig'         // payload: '4/4' | '3/4' | '6/8' | '7/8'
TRANSPORT_SET_KEY:             'transport:setKey'             // payload: { root, mode }
TRANSPORT_TOGGLE_METRONOME:    'transport:toggleMetronome'

// Piano Roll（M8.2 / M8.3 用）
PIANOROLL_TOOL_SELECT:         'pianoRoll:toolSelect'
PIANOROLL_TOOL_DRAW:           'pianoRoll:toolDraw'
PIANOROLL_TOOL_ERASE:          'pianoRoll:toolErase'
PIANOROLL_QUANTIZE_BAR:        'pianoRoll:quantizeBar'
PIANOROLL_QUANTIZE_BEAT:       'pianoRoll:quantizeBeat'
PIANOROLL_QUANTIZE_HALF:       'pianoRoll:quantizeHalf'
PIANOROLL_QUANTIZE_SIXTEENTH:  'pianoRoll:quantizeSixteenth'
PIANOROLL_SELECT_ALL:          'pianoRoll:selectAll'
PIANOROLL_DELETE:              'pianoRoll:delete'
PIANOROLL_SCALE_HIGHLIGHT:     'pianoRoll:scaleHighlight'     // toggle
```

[src/commands/registry.ts](../../src/commands/registry.ts) 新增 `registerTransportCommands()`，并在 [App.tsx](../../src/App.tsx) 注册入口调用。

---

## 3. Electron 菜单（[electron/main/index.ts](../../electron/main/index.ts)）

**Transport 菜单**（在 View 之前插入）：

```ts
{
  label: 'Transport',
  submenu: [
    {
      label: 'Tempo',
      submenu: [
        mkItem('60 BPM',  'transport:setTempo', { payload: 60,  type: 'radio' }),
        mkItem('80 BPM',  'transport:setTempo', { payload: 80,  type: 'radio' }),
        mkItem('100 BPM', 'transport:setTempo', { payload: 100, type: 'radio' }),
        mkItem('120 BPM', 'transport:setTempo', { payload: 120, type: 'radio' }),
        mkItem('140 BPM', 'transport:setTempo', { payload: 140, type: 'radio' }),
        mkItem('160 BPM', 'transport:setTempo', { payload: 160, type: 'radio' }),
      ],
    },
    {
      label: 'Time Signature',
      submenu: [
        mkItem('4/4', 'transport:setTimeSig', { payload: '4/4', type: 'checkbox' }),
        mkItem('3/4', 'transport:setTimeSig', { payload: '3/4', type: 'checkbox' }),
        mkItem('6/8', 'transport:setTimeSig', { payload: '6/8', type: 'checkbox' }),
        mkItem('7/8', 'transport:setTimeSig', { payload: '7/8', type: 'checkbox' }),
      ],
    },
    {
      label: 'Key',
      submenu: [
        // Major
        mkItem('C Major',  'transport:setKey', { payload: { root: 'C',  mode: 'major' }, type: 'checkbox' }),
        mkItem('G Major',  'transport:setKey', { payload: { root: 'G',  mode: 'major' }, type: 'checkbox' }),
        mkItem('D Major',  'transport:setKey', { payload: { root: 'D',  mode: 'major' }, type: 'checkbox' }),
        mkItem('A Major',  'transport:setKey', { payload: { root: 'A',  mode: 'major' }, type: 'checkbox' }),
        mkItem('E Major',  'transport:setKey', { payload: { root: 'E',  mode: 'major' }, type: 'checkbox' }),
        mkItem('B Major',  'transport:setKey', { payload: { root: 'B',  mode: 'major' }, type: 'checkbox' }),
        mkItem('F# Major', 'transport:setKey', { payload: { root: 'F#', mode: 'major' }, type: 'checkbox' }),
        // Minor
        mkItem('A Minor',  'transport:setKey', { payload: { root: 'A',  mode: 'minor' }, type: 'checkbox' }),
        mkItem('E Minor',  'transport:setKey', { payload: { root: 'E',  mode: 'minor' }, type: 'checkbox' }),
        mkItem('B Minor',  'transport:setKey', { payload: { root: 'B',  mode: 'minor' }, type: 'checkbox' }),
        mkItem('D Minor',  'transport:setKey', { payload: { root: 'D',  mode: 'minor' }, type: 'checkbox' }),
        mkItem('G Minor',  'transport:setKey', { payload: { root: 'G',  mode: 'minor' }, type: 'checkbox' }),
      ],
    },
    sep,
    mkItem('Toggle Metronome', 'transport:toggleMetronome', {
      accelerator: 'M',
      type: 'checkbox',
      checked: () => useProjectStore.getState().project.metronomeEnabled,
    }),
  ],
},
```

> 注：Tempo submenu 用固定预设列表（不引入自定义 slider）；用户在 TransportBar 内输入精确 BPM。

---

## 4. UI 改造

### 4.1 TransportBar（[src/components/TransportBar.tsx](../../src/components/TransportBar.tsx)）

在现有 View 切换器左边插入一段 tempo/拍号/调号控件：

```tsx
<div className="transport-controls">
  <input
    type="number"
    className="tempo-input"
    value={tempo}
    min={20}
    max={300}
    onChange={(e) => setTempo(Number(e.target.value))}
  />
  <span>BPM</span>

  <select value={timeSig} onChange={(e) => setTimeSig(e.target.value as TimeSig)}>
    <option value="4/4">4/4</option>
    <option value="3/4">3/4</option>
    <option value="6/8">6/8</option>
    <option value="7/8">7/8</option>
  </select>

  <select value={keyRoot} onChange={(e) => setKeyRoot(e.target.value as KeyRoot)}>
    {/* 7 个根音 */}
  </select>
  <select value={keyMode} onChange={(e) => setKeyMode(e.target.value as KeyMode)}>
    <option value="major">Major</option>
    <option value="minor">Minor</option>
  </select>

  <button
    className={metronomeEnabled ? 'metro-on' : 'metro-off'}
    onClick={toggleMetronome}
    title="Toggle Metronome (M)"
  >
    {metronomeEnabled ? '🔊' : '🔇'}
  </button>
</div>
```

### 4.2 ProjectSettingsDialog（[src/components/ProjectSettingsDialog.tsx](../../src/components/ProjectSettingsDialog.tsx)）

去掉 `tempo / sampleRate 不能热改` 的 alert 警告（仅保留 sampleRate 不能热改）；tempo / 拍号 / 调号改为可写并 OK 时调 store。

---

## 5. 渲染管线

### 5.1 节拍器时序

```mermaid
sequenceDiagram
    participant User
    participant TransportBar
    participant Store
    participant AudioEngine
    participant WebAudio

    User->>TransportBar: 点 ▶ Play
    TransportBar->>AudioEngine: play(tracks, clips, fromTime)
    AudioEngine->>AudioEngine: scheduleMidiClips(...)
    AudioEngine->>AudioEngine: scheduleMetronomeClicks(fromTime, toTime)
    AudioEngine->>WebAudio: 创建 OscillatorNode × N（click）
    WebAudio-->>User: ♪ ♩ ♩ ♩

    User->>TransportBar: 拖动 BPM 输入
    TransportBar->>Store: setProjectTempo(140)
    Store->>AudioEngine: setMetronomeEnabled(...)（不重排）
    Note over AudioEngine: tempo 在下次 play() 时生效
```

**v1 简化策略**：tempo 在播放中改了，**下一段 playRange 才生效**，不打断当前调度。

### 5.2 Scale Highlight 数据流（M8.2/M8.3 用）

```mermaid
flowchart LR
    Key[Project.key] --> ScaleTable[scale table 12 booleans]
    Pitch[MidiNote.pitch % 12] --> Lookup
    ScaleTable --> Lookup
    Lookup --> Highlight{out-of-key?}
    Highlight -->|yes| RedOverlay[rgba(255,80,80,0.05)]
    Highlight -->|no| Normal[transparent]
```