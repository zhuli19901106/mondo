# 音频轨输入设备选择 — 任务

- [x] 重写 `src/audio/audioInput.ts`：真实 audioinput 设备枚举选项（保留 deviceId）、默认设备归一化、WASAPI 回环虚拟输入、约束构建、标签/热插拔运行时缓存。
- [x] 新增 `src/audio/useAudioInputDevices.ts` 共享 hook。
- [x] 重做 `Recorder.ts`：以 `deviceId` 选择真实设备或回环输入，按实际声道生成 AudioBuffer，改进错误信息。
- [x] 移除 TransportBar 全局“麦克风/系统内录”下拉；改为读取已预备音频轨输入设备；统一“录音”clip；补 `data-record-input-device` 与设备名 title。
- [x] TrackHeader 增加每轨输入设备下拉（默认输入设备 / 真实设备 / Windows 回环 / 已断开设备），录音中禁用；R 预备单轨互斥。
- [x] `AudioTrack.inputDeviceId` + schema v10 + v9→v10 迁移 + `setTrackInputDevice` 可撤销 action（不同轨/设备不合并撤销）。
- [x] 样式补充 `.track-input-select`。
- [x] 自动测试：`audioInput.test.ts` 4 项、`trackInputDevice.test.ts` 2 项、schema v10 往返/迁移；全量 67 文件 / 315 项通过。
- [x] `pnpm typecheck` / `pnpm build` 通过。
- [x] 真实 Electron 运行中 UI 验证：真实 Realtek deviceId 选项、切换输入生效、WASAPI 回环录制 440Hz 系统输出 2.163s WAV 非静音（peak 0.2961 / RMS 0.0934）、工程持久化 v10 + inputDeviceId + “录音” clip；验证后恢复原工程。
- [x] 录音实时反馈：录音中轨道/轨道头变红、红色“录音中”片段随时间增长并实时绘制波形、时间/播放头/REC 指示推进；停止后预览由正式“录音”片段取代（`recordingPreviewStore` + `Recorder.onPeak` + `TrackLane`/`TrackHeader`/`ArrangeView`/`TransportBar`）。
- [ ] 设备可用时人工补测：真实 Stereo Mix（Windows 启用后出现并拍到系统声音）与 USB 麦克风；多轨同时录音与输入监听开关留后续。
