# R0-N MIDI 片段渲染音频 Golden 与单事务执行记录（2026-12-22）

> 继续 R0.4/R0.6：把真实 UI 的“MIDI 片段渲染为音频轨”链路纳入 golden WAV 验收，并修正该命令内部多次 store 提交的问题——渲染时建音频轨、建音频片段、源 MIDI 轨静音合并为单个可撤销事务并记录 manual Provenance。

## 本切片完成

1. **`clip:renderMidiToAudio` 单事务化 + 成功反馈（`src/commands/registry.ts`）**
   - 之前 `renderMidiClipToAudio` 内部 `addTrack` / 添加音频片段 / `setTrackMute` 会产生多次撤销历史提交；现在命令通过 `transactionService.runAtomic` 包成一次事务：
     - label `'渲染 MIDI 为音频'`，`source: 'manual'`，描述与 `details: { clipId }`；
     - `shouldCommit = result !== null`（渲染失败返回 null 时回滚任何部分写入）；
     - 成功后记录 accepted Provenance，并 `notifySuccess('已渲染 MIDI 为音频', '已创建音频轨与音频片段（可单步撤销）')`。
   - 右键菜单与命令面板共用该命令，因此两处均获得单步撤销；AI 工具 `render_midi_to_audio` 原本已在 `executeMondoTool` 事务中执行。
   - 命令注册数量未变化（仍为 156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量）。

2. **新增 golden E2E：MIDI 片段渲染为音频轨（第 5 项 golden，总第 12 项 E2E）**
   - `tests/e2e/golden.e2e.mjs` 新增用例，全程真实生产构建 Electron UI：
     1. 命令面板 `importMidi` 导入 A4 440Hz / 1s 的测试 SMF；
     2. 点击 `.midi-clip-block` 选中 MIDI 片段；
     3. 命令面板执行 `renderMidiToAudio`，等待真实出现 1 条新音频轨（`.track-input-select`）与 1 个音频片段（`.clip-block:not(.midi-clip-block)`）；
     4. `Ctrl+Z` 单步撤销：断言音频片段与新建音频轨同时消失、原 MIDI 片段仍在；`Ctrl+Y` 重做恢复；
     5. 拦截主进程打开对话框到临时工程目录，`Ctrl+S` 保存工程，等待真实 `project.json` 写出；
     6. 解析 `project.json`：
        - schema 版本仍为 10；
        - 存在新音频轨与音频片段；
        - 原 MIDI 轨 `muted=true`；
        - `media/<mediaId>.wav` 文件真实存在；
     7. 解析渲染出的媒体 WAV：
        - 16-bit / 双声道；
        - 主频 440Hz±4；
        - 时长 2.4s–2.65s（1s 片段 + 1.5s 尾长）；
        - peak > 0.03、rms > 0.01；
     8. 全程 console/pageerror 为空。

## 验证结果（2026-12-22）

- `pnpm typecheck`：通过。
- `pnpm test`：**84 个测试文件 / 375 项通过**（本切片未新增单测文件；E2E 增加 1 项 golden）。
- `pnpm test:coverage`：通过；Statements **44.6%**（19218/43082）、Branches **76.31%**（4525/5929）、Functions **56.97%**（943/1655）、Lines **44.6%**（19218/43082），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**12 项真实 Electron 测试全部通过**（7 项 smoke + 5 项 golden WAV：音频、MIDI、自动化、效果链反相、MIDI 片段渲染音频轨）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。

## 未完成 / 下一阶段建议

- R0.4：golden 继续覆盖采样器/SF2、实时回放与离线一致性、更多效果器（EQ/压缩/增益/混响发送）与选区导出 WAV。
- R0.5：帮助锚点真实渲染（R8）；剩余自定义控件禁用原因 tooltip。
- R0.6：Provenance 自动持久化/恢复策略（当前为会话内 + 手动 JSON 导出）；AI 工具独立 Preview 卡/拒绝 UI。
- R0.7：人工视觉走查与空 catch/静默失败代码审计。
