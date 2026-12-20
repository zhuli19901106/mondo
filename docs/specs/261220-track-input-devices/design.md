# 音频轨输入设备选择 — 设计

## 数据模型与 schema v10

- `AudioTrack.inputDeviceId?: string`（`src/audio/Clip.ts`）：`undefined` / 空 / `'default'` 表示跟随系统默认输入设备；否则为真实 `audioinput` 设备 `deviceId` 或 `'windows-wasapi-loopback'`。
- `PersistedTrack.inputDeviceId?: string`；`PROJECT_SCHEMA_VERSION = 10`；新增 `migrateV9ToV10`（旧工程缺省 `undefined`）；`toPersisted` / `fromPersisted` 归一化（去空白，空/`default`→`undefined`）。
- `projectStore` 新增可撤销 action `setTrackInputDevice(trackId, deviceId?)`（label 含 trackId 与设备值，避免不同轨/不同值在 500ms 合并窗口内被合并成一步撤销）；`setTrackArmed` 预备某条音频轨时取消其他音频轨的 R。

## 输入设备模块 `src/audio/audioInput.ts`

纯函数（可单测）：

- `buildAudioInputOptions(devices, {includeLoopback})`：过滤 `kind==='audioinput'`、空 `deviceId`；当存在真实设备时跳过浏览器伪入口 `default` / `communications`（UI 单独提供“默认输入设备”）；按 `deviceId` 去重；保留真实设备名称与 `deviceId`；`includeLoopback` 时追加 WASAPI 回环虚拟设备。
- `normalizeInputDeviceId(id)`、`isLoopbackInputDeviceId(id)`、`audioInputDeviceLabel(deviceId, devices)`、`buildAudioInputConstraints(deviceId)`（关闭回声消除/降噪/自动增益，指定 `deviceId:{exact}`）。

运行时缓存：

- `refreshAudioInputDevices()`：`enumerateDevices()`；若所有 audioinput 的 label 为空，首次短暂 `getUserMedia({audio:true})` 取得授权后立刻停止并重新枚举以显示真实设备名；Windows UA 加入 WASAPI 回环虚拟设备；监听 `devicechange` 热插拔。
- `subscribeAudioInputDevices` + `useAudioInputDevices` 供所有轨道头与 TransportBar 共享。

## 录音器 `src/audio/Recorder.ts`

- 删除 `RecordInputSource` / `source:'system'`；`RecorderOptions.deviceId` 为唯一输入选择。
- 真实设备：`getUserMedia({audio: {...buildAudioInputConstraints(deviceId), channelCount:2}})`；失败给出含目标设备的中文错误。
- 回环虚拟设备：`getDisplayMedia({video:true,audio:true})`（Electron Windows loopback），失败报“无法打开 Windows 系统声音回环（WASAPI）”。
- 声道数以 worklet 实际输入 channels 为准（1 或 2），避免单声道设备生成空右声道。

## UI

- `TrackHeader`（所有音频轨）始终显示 `.track-input-select`（`data-track-input-device={trackId}`）：
  - 首项 `默认输入设备`（value=""）；
  - 其后每个真实 `audioinput` 设备（option value 为真实 `deviceId`，带 `data-device-id`）；
  - 末尾（Windows）`系统声音回环 (Windows WASAPI)`（value=`windows-wasapi-loopback`）；
  - 已保存但当前不可用的设备显示为“已断开/不可用设备”选项，不静默改设备；
  - 录音中下拉与 R 禁用；title 显示设备名与 deviceId。
- `TransportBar`：移除全局 record-source 下拉；录音按钮读取已预备音频轨的输入设备，title 显示当前输入设备名（如“开始录音（输入：麦克风阵列 (Realtek(R) Audio)”），`data-record-input-device` 暴露当前 deviceId。回环虚拟输入直接开始捕获（不播预备拍/工程避免自录）；真实输入设备走原有预备拍 + 工程播放录音流程。
- clip 统一命名“录音”。

## 测试

- `audioInput.test.ts`：真实设备选项（含 Realtek/USB/Stereo Mix deviceId）、伪入口过滤、回环虚拟设备、约束构建、不可用设备标签。
- `trackInputDevice.test.ts`：每轨独立保存 deviceId、撤销恢复、单轨预备互斥。
- `schema.test.ts`：v10 往返 inputDeviceId、v9→v10 迁移。
- 真实 Electron（运行中的 Mondo UI）：设备下拉含真实 64 位 deviceId 的 Realtek 麦克风与 WASAPI 回环；选择/切换生效；选择回环录制 440Hz 系统输出 2.163s，WAV 2ch/48kHz/16-bit、peak 0.2961、RMS 0.0934，保存工程 v10 且轨道 `inputDeviceId` 与 clip“录音”正确。
