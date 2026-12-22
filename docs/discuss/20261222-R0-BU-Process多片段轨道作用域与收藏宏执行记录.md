# R0-BU Process 多片段/轨道作用域与收藏宏首切片执行记录（2026-12-22）

> 承接 R0-BT。本轮把 Process 从单片段扩展到“当前片段 / 所选音频片段 / 当前轨全部音频片段”，多片段顺序异步处理、步骤+片段进度/取消、全部成功后单事务更新可单步撤销；新增 8 个内置收藏宏并在对话框提供收藏宏 chips；E2E-26 真实拆分/全选/多片段 -6dB/撤销验证。无新增命令（复用 `clip:processAudio`）。

## 本阶段改动

1. **作用域解析（新增 `src/audio/processScope.ts`）**
   - `ProcessScopeMode = 'current' | 'selected' | 'track'`；`resolveProcessTargetClipIds(mode, anchorClipId, clips, selectedClipIds)` 过滤非音频/不存在并去重：
     - current：锚点音频片段；
     - selected：所选音频片段保持顺序，空/无有效项回退锚点；
     - track：锚点所在轨全部音频片段按 startTime 升序。
   - `processScope.test.ts` 2 项（三种作用域过滤/顺序/回退，track 忽略其他轨/MIDI）。

2. **多片段 Store（`projectStore.applyClipsProcessChain`）**
   - 去重过滤有效音频片段；空步骤/规范化错误/noop 处理与单片段一致。
   - 逐片段切片 → `applyProcessChainAsync`（透传 `shouldCancel`，`onProgress` 附加 `clipIndex/clipTotal`）→ 按输出声道数创建 AudioBuffer；任一取消返回 `{ok:false,cancelled:true,error:'已取消处理，未修改工程'}`，不 setBuffer、不 updateProject。
   - 全部成功后才逐个 `engine.setBuffer` 并单次 `updateProject('applyClipProcessChain')` 更新全部目标片段（单步 Ctrl+Z 撤销所有片段），返回 `duration/processedCount`。
   - `applyClipProcessChain` 委托 `applyClipsProcessChain([clipId], steps, options)`；`applyClipProcess` 仍委托单步链。

3. **内置收藏宏（`processChain.ts`）**
   - `BUILTIN_PROCESS_TEMPLATES` 4→8：新增 `builtin:normalizeMinus1`（峰值标准化 -1 dBFS）、`builtin:normalizeMinus3`（-3 dBFS）、`builtin:gainMinus6`（增益 -6 dB）、`builtin:rmsMinus18`（RMS 标准化 -18 dB）；`processChain.test.ts` 扩展校验 8 个合法模板与新宏步骤。

4. **AudioProcessDialog 作用域/收藏宏**
   - 状态 `scope='current'`，打开重置；从 store 选择器读取 `project.clips`/`selectedClipIds`，调用 `resolveProcessTargetClipIds` 计算 `targetClipIds`。
   - 新增 `[data-process-scope]` 下拉（当前片段/所选音频片段/当前轨全部音频片段）+ `[data-process-target-summary]` 目标数量；切作用域清预览/错误/状态；无目标禁用预览/应用。
   - 新增 `[data-process-macros]` 收藏宏 chips（`[data-process-macro="<id>"]`，内置 `★` / 用户 `☆`，点击加载对应链，选中 active）；用户保存模板即进入用户宏 chips。
   - 预览使用首个目标片段（多片段提示仅预览首目标）；应用调用 `applyClipsProcessChain`；进度文本多片段显示 `片段 x/y · 步骤 a/b · 名称`；通知多片段显示 `处理 N 个片段`；取消/失败保持草稿并可读错误。
   - CSS 新增加 `.process-macro-row/.process-macro-chip/.active` 样式。

5. **E2E-26（`tests/e2e/golden.e2e.mjs`）**
   - 导入 440Hz/1.0s/幅度 0.25 WAV → 点击片段中心（playhead≈0.5s）→ 命令面板 `clip:splitAtPlayhead`（2 个音频片段）→ `edit:selectAll` → 基线 Bounce 3.0s/峰值≈0.177。
   - `processAudio`：默认当前片段目标 1；切所选片段目标 2；点击收藏宏 `builtin:gainMinus6`（步骤 1/gainDb=-6）；应用后 Bounce 峰值比基线≈0.501（只处理一个片段会≈1）、3.0s/440Hz；Ctrl+Z 单步恢复两片段基线峰值。
   - 重开对话框：track 目标 2 / selected 目标 2 / current 目标 1；Esc 后 Bounce 仍基线峰值（不写工程）；无 console/pageerror。
   - E2E 总数 25→26（9 smoke + 16 golden WAV + 1 性能基线）。

## 验证结果（2026-12-22）

- `pnpm verify`：通过（`EXIT=0`）
  - `pnpm typecheck`：通过
  - `pnpm test`：**110 个测试文件 / 486 项通过**（新增 `processScope.test.ts` 2 项；`processChain.test.ts` 5 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **47.13%**（24570/52122）、Branches **77.49%**（5994/7735）、Functions **62.34%**（1235/1981）、Lines **47.13%**（24570/52122）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **26 项全部通过**（9 smoke + 16 golden WAV + 1 性能基线）
- `pnpm audit:capabilities`：**172 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 201（172+29）**（无新命令）

## 仍未完成 / 边界

- 未实现时间选区局部 Process、总线/主输出/会话作用域；多片段取消仍只在步骤边界（片段之间及步骤之间）。
- 收藏宏复用 Process 模板库（内置 + 用户模板 chips），未做独立“宏录制器/重命名/排序/拖拽”；用户宏通过保存当前链为模板加入。
- 多片段 `timeStretch` 时对话框“预计时长”仍按锚点片段源时长估算（各片段时长可独立）；批量处理未自动套用收藏宏收藏标记。
- 工程 schema 仍 v10，模板/宏仅应用级 localStorage；真实听感/硬件人工验收（BUG-001/002/008）不在本轮范围。
