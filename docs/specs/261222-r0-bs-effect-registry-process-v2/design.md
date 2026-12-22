# R0-BS / R5.1b 设计

## 1. 分层与模块归属

```
src/audio/effects/registry.ts      # 实时效果 + Process 定义、参数元数据、applyProcess、Process 链校验/执行
src/audio/effects/index.ts         # 既有实时效果工厂/normalizer（不变）
src/audio/processChain.ts          # 多步链纯函数：steps/template 类型、normalize/apply/estimate/内置模板
src/state/processTemplateStore.ts  # 应用级用户模板 localStorage store（不写工程）
src/components/AudioProcessDialog.tsx  # 多步链/模板 UI
src/components/EffectRack.tsx      # 参数元数据读取 helpers
src/components/BatchProcessDialog.tsx  # 复用 Process 模板块
src/state/projectStore.ts          # applyClipProcess 支持单 process 或 chain（兼容）
```

## 2. EffectRegistry 设计

### 2.1 新增 Process 定义

| id | 参数 | 默认 | 说明 |
|---|---|---|---|
| `process:dcOffset` | 无 | `{}` | 每声道减去均值（空声道/单样本安全） |
| `process:fade` | `fadeIn` 0..0.5 percent、`fadeOut` 0..0.5 percent | 0.1 / 0.1 | 线性淡入/淡出；帧数 `round(frames * fraction)`；`fadeIn+fadeOut <= 1`（各 ≤0.5 自动满足）；淡入段 `i/(in-1)`，淡出段反向，重叠时按两端最小值（各 ≤0.5 无重叠） |
| `process:reverse` | 无 | `{}` | 每声道倒序拷贝 |
| `process:channelConvert` | `mode` 0..1 options `0=合并为单声道`, `1=复制为立体声` | 0 | mode 0：>1 声道平均为 1 声道；mode 1：1 声道复制为 2 声道；不适用时 clone |
| `process:rmsNormalize` | `targetRmsDb` -40..0 dB，默认 -18 | -18 | 全声道均方根缩放到 `10^(dB/20)`；静音/极低 RMS 原样 clone |

新算法全部纯函数、输入不修改、返回新 `Float32Array[]`；`validateEffectDefinition` 校验 `params`/`defaults`。

### 2.2 EffectRegistry 参数格式化

`formatEffectParamValue` 现有格式覆盖 db/percent/options 等；新增 `process:channelConvert` 使用 options，`process:fade` 的 percent 显示 `10%`，`process:rmsNormalize` db 显示 `-18.0 dB`。

### 2.3 兼容性

- `applyClipProcess(clipId, processId, params)` 保留；新增可选链入口 `applyClipProcessChain(clipId, steps)` 或让 `applyClipProcess` 接受 string | steps；选择新增 `applyClipProcessChain` 保持旧签名稳定。
- `isProcessNoOp`：dcOffset/fade(0,0)/reverse/channelConvert/rmsNormalize 默认是否 noop：
  - `process:dcOffset`：无（无法预先判断，允许应用）
  - `process:fade`：`fadeIn===0 && fadeOut===0`
  - `process:reverse`：无
  - `process:channelConvert`：无
  - `process:rmsNormalize`：无
  - 既有 gain 0 / timeStretch 恒等仍 noop。

## 3. Process 链与模板

### 3.1 `src/audio/processChain.ts`

```ts
export interface ProcessStep {
  processId: string
  params: EffectParams
}
export interface ProcessChainStep extends ProcessStep {
  id: string          // 仅 UI 草稿用；模板中可不存
}
export interface ProcessChainTemplate {
  id: string
  name: string
  builtin: boolean
  steps: ProcessStep[]
}
```

纯函数：
- `normalizeProcessStep(step)`: `effectRegistry.normalizeParams(processId, params)`；未知/非 Process → 抛出可读 Error。
- `normalizeProcessSteps(steps)`: 逐项规范化；空数组允许（UI 阻止应用）。
- `isProcessStepNoOp` / `isProcessChainNoOp`：链所有步骤 noop。
- `applyProcessChain(channels, steps)`: 空洞返回 clone；顺序 `effectRegistry.applyProcess`。
- `estimateProcessChainDuration(sourceDuration, steps)`: 对各 `process:timeStretch` 累乘 `stretch`。
- `BUILTIN_PROCESS_TEMPLATES`：
  - `builtin:cleanup` 清理电平：`process:dcOffset` → `process:peakNormalize(-1)`
  - `builtin:fadeNormalize` 淡入淡出并标准化：`process:fade(0.1/0.1)` → `process:peakNormalize(-1)`
  - `builtin:boostSafe` 增益并标准化：`process:gain(-6)` → `process:peakNormalize(-1)`
  - `builtin:monoNormalize` 转单声道并标准化：`process:channelConvert(0)` → `process:peakNormalize(-1)`

### 3.2 模板存储 `src/state/processTemplateStore.ts`

- localStorage key `mondo.processTemplates.v1`，JSON `{ version: 1, templates: [{ id, name, steps }] }`。
- 上限 32 用户模板，名称 trim 后 1..32 字符；重复名称覆盖或拒绝？采用新 id `u_<timestamp/rand>`，同名允许但保存时提示可选（简化允许同名，列表展示名称）。
- `load`: 损坏/非法版本安全回退空列表并 `console.warn('[mondo] 读取 Process 模板失败：', err)`（满足静默失败合同）。
- API：`list()` 返回内置+用户、`saveUserTemplate(name, steps): ProcessChainTemplate | null`, `removeUserTemplate(id)`, `get(id)`, `useProcessTemplateStore`。
- 不落工程 schema；不触碰 project store。

### 3.3 AudioProcessDialog 改动

- 状态从单 `processId/inputs` 升级为 `steps: Array<{ uid, processId, inputs }>`，默认一个 `process:gain` 步骤；首步骤保留 `data-process-select`、`data-process-param`（兼容 E2E-24），每步骤容器 `data-process-step={index}`。
- 工具栏：
  - 模板下拉 `data-process-template-select`（“自定义/内置/用户模板”），选择后替换步骤草稿（UI-only，不写工程）。
  - `data-process-add-step` 添加步骤（默认 `process:peakNormalize`）；每步 `data-process-step-remove`、`data-process-step-up`、`data-process-step-down`。
  - 模板名输入 `data-process-template-name` + `data-process-template-save` 保存用户模板（成功通知）；选择用户模板时 `data-process-template-delete` 删除（走 `requestConfirm` 或 UI 确认？使用应用内 `requestConfirm` 符合合同；E2E 可覆盖）。
- 摘要/参数/预计时长：基于链计算；预览、应用调用链内核；`data-process-noop` 所有步骤 noop。
- 应用调用 `applyClipProcessChain`，通知列出链名称摘要。
- 预览/停止/取消/Esc 保持不写工程；离开清理 preview。

### 3.4 BatchProcessDialog 接入模板

- 增加模板下拉 `data-batch-template-select`（内置模板 + 用户模板），默认 `custom` 保留既有半音/倍率/标准化控件以兼容 E2E-23；选择非 custom 模板时队列执行 `applyProcessChain`（可附带原批处理选项？模板优先替换链；保留输出后缀/目录/失败队列逻辑）。
- 实现上批量每文件：raw channels → 若选择模板则 `applyProcessChain(channels, template.steps)`；否则保持现有 `applyBatchProcessing(opts)`。E2E-23 默认 custom 不回归。

## 4. EffectRack 参数元数据消费

- 新增内部 helpers：
```ts
function defFor(type: EffectType): EffectDefinition
function metaFor(type: EffectType, key: string): EffectParamDefinition
function sliderProps(type: EffectType, key: string, value: number): { label, min, max, step, display }
```
- 各 Panel 的 `<Slider>` 改用 `sliderProps(instance.type, 'key', p.key!)`，移除本地 range/step/label/display 重复（保留自定义视觉结构：EQ 10 段 SVG、Compressor 曲线、Filter 模式下拉、Phase 按钮）。
- channel mode options 从 registry `meta.options` 读取 FilterPanel 选项（文案保持可包含英文? 选项 label 可设 `"低通 Low-pass"`/`"高通 High-pass"` 或保持现有；registry filter mode options currently `低通/高通`; if used UI shows Chinese only; tests maybe read? E2E set selectOption value; fine. Keep registry label maybe update to `低通 Low-pass`/`高通 High-pass`? Do not break tests expecting? Search tests for labels. Later.)
- 添加 SSR 测试验证关键滑杆属性与 registry 一致（EffectRack 需要 state; could test helper exported? Export `effectSliderProps` from a util module `src/audio/effects/paramView.ts`? Simpler export helper from registry for UI? We can unit test `formatEffectParamValue` already; for EffectRack DOM SSR with project store maybe existing tests? Search EffectRack tests. We'll add component test if feasible; else rely on E2E and typecheck.

## 5. 事务与撤销 / 错误处理 / 审计

- `applyClipProcessChain` 在 projectStore 与 `applyClipProcess` 共享内部 helper（避免重复）：构造片段时间切片 → `applyProcessChain` → 新 buffer key `process_chain_<clipId>_<timestamp>` → 单次 `updateProject('applyClipProcessChain', ...)`，每次应用一步撤销。
- 未知/空步骤返回 `{ok:false,error:'请至少添加一个处理步骤'}` / 非法参数错误；noop 链返回 `{ok:true, changed:false}` 不写工程。
- 审计：无新增命令（复用 `clip:processAudio`），所以命令数仍 172；新增测试/文件/文档计数更新。
- 帮助锚点：新增 Process 定义有 `process:*` docsAnchor/manualPath；不新增命令。

## 6. 测试矩阵

- `effectRegistry.test.ts`：6→更新含 8 Process 注册/format/新算法（dc/fade/reverse/channel/rms）/noop。
- 新增 `processChain.test.ts`：规则化、链执行顺序（gain→peakNormalize 与 reverse 影响可验证）、noop 链、错误 step、时长估算、内置模板合法且每个 step 均在 registry。
- 新增 `processTemplateStore.test.ts`：内置+用户列表、保存清洗/上限/删除、localStorage 重载/损坏/错误版本。
- 新增 `AudioProcessDialog` / `EffectRack` SSR 或 helper 测试如可行；至少 E2E 覆盖真实 UI。
- E2E-24 保持；新增 E2E-25（多步链 + 模板/预览/撤销，真实 WAV 指标）。
- `pnpm verify` / `test:coverage` / `audit:capabilities` / build。
