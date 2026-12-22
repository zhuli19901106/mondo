# R0-BS EffectRegistry 参数单源与 Process 多步链/模板执行记录（2026-12-22）

> 承接 R0-BR（EffectRegistry + Process 片段处理首切片）与 R5.1/R5.2/R5.3 规划。本轮完成：EffectRegistry 参数元数据驱动 EffectRack 实时效果面板；新增 5 个离线 Process（共 8 个）；Process 多步处理链与内置/用户模板（应用级 localStorage）；批量处理接入模板；真实 Electron E2E-25。

## 本阶段改动

### 1. EffectRegistry 扩展（`src/audio/effects/registry.ts`）
- 新增 5 个 Process 定义与纯函数（输入不修改、返回新 `Float32Array[]`）：
  - `process:dcOffset`：每声道减去均值。
  - `process:fade`：线性淡入/淡出（`fadeIn`/`fadeOut` 0..0.5 占片段比例，默认 0.1；`isProcessNoOp` 两者为 0 时 true）。
  - `process:reverse`：每声道时间倒序。
  - `process:channelConvert`：`mode` options 0=平均合并为单声道 / 1=单声道复制为双声道。
  - `process:rmsNormalize`：全声道 RMS 缩放到目标 dBFS（-40..0，默认 -18；静音保持静音）。
- `formatEffectParamValue` 对齐既有 EffectRack 显示：`ms` 四舍五入整数、`hz` 速率两位小数/频率取整、`seconds` 一位小数、`pan` 使用 `C/L/R`、`number` 一位小数；新增 Process 参数选项/百分比/dB 展示。
- 注册总数：17 实时 + 8 离线 Process = 25 项；`effectRegistry.test.ts` 6→8 项（覆盖新算法/边界/noop/格式化/未知参数）。

### 2. Process 多步链与模板
- 新增 `src/audio/processChain.ts`：
  - `ProcessStep`/`ProcessChainTemplate` 类型；`normalizeProcessStep(s)` 校验 processId 存在且为 process/both+apply，参数走 `effectRegistry.normalizeParams`。
  - `isProcessStepNoOp`/`isProcessChainNoOp`（无效步骤安全 false）；`applyProcessChain` 顺序执行（空链返回克隆）。
  - `estimateProcessChainDuration`：仅 `process:timeStretch` 按 stretch 连乘改变时长。
  - `BUILTIN_PROCESS_TEMPLATES`：`builtin:cleanup`（DC → 峰值标准化）、`builtin:fadeNormalize`（淡变 → 峰值标准化）、`builtin:boostSafe`（-6 dB → 峰值标准化）、`builtin:monoNormalize`（合并单声道 → 峰值标准化）。
  - `processChain.test.ts` 4 项（规范化/校验/noop、顺序执行与不修改输入、时长估算、内置模板合法可执行）。
- 新增 `src/state/processTemplateStore.ts`：
  - localStorage `mondo.processTemplates.v1`（version 1；用户模板仅存 id/name/steps；内置模板不落盘）。
  - 名称 trim/截断 32 字符、步骤 1..16、用户模板上限 32、同名更新、仅允许删除 `u_` 用户模板；`parseStoredProcessTemplates` 对损坏 JSON/错误版本/非法参数/重复 id 容错回退；写入失败 `console.warn`。
  - `listProcessTemplates` 返回内置 + 用户深拷贝。
  - `processTemplateStore.test.ts` 4 项（保存/规范化/同名更新/持久化、内置+用户列表隔离、上限/删除、损坏存储与非法条目解析）。
- `projectStore.applyClipProcessChain(clipId, steps)`：校验片段/非空/规范化/noop；切片当前片段（offset/duration）→ `applyProcessChain` → 按处理后声道数创建 AudioBuffer → engine buffer key `process_chain_<clipId>_<ts>` → 单次 `updateProject('applyClipProcessChain')` 更新片段媒体/offset/duration（Ctrl+Z 单步撤销）；`applyClipProcess` 保留并委托单步链（错误文案/结果兼容）。

### 3. 手动入口 UI
- `AudioProcessDialog.tsx` 升级为多步链/模板：
  - 每步骤独立算法下拉 + 元数据驱动参数控件 + 上移/下移/移除；`添加步骤` 默认 `process:peakNormalize`；首步骤保留 `data-process-select`/`data-process-param` 兼容 E2E-24。
  - 模板下拉 `data-process-template-select`（自定义/预设/用户）；`data-process-template-name` + `data-process-template-save` 保存用户模板；选中用户模板显示 `data-process-template-delete`（`requestConfirm` ConfirmDialog 确认）。
  - 预计时长按链计算 `data-process-estimate`；链摘要 `data-process-chain-summary`；根属性 `data-process-chain-length`、`data-process-id`（首步骤）、`data-process-noop`（整链）；预览/应用执行整链；预览信息含时长/峰值 dBFS/RMS；Esc/取消/应用均清理预览；错误 `role=alert` `[data-process-error]`。
- `EffectRack.tsx`：
  - 新增 `effectParamMeta(type, key)` 与 `ParamSlider`（从 `effectRegistry` 读取 label/min/max/step 与 `formatEffectParamValue` 显示）；EQ 10 段 fader 的 min/max/step、EQ output、压缩、延迟、滤波（模式选项读 metadata options）、混响、失真、合唱、镶边、移相、限制器、颤音、多段动态、自动声像、噪声门、增益/声像全部改走元数据；移除本地 `db/ratio/ms/panLabel/gainDb/pct/formatFreq` 重复实现。
- `BatchProcessDialog.tsx`：
  - 新增 `data-batch-template-select`（自定义 + 内置/用户模板）；选中模板时禁用自定义半音/倍率/标准化控件并显示 `data-batch-template-summary`；队列每文件在模板模式下走 `applyProcessChain`，输出声道数按处理后结果创建；自定义模式保持原 `applyBatchProcessing` 与 E2E-23 兼容。
- `App.tsx` 已挂载对话框无需改命令；样式新增 `.audio-process-modal`/`.process-template-row`/`.process-step-*` 布局。

### 4. E2E 与测试
- 新增 E2E-25（`tests/e2e/golden.e2e.mjs`）：
  - 导入 440Hz/1.0s/幅度 0.25 WAV → 基线 Bounce → 打开 `processAudio` 处理对话框 → 选内置模板 `builtin:boostSafe`（步骤 2、链摘要含增益/峰值标准化、step0 gainDb=-6/step1 targetPeakDb=-1）→ 预览整链 `时长 1.00s`/`峰值 -1.0 dBFS` → 应用后 Bounce 峰值比 ≈ 3.564（先 -6dB 后标准化；顺序相反约 1.786）、3.0s/440Hz → Ctrl+Z 恢复基线。
  - 重开对话框自定义两步链（gain -12 + peakNormalize）保存模板 `我的两步链` → localStorage `mondo.processTemplates.v1` version 1/1 条/参数正确 → 取消重开仍列出并加载该用户模板 → 删除模板走 ConfirmDialog，确认后 localStorage 0 条/下拉回 custom/草稿保留。
  - 选内置模板后 Esc 取消，Bounce 仍基线峰值（不写工程）。
  - 批量处理面板选 `builtin:boostSafe`（半音输入禁用/摘要含增益）处理源文件，输出 `process-chain-source_tpl.wav` 1.0s/440Hz/峰值 0.85–0.94（-1dBFS）。
- 既有 E2E-24 更新算法选项断言为 8 个 Process 并保持通过；E2E-16 效果器架所有参数显示与 Bounce 指标在完整验证中通过。

## 验证结果（2026-12-22）

- `pnpm verify`：通过（`EXIT=0`）
  - `pnpm typecheck`：通过
  - `pnpm test`：**109 个测试文件 / 482 项通过**（新增 `processChain.test.ts` 4 项、`processTemplateStore.test.ts` 4 项；`effectRegistry.test.ts` 6→8 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **47.18%**（24390/51695）、Branches **77.37%**（5936/7672）、Functions **62.25%**（1227/1971）、Lines **47.18%**（24390/51695）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **25 项全部通过**（9 smoke + 15 golden WAV + 1 性能基线）
- `pnpm audit:capabilities`：**172 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 201（172+29）**（复用 `clip:processAudio`，无新增命令）

## 仍未完成 / 边界

- Process 仍同步执行，长片段/批量队列的异步分块进度与运行中取消尚未接入 Process 对话框（批量队列仍保留已有取消剩余/重试失败）。
- Process 手动对话框作用域仍为片段（clip）；track/bus/master/session 作用域未开放。
- 处理链/模板目前仅在内存草稿 + localStorage 应用级模板库；不写工程 schema（schema 仍 v10），模板导入/导出与宏/收藏录制留后续。
- EffectRegistry 实时面板参数元数据已单源，但 DSP 工厂仍在既有 `effects/index.ts`（本阶段不拆分算法模块）。
- 新增算法为基础 DSP（非商业级修复/响度认证）；异步进度/取消、更多作用域、更多算法与 Phase Vocoder 留 R5 后续。
- 真实硬件人工验收（BUG-001/002/008）与 BUG-020 性能专项不在本切片处理。
