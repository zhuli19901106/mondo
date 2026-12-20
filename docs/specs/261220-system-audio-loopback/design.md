# 设计文档：系统内录（Stereo Mix / Windows 回环）录音首切片（system-audio-loopback）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 需求：[requirements.md](requirements.md)
> 执行记录：[系统内录执行记录](../../discuss/20261220-系统内录-StereoMix回环录音执行记录.md)

## 1. 数据流与架构

```text
TransportBar 录音输入源下拉 (data-record-source)
  ├─ microphone → Recorder.prepare(source:'microphone') → getUserMedia(麦克风)
  │     └─ 预备拍 + 节拍器 + engine.play 工程 → stop → trimRecordedBuffer → clip “录音”
  └─ system → Recorder.prepare(source:'system', channelCount:2)
        ├─ Windows Electron: navigator.mediaDevices.getDisplayMedia({video:true,audio:true})
        │     → main session.setDisplayMediaRequestHandler
        │         desktopCapturer.getSources(types:['screen']) → selectLoopbackStreams
        │         callback({video: sources[0], audio:'loopback'})
        ├─ 回退: enumerateDevices 匹配 Stereo Mix/立体声混音/What U Hear/Loopback audioinput
        │     → getUserMedia({audio:{deviceId:{exact}, channelCount:2, echoCancellation:false, ...}})
        └─ 立即 startCapture()（无预备拍/无节拍器/不自动播放工程）→ stop → clip “内录”

AudioWorklet（修复）：recorderWorkletSource.ts 内联字符串 → Blob URL addModule（CSP script-src 允许 blob:）
```

## 2. 主进程（`electron/main/displayMedia.ts`、`electron/main/index.ts`）

```ts
export interface LoopbackStreamSelection {
  video?: DesktopCapturerSource
  audio?: 'loopback'
}
export function selectLoopbackStreams(sources, platform = process.platform): LoopbackStreamSelection
```

- 非 `win32` / 来源 null/空 → `{}`；`win32` 且有来源 → `{ video: sources[0], audio: 'loopback' }`；
- `installSystemAudioLoopbackPolicy()`：仅 Windows 注册 `session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => { try { const sources = await desktopCapturer.getSources({types:['screen'], thumbnailSize:{width:1,height:1}}); callback(selectLoopbackStreams(sources, process.platform)) } catch { callback({}) } })`；在 `app.whenReady` 中于 `installMidiPermissionPolicy()` 之后调用；非 Windows 不注册（渲染层也不调用 getDisplayMedia）。

## 3. 输入源辅助与录音器（`src/audio/audioInput.ts`、`Recorder.ts`、`recorderWorkletSource.ts`、`index.html`）

- `audioInput.ts`：
  - `RecordInputSource='microphone'|'system'`；`RECORD_INPUT_SOURCES`（麦克风 / 系统内录）；`recordInputSourceLabel`；
  - `isSystemAudioDeviceLabel(label)` 正则 `/stereo\s*mix|立体声混音|what\s*u\s*hear|loopback|内录/i`；
  - `findSystemAudioInputDevice(devices)` 只接受 `kind==='audioinput'`、`deviceId` 非空且标签匹配的设备，返回第一个；
- `RecorderOptions` 新增 `source?`、`deviceId?`；
- `Recorder.prepare`：
  - `source='system'`：`channelCount = opts.channelCount ?? 2`，调用 `openSystemAudioStream()`：
    1. Windows UA 且 `getDisplayMedia` 可用 → `getDisplayMedia({video:true,audio:true})`；存在音频轨则 `applyConstraints({echoCancellation:false,noiseSuppression:false,autoGainControl:false})`（失败忽略）并返回整个流（视频轨保留到 `dispose()`；停止视频轨可能影响捕获故不提前停）；
    2. 否则/失败 `enumerateDevices()` → `findSystemAudioInputDevice` → `getUserMedia({audio:{deviceId:{exact}, channelCount:2, echoCancellation:false, noiseSuppression:false, autoGainControl:false}})`；
    3. 均失败抛中文错误（附最近错误详情）；
  - `source='microphone'`（默认）：既有 `getUserMedia` 约束 + 可选 `deviceId:{exact}`；
- Worklet 修复：新增 `recorderWorkletSource.ts` 导出 `RECORDER_WORKLET_SOURCE` 字符串；`prepare` 用 `new Blob([source],{type:'text/javascript'})` + `URL.createObjectURL` + `audioWorklet.addModule` 后 revoke，不再 `fetch(new URL('./recorder.worklet.ts',import.meta.url))`（生产构建该 URL 为 `data:video/mp2t;base64,...` 被 CSP connect-src 拒绝且 MIME 错误）；`src/index.html` CSP `script-src 'self' blob:` 允许 worklet blob；
- `Recorder.stop()`：拼接 chunk 时仅当通道 data 存在且非空才 `copyToChannel`，避免单声道流配 2 声道缓冲时访问空数组；`dispose()` 停止 stream 全部轨道（含屏幕视频轨）。

## 4. TransportBar 录音接入（`src/components/TransportBar.tsx`）

- 状态：`recordSource`（初始读 `localStorage['mondo.recordSource']`，仅 `'system'` 生效，异常回退麦克风）、`recordingSourceRef`；
- UI：
  - 录音按钮后新增 `<select data-record-source>`（`transport-select record-source-select`），选项来自 `RECORD_INPUT_SOURCES`，录音中禁用；切换清 error 并存 localStorage；record 按钮带 `data-record-source-active`，title 区分“麦克风录音”/“开始系统内录（Stereo Mix / Windows 回环；不播放工程/节拍器）”/停止录音；
  - 下拉 title 提示系统内录使用方法（先音频轨按 R 预备，开始内录后在外部播放器/浏览器播放音乐，停止生成“内录”片段）；
- `handleRec` 启动：
  - 校验已有 audio 轨 armed；`pendingRecorder` 保存新 Recorder，异常时 `dispose()` 防泄漏；
  - `recordingSourceRef.current = recordSource`；`r.prepare({context:ctx,onTick,source:recordSource,channelCount:useSystem?2:1})`（在点击手势内先触发 getDisplayMedia/getUserMedia）→ 必要时 `await ctx.resume()` → setRecorder/setRecording/`recStartRef=currentTime`/`recTrimRef=0`；
  - `useSystem=true`：直接 `r.startCapture()` 后返回（不启动预备拍/节拍器/engine.play）；
  - 麦克风：保持原预备拍/节拍器/engine.play/裁剪偏移逻辑；
- 停止：读取 `recordingSourceRef.current` 决定 clip 名（系统“内录”/麦克风“录音”），创建 audio clip 并单次 `commit('recording')`；engine.stop/setPlaying(false)/setPaused(false) 等清理保持；系统内录不自动播放工程，故停止时无工程播放副作用。

## 5. 测试与模块清单

- 新：`src/audio/__tests__/audioInput.test.ts` 3 项、`electron/main/__tests__/displayMedia.test.ts` 2 项；
- Electron：`tmp/walkthrough/test-system-audio-loopback.mjs` + `system-audio-loopback-result.json`（`ok:true`）+ 截图 `watch-203-system-loopback-recorded.png`；验证真实 440Hz 系统输出回环被录为 2ch/48k/16-bit WAV（peak=1/RMS≈0.235）；
- 新：`docs/specs/261220-system-audio-loopback/*`、`docs/discuss/20261220-系统内录-StereoMix回环录音执行记录.md`
- 改：`electron/main/index.ts`、`src/audio/Recorder.ts`、`src/components/TransportBar.tsx`、`src/index.html`
- 全量测试预期（见执行记录）；未改 `package.json`/schema（仍 v9）。

## 6. 已知限制与风险

- 系统内录仅 Windows Electron 回环可靠；macOS/Linux 尝试 Stereo Mix/Loopback 标记的输入设备，若无则提示启用系统设备；真实 Stereo Mix 设备选择器 UI 未做（Recorder 接口已支持 deviceId）；
- 系统内录不自动播放工程/节拍器（避免内录到工程自身），因此录制位置为开始时的当前播放头、内容为外部播放器系统输出；若要“边播工程边内录”需后续显式混合开关；
- 通过 `getDisplayMedia` 保留屏幕视频轨至 dispose（用于 Windows 回环授权），录音期间有屏幕捕获开销；未截屏保存画面；
- 不新增原生 Node 音频依赖；不修改 schema/混音视图；<br>内录能力补齐只解决参考音频来源，不等于自动完成听感鉴赏/高保真复刻。
