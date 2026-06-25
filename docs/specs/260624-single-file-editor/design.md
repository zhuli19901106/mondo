# 技术设计

## 模块划分

| 文件 | 职责 |
|---|---|
| `src/audio/bufferOps.ts` | 纯函数：`sliceAudioBuffer / deleteRange / copyRange / pasteAtOffset` |
| `src/components/waveform/drawWaveform.ts` | `drawMonoWaveform / drawDbGrid` 通用绘制工具 |
| `src/components/waveform/MiniMap.tsx` | 概览 + viewport + selection 渲染 + pointer 事件 |
| `src/components/waveform/Waveform.tsx` | 主波形 + 立体声 + dB 标尺 + 工具模式 |
| `src/components/waveform/TimeRuler.tsx` | 顶部时间标尺 |
| `src/components/waveform/InfoPanel.tsx` | 右侧元数据 / 选区数据 / bar:beat |
| `src/views/DetailView.tsx` | 重新组织成 header / toolbar / minimap / main / info-panel |
| `src/components/TrackLane.tsx` | ClipBlock 增加 selection 视觉化 |
| `src/state/projectStore.ts` | 新增 `selection / editorTool / viewport / clipboard` + 动作 |

## DetailView 布局

```
+--------------------------------------------------+
| Header: clip name  [S] [R] [Z] [Delete] [Play]  |
+-----------+----------------------------------+----+
| MiniMap   | TimeRuler                        | I  |
|           +----------------------------------+ n  |
|           | Waveform (stereo, dB grid)       | f  |
|           |                                  | o  |
|           |  selection band                  |    |
+-----------+----------------------------------+----+
```

## 数据流

- `projectStore.currentClipId` 选中 → DetailView 拿到对应 `AudioBuffer`（通过 mediaEntry 解码）
- viewport：`{ startSec, endSec }`（主波形显示区间）
- selection：`{ startSec, endSec } | null`
- editorTool：`'select' | 'razor' | 'zoom'`
- clipboard：`{ buffer: AudioBuffer, name: string } | null`

## 渲染要点

- `drawMonoWaveform(ctx, samples, opts)`：`samples` 是 `Float32Array`，`opts` 含 `width / height / mode: 'mirrored' | 'split' / dbScale`
- dB 网格：`drawDbGrid` 画 -6 / -12 / -24 / -48 四条线
- `MiniMap` 缩略图用 1 sample per pixel 平均
- `Waveform` 用 `viewport.samplesPerPixel = sampleRate * (endSec - startSec) / width` 调 min/max per pixel

## Pointer 事件

- 主 Waveform：`onPointerDown / Move / Up` + `setPointerCapture`
- Select 工具：拖 → 更新 `selection`，松开保留
- Razor 工具：点 → 调 `splitAtPlayhead(time)`，注意当前 clip 的 startTime 偏移
- Zoom 工具：拖 → 临时预览框；松开 → `zoomSelection` 或重置 viewport
- MiniMap：拖矩形中段 → 移动 viewport；拖边 → resize viewport

## 缓冲区操作

```ts
// bufferOps.ts
function sliceAudioBuffer(buf, startSec, endSec): AudioBuffer
function deleteRange(buf, startSec, endSec): AudioBuffer  // 同 clip.duration - (end-start) 长
function copyRange(buf, startSec, endSec): ClipboardPayload
function pasteAtOffset(buf, pasteAtSec, payload): AudioBuffer  // 返回新 buffer，长度 = max(buf.length, pasteAt + payload)
```

所有函数纯：不动原 buffer，构造新 AudioBuffer（用 `new AudioBuffer({...})`）。

## 撤销集成

- 每个 store action（`deleteSelection / trimSelection / splitSelection / copySelection / pasteAtPlayhead / splitAtPlayhead`）走 `updateProject(label, mutator)`
- mutator 里调 `bufferOps` 拿到新 AudioBuffer，写回对应 `MediaBufferEntry`

## 交叉引用

- 上游 L3 见 [260623-persistence-undo-media](260623-persistence-undo-media/)
- 后续 L5 见 [260625-midi-mxml-record-export](260625-midi-mxml-record-export/)
