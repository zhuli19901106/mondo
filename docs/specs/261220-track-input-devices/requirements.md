# 音频轨输入设备选择（每轨独立，deviceId）— 需求

## 背景与问题

此前录音把输入做成 TransportBar 全局下拉“麦克风 / 系统内录”两种伪模式：

- 不是真实输入设备列表，没有 deviceId；
- 所有音频轨共享一个全局输入源，无法做到“这条轨录 Realtek 麦、那条轨录 USB 麦、另一条轨录 Stereo Mix / 系统回环”；
- Stereo Mix 被隐藏在“系统内录”模式内部当回退，逻辑不透明，违背 DAW 常识。

## 目标

按正规音频工作站（参考 Adobe Audition 轨道输入选择）模型重做：

1. **每条音频轨独立选择录音输入设备**，轨道头显示输入设备下拉框。
2. 下拉框来自 `navigator.mediaDevices.enumerateDevices()` 的真实 `audioinput` 设备，选项 value 为设备真实 `deviceId`；包含 Realtek 内置麦克风、USB 麦克风、Stereo Mix 等系统暴露的所有输入设备（Windows 启用 Stereo Mix / 连接 USB 麦后自动出现）。
3. Windows Electron 额外提供一个以普通输入设备身份出现的虚拟设备“系统声音回环 (Windows WASAPI)”，固定 `deviceId = windows-wasapi-loopback`，用于未启用 Stereo Mix 时捕获系统输出。
4. 移除全局“麦克风 / 系统内录”下拉与 `source:'system'` 伪模式；录音按钮统一使用已按 R 预备音频轨的输入设备；clip 统一命名“录音”。
5. 轨道输入设备随工程持久化（schema v10：`AudioTrack.inputDeviceId?`，`undefined` 表示系统默认输入设备），支持撤销/重做与保存/重载；旧工程 v9→v10 迁移缺省跟随默认输入设备。
6. 单录音流限制：同时只允许一条音频轨处于 R 预备状态，避免误录其他轨。

## 非目标（后续切片）

- 多轨同时录音（多条 R + 多 Recorder 并行）暂不做，当前预备新轨会取消其他音频轨的 R。
- 轨道输入监听混合/监听开关（Audition 的“混合/监听”）暂不新增；保留既有轨道电平表。
- 当前机器未启用 Stereo Mix / 未连接 USB 麦克风，真实 Stereo Mix 与 USB 硬件录音待设备可用时人工验收；自动测试覆盖设备枚举构建逻辑与真实 Realtek + WASAPI 回环录音。
