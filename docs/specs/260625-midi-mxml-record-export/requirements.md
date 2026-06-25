# 需求文档

## 简介

让 mondo 从「只支持 wav audio 的 DAW」升级到「同时支持 wav + midi + musicxml + 录音 + 导出」的轻量多轨工作站。

## 需求

### 需求 1 - Track / Clip 多类型 + Schema 升级

**用户故事：** 作为用户，我希望一个工程里能混合 audio / midi track。

#### 验收标准

1. `Track.kind: 'audio' | 'midi'`。
2. `AudioTrack` / `MidiTrack` 共用同一接口；`MidiTrack` 没有 media 引用。
3. `AudioClip` / `MidiClip` 用 `kind` 字段辨识，是 `AnyClip` 联合类型。
4. `Project.clips: AnyClip[]`。
5. 工程持久化升 v2（`PROJECT_SCHEMA_VERSION = 2`）：`PersistedTrack` 加 `kind`、`PersistedProject` 加 `midiClips` 段。
6. v1 工程加载自动迁移：所有 v1 track 视作 audio，`midiClips` 默认空。

### 需求 2 - MIDI 调度 / 合成

**用户故事：** 作为用户，我希望 midi clip 在播放时能听到声音。

#### 验收标准

1. `SynthEngine` 提供 4-voice oscillator + ADSR + 白噪声鼓噪。
2. `AudioEngine.play` 按 `clip.kind` 分流：audio → `AudioBufferSourceNode`，midi → `SynthEngine.triggerNote`。
3. 4 voice 抢声策略：超出时停最早启动的 voice（steal oldest）。
4. `midiNoteToFreq` 用 A4=440Hz 标准。
5. ADSR 段在 `releaseStart = max(attack+decay, endTime)` 后开始，stop 在 `releaseStart + release` 后。
6. 选区 preview / bounce 同样按 kind 调度（`Bounce.ts` 用 `OfflineAudioContext` 走同一 `triggerNote` 路径）。

### 需求 3 - 录音

**用户故事：** 作为用户，我希望按 Rec 把麦克风录成 audio clip。

#### 验收标准

1. TransportBar `● Rec` 按钮 → 调 `getUserMedia` + AudioWorklet → 累积 chunks。
2. `Recorder` 暴露 `start/stop/dispose` + `elapsedSec()`。
3. worklet 文件 `recorder.worklet.ts` 独立，加 `// @ts-nocheck`（worklet 类型不通用）。
4. Stop 时把 chunks 组装成 `AudioBuffer`，加到第一个 audio track 末尾（没有则新建）。
5. 录音期间 TransportBar 显示 `■ Rec Xs`，X 是 elapsedSec。

### 需求 4 - 导出（Bounce）

**用户故事：** 作为用户，我希望把工程（或一段区间）离线渲染成 wav。

#### 验收标准

1. TitleBar `Bounce` 按钮 → `saveWavDialog` 选目标路径。
2. `bounceProjectToWav` 调 `Bounce.bounceToWav`：起 `OfflineAudioContext`、按工程时间线调度 audio + midi、调用 `startRendering()`、再 `encodeWavFromBuffer`。
3. 渲染结束写文件到目标路径（用 IPC `writeFile`）。
4. 渲染过程中 TitleBar `Bouncing…` 状态显示。

### 需求 5 - 互操作：SMF / MusicXML

**用户故事：** 作为用户，我希望 midi clip 能从 SMF / MusicXML 文件导入。

#### 验收标准

1. `smf.ts` 解析 Standard MIDI File type-1（note on/off / tempo / trackName）。
2. `musicXml.ts` 解析 MusicXML 3.1 score-partwise（notes / tempo / time signature），不支持 chord / beam。
3. 反向：`fromMidiNotes(notes, ppq, tempoUs, trackName)` 输出 SMF 字节，`buildMusicXml` 输出 MusicXML 字符串。
4. 解析后的 notes 通过 store `importMidiClip(trackId, name, notes, duration)` 落到工程。
5. IPC `openMusicXmlDialog` / `saveMusicXmlDialog` 走原生 dialog；`.mxl`（压缩）暂不支持。

## 范围外

- MIDI 编辑器（piano roll）交互：L5 范围内只把"播放 MIDI"做掉，"画 / 改 note"留给下一轮
- VST / AU 插件
- 实时乐器输入识别
- 多通道 bus routing
- 输入设备选择 UI（用浏览器默认）
- 节拍量化 / snap
