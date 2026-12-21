# R0-J 全部弹窗焦点管理收口与 ErrorBoundary 测试执行记录（2026-12-21）

> 继续 R0.7 UI 基础一致性：把剩余所有 `modal-backdrop` 弹窗接入 `useModalFocus`（初始聚焦/Tab 焦点陷阱/关闭后焦点归还），新增焦点合同测试与禁止阻塞式 `alert/confirm` 合同测试，并补 `ErrorBoundary` 兜底测试。

## 本切片完成

1. **`useModalFocus` 支持自动定位栈顶弹窗**
   - `src/components/useModalFocus.ts`：`containerRef` 改为可选；未显式传 ref 时，自动在 DOM 中查找最后一个 `.modal-backdrop`（栈顶弹窗）内的 `.modal` 或 `.instrument-picker` 容器。
   - 因此所有弹窗组件只需一行 `useModalFocus(open)`，无需逐一补 ref；已传 ref 的 ConfirmDialog/TransactionHistoryDialog/ProjectSettingsDialog/PreferencesDialog 仍使用精确 ref。

2. **全部 `modal-backdrop` 弹窗接入 `useModalFocus`（共 16 个组件文件）**
   - 之前已接入：`ConfirmDialog`、`TransactionHistoryDialog`、`ProjectSettingsDialog`、`PreferencesDialog`。
   - 本切片新增接入：
     - `AutomationDialog`、`ScoreDraftDialog`、`ScoreFollowDialog`、`ChordAnalysisDialog`、`TranscribeDialog`（抓谱草稿打开时父级关闭陷阱、子级接管）；
     - `ClipDialogs` 内 5 个弹窗（ClipRename / ClipColor / ClipGain / ClipProperties / TrackRename）；
     - `ChordTrack`（ChordEditorHost）、`HelpDialogs`、`InstrumentPicker`、`MetronomeDialog`、`MixAnalysisDialog`、`SamplerEditor`。
   - 每个组件按自身 `open` 状态或条件计算（如 `Boolean(clip)`、`Boolean(helpOpen)`、`state.open && Boolean(state.trackId)`）调用钩子，避免未渲染弹窗时误导焦点。
   - 组件挂载型弹窗（Automation/ScoreDraft/ScoreFollow）在挂载时启用、卸载时归还焦点。

3. **合同测试与 ErrorBoundary 测试**
   - `src/components/__tests__/modalEscapeContract.test.ts` 扩展为 3 项：
     - 所有 `modal-backdrop` 组件具备 Esc 路径（阈值提升至 ≥16 个组件文件，当前 16 个）；
     - 所有 `modal-backdrop` 组件调用 `useModalFocus(`，缺失即失败；
     - `src` 非测试代码不得出现阻塞式 `window.alert(` / `window.confirm(`（当前 0 处）。
   - 新增 `src/components/__tests__/ErrorBoundary.test.tsx`（3 项）：
     - `getDerivedStateFromError` 返回错误状态；`componentDidCatch` 以 `[mondo] renderer crash:` 记录错误与 componentStack；
     - 兜底界面显示“mondo 遇到了一个错误”、工程仍在内存提示、错误堆栈、Reload / Copy error 按钮，而不是白屏；
     - 无错误时原样渲染 children。
   - 既有真实 Electron E2E（确认弹窗焦点陷阱/归还/取消/确认、原生 dialog=0）在全部弹窗接入后保持通过。

## 验证结果（2026-12-21）

- `pnpm typecheck`：通过。
- `pnpm test`：**82 个测试文件 / 371 项通过**（modalEscapeContract 增至 3 项、新增 ErrorBoundary 3 项）。
- `pnpm test:coverage`：通过；Statements **44.33%**（19035/42935）、Branches **76.37%**（4483/5870）、Functions **56.33%**（925/1642）、Lines **44.33%**（19035/42935），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**10 项真实 Electron 测试全部通过**（7 项 smoke + 3 项 golden WAV）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
- 命令注册未变化（153 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量）。

## 未完成 / 下一阶段建议

- R0.7 余项：剩余自定义控件禁用原因 tooltip、人工视觉/交互走查、对空 catch/静默失败做一次代码审计。
- R0.4：golden 继续覆盖采样器/SF2、实时回放与离线一致性、更多效果链/效果器产物。
- R0.5：剩余右键自定义项（复制/删除轨道、锁定、颜色板、收藏）与部分面板按钮收口到命令元数据；帮助页真实锚点渲染（R8）。
- R0.6：Provenance 持久化/导出策略；AI 工具独立 Preview 卡/拒绝 UI；处理/批量效果命令显式事务化。
