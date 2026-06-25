# 技术设计（草案）

> 待开工细化。

## 模块预划分

| 文件 | 职责 |
|---|---|
| `src/audio/SynthEngine.ts` | 4-voice 振荡器 + ADSR + 鼓噪 |
| `src/audio/smf.ts` | Standard MIDI File type-1 编解码（手写） |
| `src/audio/musicXml.ts` | MusicXML 3.1 score-partwise 编解码（手写） |
| `src/audio/Recorder.ts` | AudioWorklet + RingBuffer |
| `src/audio/Bounce.ts` | OfflineAudioContext 渲染 + 写 wav |
| `src/state/projectStore.ts` | midi / recording / bounce 动作 |
| `electron/main/index.ts` | `saveWav / openMusicXml / saveMusicXml / writeFile / readFileBytes` IPC |

## 数据模型

```ts
type TrackKind = 'audio' | 'midi' | 'instrument';

type AnyClip =
  | { kind: 'audio'; ...AudioClipFields }
  | { kind: 'midi'; notes: MidiNote[]; ...MidiClipFields };

type MidiNote = { id: string; pitch: number; velocity: number; startSec: number; durationSec: number };
```

## 调度

- `AudioEngine.play` 按 `clip.kind` dispatch：
  - audio → 老路径（AudioBufferSourceNode）
  - midi / instrument → SynthEngine.start(notes, when)
- OfflineAudioContext 走相同调度函数
