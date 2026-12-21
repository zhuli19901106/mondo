# R0-F 菜单 CommandSummary 统一、重复上次命令与操作记录审计视图执行记录（2026-12-21）

> 继续 R0 质量地基：把顶栏/视图菜单、右键菜单与工具栏提示统一收口到 `CommandSummary`；实现 `Repeat Last Command`（`Ctrl+R`，带动态标签/禁用原因）；新增只读 Provenance 审计视图“操作记录…”。

## 本切片完成

1. **CommandSummary 菜单/右键/工具栏统一（R0.5）**
   - `src/commands/bus.ts`：
     - `CommandSummary.description` 缺省回退改为 `zh(cmd.label)`（中文描述，避免 tooltip/搜索里混入原始英文标签）。
     - 新增 `CommandSummary.repeatable`（见下）。
   - `src/components/MenuBar.tsx`：
     - `buildMenuItems` 改为读取 `commandBus.describe(id)` 的 `displayLabel / shortcut / enabled / checked / description / disabledReason`；菜单项携带 `data-menu-id` 和 `title`（描述 + `不可用：<原因>` + 快捷键）。
     - `buildViewItems` 不再硬编码标签/快捷键/enabled：缩放、吸附、显示/隐藏、轨道高度、以及此前缺失的 4 个视图切换项（编排/编辑器/乐谱/演奏台）全部来自 `CommandSummary`；子菜单统一经 `summarySubmenu` 构建。
     - `buildSubItems` / 收藏菜单同样优先读取命令摘要。
     - 补充 `View · Score` / `View · Performance` 中文翻译。
   - `src/components/TrackHeader.tsx`：
     - 新增 `CommandCtxItem`：右键菜单命令项（新增音频/MIDI 轨、剪切/复制/粘贴/删除、拆分/拆分全部、重命名/增益/颜色、分组/取消分组、属性等）从 `commandBus.describe` 读取 `displayLabel / shortcut / enabled / description / disabledReason`，按钮带 `data-ctx-command` 与禁用原因 tooltip；非命令自定义项（复制/删除轨道、锁定、颜色板、收藏）保留。
   - `src/components/ArrangeToolbar.tsx`：命令按钮 tooltip 经 `tooltipFor(id, fallback)` 优先读取 `CommandSummary.description`（无显式元数据时保留原中文提示，含禁用原因）。
   - 补充核心命令描述/关键词元数据：新增音频/MIDI 轨、拆分、增益/声像/反相/EQ/压缩、缩放、微移等；重新生成 `docs/audit/command-inventory.md`（**153 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**，快捷键冲突仍仅既有 `Delete` 并由 `shortcutPriority` 消歧）。

2. **Repeat Last Command（R0.6）**
   - `CommandBus`：
     - `Command.repeatable?: boolean`（默认 false，仅无 payload、可安全重复的执行型命令）。
     - `dispatch` 在命令成功执行后记录 `lastRepeatableId`（仅 `repeatable===true` 且命令/non-repeatable 不会覆盖）；状态变化时 notify 以刷新动态菜单/面板。
     - 新增 `getLastRepeatable()` 与 `repeatLast(ctx?)`：无目标或目标当前禁用时返回 false，不执行。
   - 新命令 `edit:repeatLast`（`Ctrl+R`）：
     - 动态标签 `Repeat <last label>`，中文显示 `重复 <上次命令标签>`（如 `重复 新增音频轨`）。
     - 无目标禁用原因 `还没有可重复的上次命令`；目标当前禁用原因 `上次命令在当前上下文不可用`。
     - 描述/关键词元数据齐全，可在命令面板搜索执行。
   - 标记为可重复的命令：新增音频轨/MIDI 轨、缩放放大/缩小/全曲/选区、在播放头拆分、添加 Gain/Pan/Invert Phase/EQ/Compressor、四个方向微移。
   - 新增 `src/commands/__tests__/repeatLast.test.ts`（3 项）：
     - 只记录可重复命令；非可重复命令不覆盖；`repeatLast` 与 `edit:repeatLast` 实际执行；动态中文标签；无目标禁用原因。
     - 目标命令当前禁用时 `edit:repeatLast` 禁用且 `repeatLast` 返回 false 不执行。
     - 真实注册表中安全命令 `repeatable=true`、`edit:repeatLast=false`、`edit:transactionHistory.docsAnchor='help/transaction-history'`。

3. **操作记录 / Provenance 审计视图（R0.6/R0.7）**
   - 新增 `src/components/TransactionHistoryDialog.tsx`（挂载于 `App.tsx`）：
     - 订阅 `transactionService`，按最新在前展示本次会话事务记录：来源徽章（手动/处理/Agent/系统）、状态（已接受/已拒绝/已过期）、时间、label/description、结构化 diff 摘要（字段中文映射、轨道/片段增删改计数、和弦/种子/分组变化）、可展开参数与标识 JSON。
     - 空状态、背景点击/关闭按钮/Esc 关闭；只读，不修改工程，不持久化到工程 schema。
     - 每条记录带 `data-tx-entry` / `data-tx-id` / `data-source` / `data-status` 供真实 UI 验收。
     - 导出 `formatProjectDiffSummary` 纯函数便于测试。
   - 新命令 `edit:transactionHistory`（标签 `Transaction History...`→`操作记录…`，描述/关键词/帮助锚点 `help/transaction-history`），命令面板与编辑菜单可发现。
   - 新增 `src/components/__tests__/TransactionHistoryDialog.test.tsx`（2 项）：SSR 渲染标题/空状态/关闭；diff 摘要中文映射与计数（名称/速度/轨道 +1/片段 +1/无变化）。

4. **真实 Electron E2E 扩展（未新增文件，扩展既有 smoke）**
   - E2E-1 启动：视图菜单新增断言 `view:switchScore` 来自注册表（显示“视图 · 乐谱”），`view:zoomSelection` 的 `title` 同时包含描述与 `不可用：当前上下文不可用`。
   - E2E-3 命令面板：初始 `repeatLast` 禁用并显示 `还没有可重复的上次命令`；`addAudio` 后重新打开面板，`repeatLast` 可用且动态标签为 `重复 新增音频轨`，执行后真实新增第 2 条音频轨（`.track-input-select` = 2）。
   - E2E-4 工程设置事务：`Ctrl+Z` 后经命令面板打开 `transactionHistory`，操作记录弹窗出现 `data-source="manual"` / `data-status="accepted"` 条目，包含 `projectSettings` 与 `修改工程设置` 描述，Esc 关闭。
   - 右键菜单迁移后原有 E2E-2 右键新增音频/MIDI 轨路径保持通过。

## 验证结果（2026-12-21）

- `pnpm typecheck`：通过。
- `pnpm test`：**77 个测试文件 / 357 项通过**（新增 repeatLast 3、TransactionHistoryDialog 2）。
- `pnpm test:coverage`：通过；Statements **44.05%**（18747/42555）、Branches **76.22%**（4427/5808）、Functions **56%**（905/1616）、Lines **44.05%**（18747/42555），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**8 项真实 Electron 测试全部通过**（6 项 smoke + 2 项 golden WAV）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
- `pnpm audit:capabilities`：通过；153 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量；唯一快捷键重复 `Delete` 已由 `shortcutPriority` 消歧。

## 未完成 / 下一阶段建议

- R0.5 余项：右键菜单中仍非命令的自定义项（复制/删除轨道、锁定、颜色板、收藏）、效果菜单中的 reverbBus 入口、其他工具栏/面板按钮继续收口到命令元数据；帮助页真实锚点渲染（R8）。
- R0.6 余项：Provenance 会话内日志的持久化/导出策略；AI 工具独立 Preview 卡/拒绝 UI（当前执行即单事务 + 失败回滚 + 来源日志）；处理/批量效果命令显式事务化。
- R0.7 余项：统一通知/toast 与错误展示（替换散落 `window.alert`）、弹窗焦点归还、禁用原因 tooltip 在其余自定义控件的覆盖、错误边界。
- R0.4：golden 继续覆盖自动化曲线、采样器/SF2、实时回放与离线一致性；逐步提高覆盖率阈值。
