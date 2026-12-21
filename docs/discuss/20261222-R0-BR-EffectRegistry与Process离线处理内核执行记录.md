# R0-BR EffectRegistry 与 Process 离线处理内核执行记录（2026-12-22）

> 承接 R5.1（EffectRegistry/Process 内核）首切片：建立 `src/audio/effects/registry.ts` 统一效果/处理元数据（17 实时效果 + 3 离线 Process），新增片段离线处理 `applyClipProcess`、试听预览与 `AudioProcessDialog`，批量处理复用同一进程内核；新增真实 Electron golden E2E-24。

## 本阶段改动

1. **EffectRegistry（新增 `src/audio/effects/registry.ts`）**
   - `EffectDefinition`：`id / name / kind（realtime|process|both）/ category / description / scopes / params / defaults / docsAnchor / manualPath / keywords / presets / apply`。
   - `EffectParamDefinition`：`key / label / min / max / default / step / unit / format / curve / options`；`formatEffectParamValue` 按元数据格式化（dB / linearDb / Hz / ms / seconds / percent / ratio / semitone / multiplier / drive / pan / options）。
   - 注册全部 17 种既有实时效果（gain/pan/invertPhase/eq/compressor/delay/filter/reverb/distortion/chorus/flanger/phaser/limiter/tremolo/multiband/autopan/noisegate）与 3 个离线 Process：
     - `process:gain`（增益 dB -24..24，默认 0，不硬削波）；
     - `process:peakNormalize`（目标峰值 -24..0 dBFS，默认 -1）；
     - `process:timeStretch`（半音 -12..12 + 时间倍率 0.5..2，复用 `processTimePitch`）。
   - `EffectRegistry` 类：`register/unregister/get/list/listByKind/realtimeEffects/processes/normalizeParams/applyProcess/isProcessNoOp/summary`；`validateEffectDefinition` 校验 id/name/参数范围/默认值/选项/apply 等；`effectRegistry.summary()` 为 20（17 + 3）。
   - 实时效果 `defaults` 直接取现有 `defaultParams(type)`、`presets` 取现有 `EFFECT_PRESETS`，单测校验与既有 normalizer/预设数量一致，避免双份事实漂移。

2. **共享离线内核**
   - `batchProcess.ts`：移除重复的峰值标准化实现，改由 `effectRegistry.applyProcess('process:peakNormalize' | 'process:timeStretch')` 驱动批量处理链；导出 `normalizePeakChannels` 保持兼容。
   - `projectStore.applyClipProcess(clipId, processId, params)`：校验音频片段/Process 定义/参数，切片当前片段（offset/duration）→ `applyProcess` → 创建新 AudioBuffer/engine buffer key → 单次 `updateProject('applyClipProcess:<id>')` 更新片段 `filePath/buffer/offset/duration`（单步 Ctrl+Z/Y）；恒等参数返回 `changed:false`；未知/失败返回可读 error。
   - `AudioEngine.previewAudioBuffer(buffer, onEnded?) / stopPreviewBuffer()`：走 master 输出试听预览，不启动 transport、不写工程；`rebuildContextForLatency` 与 `resetTracks` 会停止预览。

3. **手动入口与对话框**
   - 新增命令 `clip:processAudio`（`CMD.CLIP_PROCESS_AUDIO`，label `Process Clip...`/中文 `处理片段…`，音频片段选中时可用）+ 音频片段右键菜单项 + `App.tsx` 挂载。
   - 新增 `src/components/AudioProcessDialog.tsx`：监听 `mondo:openAudioProcess`；算法下拉来自 `effectRegistry.processes()`；参数输入按 `EffectParamDefinition` 动态渲染（min/max/step/options + `formatEffectParamValue` 显示）；显示源时长/预计输出时长；`试听预览`/`停止试听`（不写工程，预览统计时长/峰值 dBFS/RMS）、`应用`（noop 时禁用，成功通知并可 Ctrl+Z）、`取消`/Esc/背景关闭（busy 时禁止）；`useEscapeKey` + `useModalFocus`（第 20 个 `modal-backdrop`）；data 属性：`data-audio-process-dialog`、`data-process-id/noop/previewing`、`data-process-select`、`data-process-param/param-display`、`data-process-source-duration`、`data-process-estimate`、`data-process-description`、`data-process-preview-info`、`data-process-error`、`data-process-preview/stop/apply/cancel`。

4. **测试与 E2E**
   - 新增 `src/audio/__tests__/effectRegistry.test.ts` 6 项：17+3 注册/合法定义/默认值/预设数量；normalizer 与元数据钳制一致性；参数格式化；增益/峰值标准化纯函数（不修改输入/静音/恒等）；变速变调长度与拒绝非 process/未知 id；自定义注册、重复/无效定义拒绝与反注册。
   - 新增真实 Electron golden E2E-24（`tests/e2e/golden.e2e.mjs`）：导入 440Hz/1.0s/幅度 0.25 WAV → 基线 Bounce → 命令面板 `processAudio` 打开片段处理对话框（默认 `process:gain`、noop 禁用应用、3 个算法选项）→ 设 -6 dB（`-6.0 dB`）→ 试听预览 `时长 1.00s` / `峰值 -18.0 dBFS` → 停止 → 应用 → Bounce 峰值比≈`10^(-6/20)`/3.0s/440Hz → Ctrl+Z 撤销恢复基线峰值 → 切 `process:peakNormalize` 应用 → Bounce 峰值比≈`10^(-1/20)/0.25`/440Hz/3.0s → 切 `process:timeStretch` 倍率 2（预计 `2.00s`）/变调 +12（`+12.0 半音`）→ Esc 取消不写工程。
   - 命令审计：`clip:processAudio` 计入 clip 21 条，总命令 172，运行期统一能力 201（172 命令 + 29 AI 工具）。

## 验证结果（2026-12-22）

- `pnpm verify`：通过（`EXIT=0`）
  - `pnpm typecheck`：通过
  - `pnpm test`：**107 个测试文件 / 472 项通过**（新增 `effectRegistry.test.ts` 6 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.83%**（23965/51168）、Branches **77.33%**（5808/7510）、Functions **61.85%**（1205/1948）、Lines **46.83%**（23965/51168）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **24 项全部通过**（9 smoke + 14 golden WAV + 1 性能基线；新增 E2E-24 Process golden）
- `pnpm audit:capabilities`：**172 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 201（172+29）**

## 仍未完成 / 边界

- EffectRegistry 目前为 17 实时效果提供元数据但 EffectRack 仍使用自身 JSX 控件（已通过 `defaultParams`/normalizer 一致性测试防漂移）；后续逐步让 EffectRack 直接消费 registry 元数据。
- Process 首切片仅实现片段（clip）作用域手动入口与三算法；批量处理（file）继续复用同一内核；track/bus/master/session 作用域、多步处理链/模板、参数曲线、异步进度/取消与更多 DSP 算法待 R5 后续。
- 片段处理为同步计算（无分块进度/运行中取消）；试听预览仅当前片段，不经过轨道效果/自动化；Process 未生成 `TransactionService` Provenance 记录（沿用现有 `updateProject` 撤销栈；后续统一事务/操作记录）。
- 新命令已进入 `clip` 右键菜单与命令面板；帮助文档锚点为 `process:*` 前缀，独立帮助站点渲染仍待 R8；真实听感人工验收待用户实际处理。
- 改动位于 `feat/dev-261218` 分支，未提交。
