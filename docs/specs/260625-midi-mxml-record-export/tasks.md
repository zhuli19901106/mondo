# 实施计划

- [x] 1. L5.1 Clip.ts 加 `TrackKind` / `MidiNote` / `MidiClip` / `AnyClip`
  - 改 `AudioClip` 加 `kind: 'audio'` 字段、`AudioTrack` 加 `kind`
  - 给 store / engine / UI 关键路径加 `isAudioClip` type guard 收窄
  - _需求：1_

- [x] 2. L5.2 抽 `wavEncoder.ts`（独立工具，供 save / bounce 共用）
  - 从 `projectStore` 末尾的 inline 编码函数提出来
  - 返回 `ArrayBuffer`
  - _需求：4_

- [x] 3. L5.3 `SynthEngine`：4-voice 振荡器 + ADSR + 鼓噪
  - `midiNoteToFreq` / `triggerNote(BaseAudioContext, ...)` / `triggerDrumHit`
  - 单例 + `panic()`
  - _需求：2（midi 播放）_

- [x] 4. L5.4 SMF type-1 编解码（手写，零依赖）
  - parse / dump / toMidiNotes / fromMidiNotes
  - 覆盖 note on/off / tempo / trackName
  - _需求：2_

- [x] 5. L5.5 MusicXML 3.1 score-partwise 编解码（手写）
  - DOMParser 读 + 模板写
  - 仅 notes / tempo / time signature（无 chord / beam）
  - _需求：2_

- [x] 6. L5.6 录音：`AudioWorklet` processor + `Recorder` 类
  - worklet 单独文件 + `// @ts-nocheck`
  - `Recorder.start/stop/dispose` + 1:1 channel layout
  - _需求：3_

- [x] 7. L5.7 `Bounce.ts`：`OfflineAudioContext` 渲染 + 写 WAV
  - `bounceProject` / `bounceToWav`
  - 支持 audio + midi 调度
  - _需求：4_

- [x] 8. L5.8 schema v2 + v1→v2 migration
  - `PersistedTrack` 加 `kind`、`PersistedProject` 加 `midiClips`
  - `fromPersisted` 调 `migrateV1ToV2`
  - _需求：1_

- [x] 9. L5.9 `AudioEngine.play` 按 `clip.kind` dispatch
  - audio → `createBufferSource` 老路径
  - midi → `synth.triggerNote`
  - _需求：2_

- [x] 10. L5.10 store 加 MIDI / recording / bounce actions
  - `addMidiTrack` / `addMidiClip` / `setMidiClipNotes` / `importMidiClip`
  - `isRecording` + `setRecording`
  - `bounceProjectToWav`
  - _需求：1、2、3、4_

- [x] 11. L5.11 IPC：`saveWavDialog` / `openMusicXmlDialog` / `saveMusicXmlDialog` / `writeFile` / `readFileBytes`
  - main 进程注册 + preload 暴露 + `MondoApi` 类型补齐
  - .mxl 暂不支持
  - _需求：1、2、4_

- [x] 12. L5.12 `MidiClipPreview` + `TrackLane` 按类型 dispatch
  - `MidiClipBlock`：mini piano roll canvas
  - `MidiClipPreview` 工具
  - _需求：1_

- [x] 13. L5.13 UI 按钮：`TransportBar` / `TitleBar` / `MediaBrowser`
  - TransportBar：+MIDI / ● Rec
  - TitleBar：Bounce → 弹 saveWavDialog → writeFile
  - _需求：1、2、3、4_

- [x] 14. L5.14 `TrackHeader` 按 kind 区分图标
  - 在 color-dot 旁加 `kind-badge`（A / M）
  - _需求：1_

- [x] 15. L5.15 验证：typecheck + build + lint
  - `pnpm typecheck` ✅
  - `pnpm build` ✅
  - `pnpm lint` ✅
  - _需求：所有_

> 已知未做：MIDI 编辑器（piano roll）交互在 L5 范围之外。`addMidiClip` 默认 notes 为空，用户需通过 SMF/MusicXML 导入或后续 piano roll 编辑。L5 把"播放 MIDI 调度"做完了，"画 + 编辑 note"留给下一轮。
