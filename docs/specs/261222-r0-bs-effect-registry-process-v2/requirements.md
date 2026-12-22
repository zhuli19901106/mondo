# R0-BS / R5.1b EffectRegistry 深化与 Process 第二切片需求

> 承接 R0-BR（`EffectRegistry` 17 实时效果 + 3 离线 Process 元数据与片段处理首切片）与 `20261220-产品设计总纲与下一轮大规划` R5.1/R5.2/R5.3。
> 目标：让 `EffectRegistry` 成为实时效果参数 UI 与离线 Process 的共同单一事实源；扩展 Process 为多步处理链 + 模板 + 第一批新算法；继续保持真实 Electron 产物证据、预览不写工程、应用可单步撤销。

## 1. 背景与现状

- 已有 `src/audio/effects/registry.ts`：注册 17 实时效果 + 3 Process（`process:gain`、`process:peakNormalize`、`process:timeStretch`），提供参数范围/默认/格式化/预设元数据与 `applyProcess` 纯函数内核。
- 已有 `AudioProcessDialog`：单步骤 Process 对话框（算法下拉、参数输入、试听预览/停止/应用/取消、`applyClipProcess` 单事务撤销）；批量处理已复用 `process:timeStretch` / `process:peakNormalize`。
- 缺口：
  1. `EffectRack.tsx` 的滑块标签/min/max/step/显示格式仍与 registry 硬编码重复，可能漂移。
  2. Process 对话框仅支持单步骤，无法组合多步链，也不能保存/复用模板。
  3. 第一批常用 Process 算法不足：缺少 DC 偏移去除、淡入/淡出、反转、单/双声道转换、RMS（或目标电平）标准化等。
  4. Process 仅支持音频片段作用域；批量处理面板仍固定为“变速变调 + 峰值标准化”。

## 2. 本切片目标

1. **EffectRack 参数元数据单源**：实时效果面板的滑杆标签/范围/步进/显示值从 `effectRegistry` 元数据读取，不再在组件中重复数值；既有效果的 Bounds/默认/预设保持不变。
2. **Process 多步链**：一个处理请求可由 N 个 Process 步骤组成，按顺序执行；支持添加、删除、上下移动步骤；每步仍独立选择算法并按其元数据动态渲染参数；单步链兼容既有行为与 E2E-24。
3. **Process 模板**：内置常用模板（不落盘）+ 用户模板保存/删除/加载（应用级 localStorage `mondo.processTemplates.v1`，不写工程 schema），名称与上限校验、损坏存储容错。
4. **第一批新增 Process 算法**（纯函数 + 元数据 + 单测）：
   - `process:dcOffset`：去除每声道直流偏移（减去均值）。
   - `process:fade`：淡入/淡出（参数为占总时长比例 `fadeIn`/`fadeOut`，0..0.5，默认 0.1；线性形状，两段不重叠约束）。
   - `process:reverse`：反转每声道时间顺序。
   - `process:channelConvert`：立体声→单声道（平均合并）或单声道→双声道（复制）；模式选项元数据。
   - `process:rmsNormalize`：按全声道 RMS 缩放到目标 dBFS（静音保持静音）。
5. **批处理模板/链扩展**：批量处理面板可加载内置/用户 Process 模板块（例如“增益 + 峰值标准化”“DC + 淡变 + 峰值标准化”）并复用 `applyProcessChain`；保持既有简单选项（半音/倍率/标准化）向后兼容或平滑替换为模板选择。
6. **验证与文档**：新增单测、真实 Electron golden E2E（至少覆盖多步链/新算法/模板）、`pnpm verify` 全绿、覆盖率/能力审计/文档同步。

## 3. 非目标 / 边界

- 不引入第三方插件/VST/AU/ASIO；不引入付费采样。
- 不实现完整 Phase Vocoder / 商业级降噪；不新增 LUFS 严格 BS.1770 认证，仅基础 RMS 标准化。
- Process 链不在本切片实现异步分块进度；仍为同步纯函数，长时处理的进度/取消留后续（批量队列已有取消）。
- Process 链不写入项目 schema（schema 仍 v10）；模板保存为应用级 localStorage，用户模板导入导出可留后续。
- EffectRegistry 不迁移实时效果 DSP 实现到独立模块（继续调用既有 `effects/index.ts` 工厂）；本切片只收口参数元数据消费。
- 真实硬件人工验收（BUG-001/002/008）仍不在自动化范围。

## 4. 验收标准

- 单测：
  - registry 元数据含 17 实时 + 8 Process（3 既有 + 5 新增），参数/默认/校验一致。
  - 新算法纯函数边界（空/静音/单声道/立体声/越界参数）与 `processChain.test.ts`（规范化、链执行顺序、恒等、错误）。
  - `processTemplateStore.test.ts`（内置+用户、保存/删除/名称清洗、上限、localStorage 损坏容错、重载）。
- E2E：
  - E2E-24 既有 Process 片段 golden 保持通过（单步链兼容）。
  - 新增 E2E-25：多步链（如 DC 偏移/增益/峰值标准化）真实应用 → Bounce 产物指标 → 撤销；以及模板加载/保存不写工程、预览不写工程、Esc 取消不写工程。
- `pnpm verify`、`pnpm test:coverage`、`pnpm audit:capabilities`、`pnpm build` 通过；文档与能力清单同步。
