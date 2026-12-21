# R0-BP 运行期能力注册统一（CapabilityRuntime：命令 + AI 工具）执行记录（2026-12-22）

> 承接 BUG-006 / R0.5 / R7（Agent 原生）。本轮建立统一运行期能力注册表 `capabilityRuntime`：将 `commandBus` 命令适配为 command 能力，将 `MONDO_TOOLS` + `toolRegistry` 元数据注册为 ai-tool 能力；Assistant 运行期（工具列表、OpenAI tools、预览、执行）全部改走该注册表；审计脚本增加运行期统一计数（171 命令 + 29 AI 工具 = 200）。如实说明：工具定义仍在 `src/ai/tools.ts`，由运行期注册表同步/适配，命令元数据仍来自 commandBus；本轮完成的是单一运行期入口与执行/预览路由，不是将全部定义源码物理搬迁到单一文件。

## 本阶段改动

1. **统一运行期注册表（`src/capabilities/runtimeRegistry.ts` 新增）**
   - 类型：`CapabilityRuntimeKind = 'command' | 'ai-tool'`；`RuntimeCapability`（kind/id/name/label/description/category/categoryLabel/docsAnchor/keywords/manualPath/exposure/requiresPreview/enabled/disabledReason/execute/preview/definition）与 `RuntimeCapabilitySummary`。
   - `CapabilityRuntimeRegistry`：
     - `syncBuiltins()`：从 `commandBus.list()` + `commandBus.describe` 同步全部命令能力；从 `MONDO_TOOLS` + `requireAiToolMetadata` 同步全部 AI 工具能力（id `ai:<tool>`，write-preview 策略来自 `toolRegistry`）；自定义 `register()` 项跨同步保留并优先于同 id 内建项。
     - `list()` / `listByKind()` / `get()` / `describe()`：按 kind/id 排序；每次查询刷新内建能力状态，保持 command enabled/disabledReason 实时。
     - `execute(id,args)`：未知能力返回 `{ok:false,error:'未知能力：…'}`；禁用返回 `{ok:false,error:disabledReason}`；command 接受 `CommandCtx`（`{source,payload}`）或普通 payload（自动包成 system ctx），AI 工具把 args 规范化为 JSON 后走 `executeMondoTool`。
     - `preview(id,args)`：无 preview 的能力返回 `{requiresPreview:false}`；AI 工具走 `previewMondoTool`。
     - `executeCommand(commandId,payload,source)`、`executeAiTool(name,args)`、`previewAiTool(name,args)`、`listAiToolDefinitions()`、`aiToolRequiresPreview(name)`、`toOpenAiTools()`（由 `listAiToolDefinitions` 派生）、`counts()`。
     - `register(entry)` 返回反注册函数；`unregister`、`reset` 管理自定义能力。
   - 单例导出 `capabilityRuntime`。

2. **Assistant 运行期迁移**
   - `src/state/assistantStore.ts`：
     - 系统提示可用工具列表改读 `capabilityRuntime.listByKind('ai-tool')`；
     - `aiChat` 请求 tools 改由 `capabilityRuntime.toOpenAiTools()` 提供；
     - 工具是否需预览改用 `capabilityRuntime.aiToolRequiresPreview(toolName)`；
     - 预览改用 `capabilityRuntime.previewAiTool(toolName, toolArgs)`（结果按 `PreviewMondoToolOutcome` 类型使用）；
     - 接受执行/立即执行改用 `capabilityRuntime.executeAiTool(toolName, toolArgs)`；
     - 保留 `isToolFailureResult`/`projectSummary` 辅助。
   - `src/components/AssistantPanel.tsx`：token 估算改用 `capabilityRuntime.listAiToolDefinitions()`。

3. **审计脚本（`scripts/audit-capabilities.mjs`）**
   - SSR 加载 `src/capabilities/runtimeRegistry.ts`，在统计中新增“运行期统一能力（capabilityRuntime）”：输出 `runtime: {total, commands, aiTools}` 并写入 `docs/audit/command-inventory.md` 统计行。
   - 本次审计：`commands=171, categories=14, tools=29, runtime.total=200 (171+29), unregistered=[]`。

4. **测试（新增 `src/capabilities/__tests__/runtimeRegistry.test.ts` 4 项）**
   - 同步后命令/AI 工具数量等于 commandBus list 与 MONDO_TOOLS；id 唯一；`listAiToolDefinitions` 与工具集一致；command `file:batchProcess` enabled/category 正确；每个 AI 工具 entry 的 exposure/requiresPreview/docsAnchor/manualPath 与 `toolRegistry` 一致。
   - AI 工具通过 runtime 执行/预览：`executeAiTool('project_get_snapshot','{}')` 返回 `{ok:true,snapshot}`；只读工具 preview 返回 `{requiresPreview:false}`；未知工具返回 `{ok:false}`；`toOpenAiTools()` 数量与格式正确；`aiToolRequiresPreview` 正确。
   - 命令运行期状态与 payload/source：临时注册 enabled=false 命令，`describe` 给出 disabledReason，`executeCommand` 返回 `{ok:false,error}` 不执行；放开后 `executeCommand(id,payload,'agent')` 与 `execute(id,{source:'commandPalette',payload})` 正确传入 `CommandCtx`；未知命令返回失败；注销后同步移除。
   - 自定义能力注册跨 `syncBuiltins` 保留，`execute`/`preview` 可用，反注册后移除。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**105 个测试文件 / 462 项通过**（`runtimeRegistry.test.ts` 4 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.17%**（22936/49670）、Branches **77.32%**（5588/7227）、Functions **61.25%**（1167/1905）、Lines **46.17%**（22936/49670）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **23 项全部通过**（9 smoke + 13 golden WAV + 1 性能基线；本轮未改 E2E 用例）
- `pnpm audit:capabilities`：**171 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 200（171+29）**

## 仍未完成 / 边界

- 工具定义与元数据仍物理位于 `src/ai/tools.ts` 与 `src/ai/toolRegistry.ts`（由 `capabilityRuntime.syncBuiltins()` 适配进统一运行期注册表）；命令定义仍在 `src/commands/registry.ts`。后续可继续把定义/参数 schema 物理收敛到能力模块。
- 真实 AI 模型会话/Agent Eval、计划/多步确认、跨能力 Agent 权限策略与完整快照失效机制仍待 R7；当前预览/接受/拒绝/撤销链路保持原有实现并通过 runtime 路由。
- BUG-006 保持 in-progress（运行期统一入口已落地，运行期注册表从独立 `MONDO_TOOLS` 直读迁移为 `capabilityRuntime` 适配；剩余定义物理收敛与真实 Agent 流程验收）。
- 按 2026-12-22 决定：常规切片记录不携带性能基线或 BUG-020 帧率结论。
