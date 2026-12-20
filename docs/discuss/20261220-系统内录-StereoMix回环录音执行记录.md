# 系统内录执行记录：Stereo Mix / Windows 回环录音首切片

> 日期：2026-12-20
> 范围：M1 音频录音能力补齐——录音输入源新增“系统内录”（Windows Electron `getDisplayMedia` 系统音频回环 + Stereo Mix/立体声混音设备回退），并修复生产构建中 AudioWorklet 被 CSP 拦截导致录音不可用的问题
> 规范：[docs/specs/261220-system-audio-loopback/](../specs/261220-system-audio-loopback/requirements.md)
> 背景：用户指出 DAW 缺少基本“内录 / Stereo Mix”能力，导致无法录制外部浏览器播放的参考音频做分析复刻

## 1. 目标与边界

- 为 Mondo 补齐系统内录：在预备录音的音频轨上选择“系统内录”，点击录音后直接捕获系统输出（例如外部浏览器/播放器正在播放的参考乐曲），停止生成“内录”音频 clip；
- 优先使用 Windows Electron 31 `getDisplayMedia` + `setDisplayMediaRequestHandler` 的 `audio:'loopback'` 系统回环；若不可用，回退到 `enumerateDevices` 中标签为 Stereo Mix / 立体声混音 / What U Hear / Loopback 的音频输入设备；仍失败给出明确中文错误；
- 保留既有麦克风录音流程（预备拍、节拍器、播放工程、裁剪开头偏移、clip 名“录音”）；系统内录为避免把工程播放与节拍器一起录进去，不自动启动预备拍/节拍器/工程播放，开始即捕获系统输出，clip 起始为开始录音时的播放头；
- 同时修复生产构建下 `Recorder` 通过 `new URL('./recorder.worklet.ts', import.meta.url)` 得到的 `data:video/mp2t;base64,...` 被 CSP `connect-src` 拦截、无法加载 AudioWorklet 的问题（此前录音路径在构建版 Electron 未真正工作）；
- 不改工程 schema（仍 v9）、不新增 npm/原生依赖、不新增 Mixer 视图；不保存屏幕画面，只录系统音频；版权/参考曲素材仅作分析用途，不把原录音直接当成品。

## 2. 实现内容

### 2.1 主进程系统回环（`electron/main/displayMedia.ts`、`electron/main/index.ts`）

- 新增纯函数 `selectLoopbackStreams(sources, platform = process.platform)`：仅 `win32` 且 sources 非空返回 `{ video: sources[0], audio: 'loopback' }`；非 Windows/空来源返回 `{}`；
- `index.ts` 导入 `desktopCapturer` 与 `selectLoopbackStreams`；新增 `installSystemAudioLoopbackPolicy()`：仅 `process.platform === 'win32'` 时注册 `session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => { try { const sources = await desktopCapturer.getSources({types:['screen'], thumbnailSize:{width:1,height:1}}); callback(selectLoopbackStreams(sources, process.platform)) } catch { callback({}) } })`；在 `app.whenReady` 中于 `installMidiPermissionPolicy()` 之后调用。

### 2.2 输入源辅助（`src/audio/audioInput.ts`）

- `RecordInputSource = 'microphone' | 'system'`；
- `RECORD_INPUT_SOURCES = [{value:'microphone',label:'麦克风'},{value:'system',label:'系统内录'}]`；
- `SYSTEM_AUDIO_DEVICE_PATTERN = /stereo\s*mix|立体声混音|what\s*u\s*hear|loopback|内录/i`；`isSystemAudioDeviceLabel(label)`；
- `findSystemAudioInputDevice(devices)`：仅 `kind==='audioinput'`、`deviceId` 非空且标签匹配的 first match；
- `recordInputSourceLabel(source)`。

### 2.3 录音器（`src/audio/Recorder.ts`、`src/audio/recorderWorkletSource.ts`、`src/index.html`）

- `RecorderOptions` 新增 `source?: RecordInputSource`、`deviceId?: string`；
- `openSystemAudioStream()`：
  1. Windows UA + `navigator.mediaDevices.getDisplayMedia` 可用时调用 `getDisplayMedia({video:true,audio:true})`；若返回音频轨，best-effort `audioTrack.applyConstraints({echoCancellation:false,noiseSuppression:false,autoGainControl:false})`（不支持则忽略）并返回完整 stream（视频轨保留到 dispose，避免提前停止影响回环）；
  2. 否则或失败：`enumerateDevices()` → `findSystemAudioInputDevice` → `getUserMedia({audio:{deviceId:{exact},channelCount:2,echoCancellation:false,noiseSuppression:false,autoGainControl:false}})`；
  3. 均失败抛中文错误“无法打开系统内录：未找到可用回环音源或 Stereo Mix 设备。请确认 Windows 音频输出可用并启用‘立体声混音 / Stereo Mix’…”（附最近错误）；
- `prepare`：`source='system'` 默认 `channelCount=2`；麦克风保持既有 `getUserMedia` 约束并支持可选 `deviceId:{exact}`；
- Worklet 修复：新增 `src/audio/recorderWorkletSource.ts` 导出 `RECORDER_WORKLET_SOURCE` 字符串；`prepare` 用 `new Blob([source],{type:'text/javascript'})` + `URL.createObjectURL` 后 `ctx.audioWorklet.addModule(moduleUrl)` 并 revoke；移除对被 Vite 内联成错误 MIME data URL 的 worklet fetch；`src/index.html` CSP `script-src` 改为 `'self' blob:`；
- `stop()` 组装 AudioBuffer 时仅复制存在且非空的通道数据（`if (data && data.length > 0) buffer.copyToChannel(...)`），避免单声道回环流配 2 声道缓冲时出错；`dispose()` 停止 stream 全部轨道（含屏幕视频轨）。

### 2.4 TransportBar 录音 UI 与流程（`src/components/TransportBar.tsx`）

- 状态 `recordSource`（初始读 `localStorage['mondo.recordSource']`，仅 `'system'` 生效，异常回退麦克风）、`recordingSourceRef`；
- 录音按钮旁新增 `select[data-record-source]`（`transport-select record-source-select`）：选项麦克风/系统内录，录音中禁用，切换清 error 并写 localStorage；
- 录音按钮新增 `data-record-source-active={isRecording ? recordingSourceRef.current : recordSource}`；title 按状态/输入源区分（系统内录提示“Stereo Mix / Windows 回环；不播放工程/节拍器”）；
- `handleRec` 启动：
  - 校验 audio 轨 armed；`let pendingRecorder = null`，异常时 `void pendingRecorder.dispose()` 防止流泄漏；
  - `recordingSourceRef.current = recordSource`，`const useSystem = recordSource === 'system'`；
  - 先调用 `r.prepare({context:ctx,onTick:setRecElapsed,source:recordSource,channelCount:useSystem?2:1})`（保留点击手势先触发 getDisplayMedia/getUserMedia），再在 `ctx.state==='suspended'` 时 `await ctx.resume()`；
  - setRecorder/setRecording/`recStartRef=currentTime`/`recTrimRef=0`；
  - `useSystem` 时直接 `r.startCapture()` 并 return：不启动预备拍、节拍器、`engine.play`；
  - 麦克风路径保持原预备拍/节拍器/`engine.play`/`recTrimRef` 裁剪逻辑；
- 停止：按 `recordingSourceRef.current==='system'` 将 clip 名设为“内录”（否则“录音”）；创建音频 clip 并单次 `commit('recording')`；其余清理保持。

## 3. 测试与验证

### 3.1 自动测试

- 新增 `src/audio/__tests__/audioInput.test.ts` 3 项：Stereo Mix/立体声混音/What U Hear/Loopback 标签识别与麦克风/空值拒绝；仅选 audioinput 且 deviceId 非空、忽略 audiooutput Stereo Mix；`RECORD_INPUT_SOURCES`/`recordInputSourceLabel`；
- 新增 `electron/main/__tests__/displayMedia.test.ts` 2 项：Windows 选择首屏+`audio:'loopback'`、非 Windows 返回 `{}`；空来源返回 `{}`；
- 全量：`pnpm test` **66 个文件 / 311 项通过**；`pnpm typecheck` 通过；`pnpm build` 通过（仅既有 Bounce 动态导入警告）；
- 未改 `package.json`/`node_modules`/schema（仍 v9）。

### 3.2 Electron 实测（真实系统回环）

- 临时脚本 `tmp/walkthrough/test-system-audio-loopback.mjs`（不提交）：
  - 全新未保存工程导入 `tmp/score/a5-follow.wav` 形成音频轨 `a5-follow` → 检查录音输入源下拉存在，选项 `[microphone 麦克风, system 系统内录]`，录音按钮存在；
  - 音频轨轨道头按 `R` 预备（armed active=true）→ 输入源选择 `system`（value=system）；
  - 用 Playwright 真实点击 `.transport-btn.rec` → 录音中：`recOn=true`、`data-record-source-active=system`、输入源下拉禁用、播放按钮标题仍“播放（空格）”（未自动播放工程/节拍器）、无错误；页面内创建并播放 440Hz/0.25 增益 AudioContext 振荡器模拟外部播放器系统输出约 1.5s；录音标题显示“停止录音 1.8s”；
  - 停止振荡器后点击停止录音 → `recOn=false`、下拉恢复可用、无错误；时间线音频 clip 出现 `a5-follow.wav` 与 `内录`；
  - 另存到独立临时目录 `tmp/walkthrough/system-loopback-save/project.json`：`version=9`、音频轨 `a5-follow` 含 clips `['a5-follow.wav','内录']`；“内录” clip `mediaId=rec_mxv74j4i`、`startTime=0`、`duration≈1.8107s`；
  - 解析保存的 `media/rec_mxv74j4i.wav`：**2 声道 / 48000Hz / 16-bit / 1.8107s / peak=1 / RMS≈0.2347**（非静音，证明真实系统回环捕获成功）；截图 `watch-203-system-loopback-recorded.png`；
  - 无 console error/warning、无对话框；结果 `tmp/walkthrough/system-audio-loopback-result.json`（`ok: true`）。

## 4. 边界与后续

- 首切片系统内录仅自动使用 Windows 系统回环（主屏 loopback）或按标签匹配 Stereo Mix 设备；未做输入设备下拉列表 UI（Recorder 已预留 `deviceId` 参数，可后续接设备选择）；
- 系统内录不自动播放工程/节拍器，避免把工程自身录进去；若需“边播工程边录系统音”应另加显式混合开关；
- `getDisplayMedia` 返回的屏幕视频轨保留至 dispose 用于 Windows 回环授权，存在屏幕捕获开销但不保存视频；不修改工程 schema/依赖/混音视图；
- 该能力解决的是参考音频“录进来”的问题；用它通过外部浏览器内录《精卫 DJ》等参考曲后，仍需进行结构/和声/节奏分析，并诚实面对现有音源（戏腔人声、传统器乐采样）限制。
- 文档回写：新增本执行记录与 `docs/specs/261220-system-audio-loopback/*`；更新路线现状/README/specs 索引。
