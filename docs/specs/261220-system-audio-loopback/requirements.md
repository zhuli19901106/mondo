# 需求文档：系统内录（Stereo Mix / Windows 回环）录音首切片（system-audio-loopback）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 所属：M1 音频录音能力补齐（DAW 系统内录；可作为外部浏览器/播放器参考音频采集入口）
> 执行记录：[系统内录执行记录](../../discuss/20261220-系统内录-StereoMix回环录音执行记录.md)

## 简介

现有音频录音仅通过 `getUserMedia` 默认麦克风采集，缺少 DAW 基本的“系统内录（Stereo Mix / 系统音频回环）”能力。本切片新增录音输入源选择：麦克风（保留既有预备拍+播放工程录音流程）与系统内录（Windows Electron `getDisplayMedia` 系统音频回环；失败回退 Stereo Mix / 立体声混音输入设备），直接捕获系统输出并生成“内录”音频片段；同时修复生产构建中 AudioWorklet 加载被 CSP 拦截导致录音不可用的问题。

## 用户故事

作为用户，我希望在一条预备录音的音频轨上选择“系统内录”，按录音后直接捕获系统正在播放的声音（例如在外部浏览器播放参考乐曲），停止后生成一个“内录”音频片段，用于后续分析、节拍对齐或再创作。

## 验收标准

1. 主进程系统回环策略（`electron/main/displayMedia.ts`、`electron/main/index.ts`）：
   - 新增纯函数 `selectLoopbackStreams(sources, platform)`：仅 `win32` 且存在来源时返回 `{ video: sources[0], audio: 'loopback' }`，其他返回 `{}`；
   - `app.whenReady` 中安装 `session.defaultSession.setDisplayMediaRequestHandler`：Windows 下调用 `desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:1,height:1}})` 返回 `selectLoopbackStreams(sources)`；异常回调 `{}`；非 Windows 不安装；
2. 录音器输入源（`src/audio/audioInput.ts`、`src/audio/Recorder.ts`）：
   - `RecordInputSource = 'microphone' | 'system'`；`RECORD_INPUT_SOURCES`（麦克风/系统内录）、`isSystemAudioDeviceLabel`、`findSystemAudioInputDevice`（仅 `audioinput` 且 `deviceId` 非空，标签匹配 `stereo mix|立体声混音|what u hear|loopback|内录`，不区分大小写）与 `recordInputSourceLabel`；
   - `RecorderOptions` 新增 `source?: RecordInputSource`、`deviceId?: string`；`source:'system'` 默认 `channelCount=2`；
   - 系统内录流获取顺序：Windows 且存在 `getDisplayMedia` 时请求 `{video:true,audio:true}`，有音频轨则最佳努力关闭回声消除/降噪/自动增益并返回流（视频轨保留到 dispose 统一停止）；否则回退 `enumerateDevices` 找系统音频输入设备并用 `getUserMedia` 指定 deviceId；均失败抛出中文错误“无法打开系统内录：未找到可用回环音源或 Stereo Mix 设备…”；
   - 修复 AudioWorklet 加载：将 worklet 源码内联为 `recorderWorkletSource.ts` 字符串，经 `Blob` URL 注册 `addModule`（不再 fetch 错误 MIME 的 data URL），CSP `script-src` 允许 `blob:`；`stop()` 组装缓冲时跳过缺失/空通道数据，避免单声道回环流复制第二通道异常；`dispose()` 停止全部轨道（含视频轨）；
3. 录音 UI（`src/components/TransportBar.tsx`）：
   - 录音控件旁新增录音输入源下拉 `data-record-source`（选项 `microphone` 麦克风 / `system` 系统内录；录音中禁用；选择存 `localStorage['mondo.recordSource']`，失败安全回退麦克风）；录音按钮新增 `data-record-source-active`，title 按输入源区分（系统内录提示不播放工程/节拍器）；
   - 系统内录启动：需已有音频轨按 `R` 预备；不启用预备拍、不播放节拍器、不自动播放工程；获取系统流并恢复 AudioContext 后立即 `startCapture()`；停止后生成名称“内录”的音频 clip（`startTime`=开始录音时播放头、时长=缓冲时长、fadeIn/out 0.01）并单次 `commit('recording')`；异常时释放 pending recorder 并显示错误；
   - 麦克风启动保持既有行为（预备拍、节拍器、播放工程、裁剪开头偏移、clip 名“录音”）；
4. 自动测试：
   - `src/audio/__tests__/audioInput.test.ts` 3 项：Stereo Mix/立体声混音/What U Hear/Loopback 标签识别与非设备标签拒绝；仅选 audioinput 且有效 deviceId/Stereo Mix 设备；源标签；
   - `electron/main/__tests__/displayMedia.test.ts` 2 项：Windows 选择首屏+loopback、非 Windows 返回空；无来源返回空；
   - 全量测试、typecheck、build 通过；
5. Electron 实测（真实系统回环）：全新工程导入 WAV 形成音频轨 → 检查输入源下拉含麦克风/系统内录 → 音频轨按 R 预备 → 选系统内录 → 点击录音（录音中 `recOn=true`、source=system、下拉禁用、播放按钮仍为“播放（空格）”（未自动播放工程）、无错误）→ 页面内播放 440Hz 测试振荡器模拟外部播放器输出约 1.5s → 停止录音（无错误、下拉恢复可用）→ 时间线出现“内录”与导入的 `a5-follow.wav` 两个音频 clip → 另存独立临时目录校验 `version=9`、音频轨含“内录”clip（时长约 1.81s）→ 解析该 clip 的 WAV：2 声道 / 48kHz / 16-bit / 时长约 1.81s / peak=1 / RMS≈0.235（非静音，证明真实回环捕获成功）→ 无 console error/warning、无对话框；
6. 文档回写：独立 spec 三件套 + 执行记录 + 路线现状/README/specs 索引；不新增依赖/schema 字段（仍 v9）。

## 范围外

- 不做系统内录带工程播放/节拍器同时录制的“内录+回放”混合模式（当前系统内录为避免把工程/节拍器录进去，不自动播放工程；如需可后续加显式开关）；
- 不做录音设备选择列表 UI（麦克风指定 deviceId 能力留在 Recorder 接口，系统回环自动选择主屏/系统设备）；
- 不做内录实时波形/电平表、分轨系统音频捕获（仅整体系统输出回环）；
- 不修改工程 schema v9，不引入原生 Node 音频模块/新依赖。
