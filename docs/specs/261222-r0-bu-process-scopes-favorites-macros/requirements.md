# R0-BU / R5.1d + R5.9a Process 多片段/轨道作用域与收藏宏首切片需求

> 承接 R0-BT（步骤级异步进度/取消与模板库 JSON 导入导出）。本轮把 Process 从单片段扩展到多片段/轨道作用域，并把内置/用户 Process 模板作为“收藏宏（宏模板）”显式呈现；新增更常用的内置宏。无新增命令（复用 `clip:processAudio`）。

## 目标

1. **Process 作用域**
   - `AudioProcessDialog` 新增作用域选择：当前片段（默认，兼容既有）/ 所选音频片段 / 当前轨全部音频片段。
   - 目标片段按 store 当前音频片段/选择/锚点片段所在轨解析；显示 `目标 N 个音频片段`；多片段时会话保持同一链。
   - 多片段处理顺序执行，每片段复用 `applyProcessChainAsync` 步骤级进度/取消；进度显示 `片段 x/y · 步骤 a/b`。
   - 全部片段处理成功后才一次性 `engine.setBuffer` 并单次 `updateProject('applyClipProcessChain')` 更新所有目标片段（单步 Ctrl+Z 撤销全部）；任意片段取消/失败不写工程、不产生撤销记录。
2. **收藏宏首切片**
   - 内置 Process 模板扩展为 8 个常用宏：cleanup、fadeNormalize、boostSafe、monoNormalize、normalizeMinus1（-1 dBFS 峰值标准化）、normalizeMinus3（-3 dBFS）、gainMinus6（-6 dB 增益）、rmsMinus18（RMS -18 dB）。
   - 对话框新增“收藏宏”chips（`data-process-macro`）一键加载内置/用户宏（用户保存的模板即用户宏）；保持模板下拉与保存/删除/导入导出。
3. **验证**
   - 单测：多片段 Process Store 行为（可按 store/纯函数测试覆盖或 E2E 覆盖）、内置宏数量/有效性、processChain 既有测试。
   - 新增真实 Electron E2E-26：导入 440Hz/1s WAV → 命令面板拆分片段为 2 段 → 命令面板全选 → 打开 Process 对话框选“所选片段”作用域（目标 2）→ 点击收藏宏 `gainMinus6` → 应用后 Bounce 峰值约减半（若只处理一个片段峰值不变，可区分）→ Ctrl+Z 单步撤销恢复基线；确认“当前轨全部片段”作用域目标数 2；取消/Esc 不写工程。

## 非目标

- 不实现时间选区（选区局部音频块）Process；不实现跨轨总线/主输出/会话作用域。
- 不实现样本级分块中断（仍为步骤边界取消）；不实现宏录制器 UI（用户宏通过保存当前链为模板完成）。
- 不新增工程 schema；不改 Process 算法实现；不新增命令。
