# 实施计划：系统内录（Stereo Mix / Windows 回环）录音首切片（system-audio-loopback）

> 状态：**已完成（2026-12-20）**
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每切片需 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI/实时音频需 Electron 实测并回写执行记录。

## 阶段系统内录首切片（已完成 2026-12-20）

- [x] 主进程系统回环：`electron/main/displayMedia.ts` `selectLoopbackStreams`（仅 win32 返回 `{video:sources[0], audio:'loopback'}`）；`index.ts` 在 Windows 注册 `session.defaultSession.setDisplayMediaRequestHandler`（`desktopCapturer.getSources` 主屏），非 Windows 不注册；插在 `app.whenReady` 中。
- [x] 输入源辅助：`src/audio/audioInput.ts` `RecordInputSource`、`RECORD_INPUT_SOURCES`、`isSystemAudioDeviceLabel`、`findSystemAudioInputDevice`、`recordInputSourceLabel`（Stereo Mix/立体声混音/What U Hear/Loopback/内录）。
- [x] 录音器 `Recorder.ts`：`source:'microphone'|'system'`、`deviceId?`；系统模式 2 声道，优先 Windows `getDisplayMedia({video:true,audio:true})` 回环（最佳努力关闭回声消除/降噪/自动增益），失败回退 Stereo Mix audioinput 设备，均失败中文错误；修复 AudioWorklet 加载（内联 `recorderWorkletSource.ts` → Blob URL `addModule`），`index.html` CSP `script-src 'self' blob:`；`stop()` 跳过缺失/空通道数组；`dispose()` 停全部轨道含视频轨。
- [x] TransportBar UI/流程：新增 `data-record-source` 下拉（麦克风/系统内录，录音中禁用，localStorage 记忆）；录音按钮 `data-record-source-active` 与按源 title；系统内录需音频轨 R 预备，直接捕获（无预备拍/节拍器/不自动播放工程），停止生成“内录”clip 单次 commit；麦克风原流程保持；异常释放 pending recorder。
- [x] 自动测试：`audioInput.test.ts` 3 项、`displayMedia.test.ts` 2 项；全量 `pnpm test` **66 文件 / 311 项通过**、`pnpm typecheck`、`pnpm build` 通过（仅既有 Bounce 动态导入警告）。
- [x] Electron 实测：全新工程导入 WAV（音频轨）→ 输入源下拉含麦克风/系统内录 → 音频轨按 R 预备 → 选系统内录 → 点击录音（recOn=true/source=system/下拉禁用/播放按钮仍“播放（空格）”/无错误）→ 页面内 440Hz 振荡器模拟外部播放约 1.5s → 停止（无错误/下拉恢复）→ 出现“内录”clip + 导入 clip → 独立另存校验 version 9、音频轨“内录”clip 约 1.81s → WAV 2ch/48kHz/16-bit/峰值 1/RMS≈0.235 非静音 → 无 console error/warning、无对话框；结果 `tmp/walkthrough/system-audio-loopback-result.json`（`ok:true`），截图 `watch-203-system-loopback-recorded.png`。
- [x] 文档回写：[系统内录执行记录](../../discuss/20261220-系统内录-StereoMix回环录音执行记录.md) + 本 spec + 路线现状/README/specs 索引；不新增依赖/schema 字段（仍 v9）。

## 后续建议起点

1. 用系统内录 + 外部浏览器播放参考曲做一次真实“录音→分析→重编→对比”验收；明确版权素材仅作个人分析参考，不把原录音直接当成品；
2. 录音后续增强：系统内录与工程回放显式混合开关、录音设备选择 UI（Stereo Mix/麦克风列表）、录音实时电平/波形；
3. 真实 USB MIDI/MPE/Clock 硬件人工验收与 A5-1 真实人声样本后补。
