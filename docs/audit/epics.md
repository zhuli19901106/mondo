# Mondo Epic / 汇总项台账

> 本文件记录跨多个切片推进的汇总性问题（Epic），不是单一可复现缺陷，不占用 `defects.md` 的 BUG 编号。
> 历史文档中出现的 **BUG-011** 实质为“回归测试与真实验证覆盖建设”的汇总 issue，2026-12-22 起重新归类为 **EPIC-011**；旧记录中的 BUG-011 均指本 Epic。

## EPIC-011 回归测试与真实验证覆盖建设（原 BUG-011）

- **类型**：Epic / 汇总 issue（非缺陷）
- **状态**：in-progress
- **目标**：从早期以纯函数/SSR 为主的回归，演进为覆盖真实 Electron 关键路径、音频产物 golden 与 UI/数据契约的验证体系。
- **关闭条件**：关键路径均有可重复的真实 Electron 产物或契约证据；覆盖率阈值达标并有持续策略；未验收项均有明确子任务或硬件验收单，而不是笼统挂起。

### 已完成子项

- **真实 Electron E2E**：35 项（9 smoke + 25 golden WAV + 1 性能基线），隔离 `MONDO_HOME`/`MONDO_USER_DATA_DIR` 串行运行；覆盖工程保存/重开/落盘、音频与 MIDI 导入及 Bounce、AUTO 自动化、轨道头音量/声像、效果链 17 类效果与预设/批量操作、选区导出、采样器、真实 SF2（多 zone/stereo/igen 48 衰减/igen 17 声像/显式 pmod+imod 调制器/initialFilterFc 低通与默认 velocity 调制器/ModEnv 滤波包络与 ModLFO·VibLFO/CC·通道压力默认调制器）、WASAPI 回环单轨/多轨同时录音与输入监听、音频硬件延迟模式/引擎报告标定/声道映射偏好持久化、片段离线变速变调（WSOLA+重采样，真实 Bounce 880Hz/撤销/2× 拉伸/保存媒体）、批量音频文件处理（多选/变速变调+峰值标准化/失败报告继续/重试/输出 WAV）、EffectRegistry 离线 Process（片段增益 -6dB/撤销/峰值标准化 -1dBFS/试听预览/取消，R0-BR；多步链内置/用户模板与批量模板 R0-BS；步骤级异步进度/取消与模板库 JSON 导出/合并导入/替换导入 R0-BT；多片段/轨道作用域与 8 个收藏宏 R0-BU；R1-A 缺失媒体清单与重链（打开 warning/Esc/替换 WAV/Bounce 恢复/保存重开）；R1-C 恢复快照自动保存/异常退出重启恢复提示/恢复并清理快照）、性能基线；保存/关停落盘竞态已加固。
- **单元测试与覆盖率门禁**：114 个测试文件 / 504 项；`pnpm test:coverage` 全局阈值 40/70/50/40，当前 Statements 46.79%（25261/53981）、Branches 77.64%（6241/8038）、Functions 62.73%（1283/2045）、Lines 46.79%（25261/53981）。
- **契约测试**：20 个 `modal-backdrop` 的 Esc/焦点合同、禁止阻塞 `alert`/`confirm`、`ErrorBoundary`、`qualityContract`（无空 catch / 静默 Promise 拒绝 / 图标按钮可访问性）、命令与 AI 工具注册审计（174 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量）；R0-BP `capabilityRuntime` 运行期统一能力 203 项（174 命令 + 29 AI 工具）并成为 Assistant 预览/执行入口。
- **数据与事务**：schema v1–v10 历史 fixture 迁移矩阵、项目/工具事务与 Provenance、操作记录 JSON 导出及应用级持久化。

### 仍待推进的子任务（挂在本 Epic 下，不直接算缺陷）

1. **覆盖率广度提升**：当前行覆盖 46.79%；优先模块可另立具体任务，不把“继续补覆盖”本身当缺陷。
2. **实时回放与离线 Bounce 一致性 / 真实音频输出**：自动化目前以离线 Bounce 产物为主；真实硬件与音频输出验收归 BUG-008 / BUG-001 人工矩阵。
3. **新功能随切片补证据**：SF2 pmod/imod、ModEnv/ModLFO/VibLFO 与默认调制器已随 R0-BL/BM/BQ 同步单测/golden/契约；R0-BR EffectRegistry/Process 已同步 `effectRegistry.test.ts` 与 E2E-24；R0-BS 参数单源/Process 多步链模板已同步 `processChain.test.ts`/`processTemplateStore.test.ts` 与 E2E-25；R0-BT 步骤级异步进度/取消与模板库 JSON 往返已同步单测与 E2E-25；R0-BU 多片段/轨道作用域与收藏宏已同步 `processScope.test.ts` 与 E2E-26；R1-A 缺失媒体重链已同步 `mediaModel.test.ts` 与 E2E-27；R1-C 自动恢复快照/偏好/最近工程与丢弃/正常退出路径已同步 E2E-28～31；R1-D Save As/Revert 与导出范围/分轨/MIDI·MusicXML 产物已同步 `exportScope.test.ts`、`wavEncoder.test.ts` 与 E2E-32～34；R1-B SourceMedia/schema v11/查重/未引用清理已同步 `mediaModel.test.ts`、`schemaHistory.test.ts`、`schema.test.ts` 与 E2E-35；后续 generator 目标、链接调制器等落地时继续按此执行。
4. **慢机器与长时运行性能验收**：与 BUG-020 性能专项联动；BUG-020 已降为 P3 观察项，默认不在每轮切片汇总理重复汇报。

### 关联

- `docs/audit/feature-matrix.md`
- `docs/audit/defects.md`（具体缺陷）
- `docs/specs/acceptance-checklist.md`
- `tests/e2e/README.md`
- `docs/discuss/` 各切片执行记录
