# R0-H 轨道自动化 Golden WAV 执行记录（2026-12-21）

> 继续 R0.4 音频产物质量门禁：新增真实 AUTO 编辑器添加音量/声像自动化 → 单次撤销/重做 → 离线 Bounce 包络生效的 golden E2E，并扩展 WAV 分段/分声道 RMS 断言框架。

## 本切片完成

1. **WAV 分段与分声道指标（`tests/e2e/helpers/audio.mjs`）**
   - `analyzeWav(filePath, { segments })` 新增可选分段参数；每段返回：
     - `startSec` / `endSec` / `peak` / `rms`；
     - `channelRms[]`（各声道在该时间窗内的独立 RMS），用于验证声像/左右平衡。
   - 现有调用不传 `segments` 时行为保持不变（`segments` 为空对象）。

2. **轨道自动化 golden E2E（`tests/e2e/golden.e2e.mjs` 第 3 项 golden，总第 9 项 E2E）**
   - 流程全部走真实生产构建 Electron UI：
     1. 命令面板 `importAudio` 导入 440Hz / 1.5s 源 WAV。
     2. 点击轨道头真实 `AUTO` 按钮（`[data-track-automation-open]`）打开轨道自动化编辑器（`[data-testid="automation-dialog"]`）。
     3. 在音量曲线（`.automation-curve[data-param="volume"]`）点击添加两个点：前低（约 0.15）→ 后高（约 0.85）。
     4. 在声像曲线（`data-param="pan"`）点击添加两个点：前偏左 → 后偏右。
     5. 点击接受写入（`[data-auto-accept]`）→ 弹窗关闭、轨道头 `.auto-btn.active` 出现。
     6. `Ctrl+Z` 单次撤销 → `.auto-btn.active` 消失；`Ctrl+Y` 重做 → 恢复，验证自动化接受为单次可撤销提交。
     7. `Ctrl+Shift+M` 真实 Bounce 导出 WAV。
   - 断言：
     - 基础 golden：48k / 16-bit / 双声道 / 3.5s±0.06 / 主频 440Hz±4 / peak≥0.03 / rms≥0.02。
     - 音量自动化：`late` 段（1.0–1.3s）RMS > `early` 段（0.1–0.4s）RMS × 1.5。
     - 声像自动化：`early` 段左声道 RMS > 右声道 × 1.5；`late` 段右声道 RMS > 左声道 × 1.5。
     - 全程 console/pageerror 为空。
   - 该用例直接验证“手动编辑器 → 单事务接受/撤销 → 离线 Bounce 共用自动化映射”的真实链路。

## 验证结果（2026-12-21）

- `pnpm typecheck`：通过。
- `pnpm test`：**79 个测试文件 / 362 项通过**（本切片未新增单测文件；E2E 增加 1 项 golden）。
- `pnpm test:coverage`：通过；Statements **44.22%**（18885/42706）、Branches **76.35%**（4463/5845）、Functions **56.23%**（916/1629）、Lines **44.22%**（18885/42706），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**9 项真实 Electron 测试全部通过**（6 项 smoke + 3 项 golden WAV：音频导入/Bounce、MIDI 导入/单步撤销重做/Bounce、AUTO 编辑器音量+声像自动化/单步撤销重做/Bounce 包络）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
- 命令注册未变化（153 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量）。

## 未完成 / 下一阶段建议

- R0.4：继续扩 golden 到采样器/SF2、实时回放捕获与离线一致性、自动化曲线更多形状（统一点/平滑/量化后 Bounce）、多轨效果链/总线发送。
- R0.5：继续收口右键自定义项（复制/删除轨道、锁定、颜色板、收藏）与剩余面板按钮到命令元数据；帮助页真实锚点渲染（R8）。
- R0.6：Provenance 持久化/导出策略；AI 工具独立 Preview 卡/拒绝 UI；处理/批量效果命令显式事务化。
- R0.7：统一 `window.confirm` 确认型弹窗、弹窗焦点归还/焦点陷阱、ErrorBoundary 测试覆盖与剩余控件禁用原因 tooltip。
