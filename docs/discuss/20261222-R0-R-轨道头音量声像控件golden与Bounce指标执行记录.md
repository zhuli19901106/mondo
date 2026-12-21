# R0-R 轨道头音量/声像控件 Golden 与 Bounce 指标执行记录（2026-12-22）

> 继续 R0.4 音频产物 golden：通过真实轨道头音量/声像旋钮弹层修改混音参数，再用离线 Bounce 产物验证增益比例与硬左声像，而不是只校验单测/日志。

## 本切片完成

1. **真实轨道头控件交互**
   - 在 `tests/e2e/golden.e2e.mjs` 新增第 7 个 golden 用例：
     - 真实命令面板导入 440Hz/1.5s 源 WAV → `Ctrl+Shift+M` 离线 Bounce 基线 WAV，断言 `TONE_440_GOLDEN`。
     - 点击轨道头 `.thv-row.bottom .knob` 第 1 个（音量）打开 `ValueKnob` Portal 弹层，操作 `.value-knob-slider` 到 `gain=0.25`，断言弹层读数显示 `-12.0 dB`。
     - 点击第 2 个旋钮（声像）打开弹层，操作 `.value-knob-slider` 到 `pan=-1`，断言读数显示 `L100`。
     - 再次 `Ctrl+Shift+M` 离线 Bounce 到 `adjustedPath`。

2. **Bounce 产物指标断言**
   - 基础音频 golden 指标 + 分段分析（`analyzeWav({ segments: [{ name:'mid', startSec:0.05, endSec:1.4 }] })`）。
   - 增益比例：`adjusted.rms / baseline.rms` 位于 0.21–0.29（约 0.25，即 -12 dB），验证轨道增益真实进入离线渲染链路。
   - 硬左声像：`adjusted.peak / baseline.peak` 位于 0.30–0.41（约 0.353，即左声道 1.0/右声道 0 后的立体声峰值变化）；`mid.channelRms[0] > mid.channelRms[1] * 10`，且 `compareWavCorrelation` 在 0.05–1.4s 左声道相关系数 > 0.98，说明波形形状保持、仅幅度/声道分配变化。
   - 源音频仅读取，不改写；`runtimeErrors(mondo)` 为空。

## 验证结果（2026-12-22）

- `pnpm verify`：通过。
  - `pnpm typecheck`：通过。
  - `pnpm test`：**88 个测试文件 / 383 项通过**。
  - `pnpm test:coverage`：满足 40/70/50/40 阈值；Statements **45.45%**、Branches **76.06%**、Functions **58.29%**、Lines **45.45%**（与 R0-Q 相同，本切片仅新增 E2E）。
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
  - `pnpm test:e2e`（生产构建真实 Electron）：**15 项全部通过**（8 项 smoke + 7 项 golden WAV）。
- 命令注册未变化：156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量。

## 未完成 / 下一阶段建议

- R0.4：golden 继续覆盖增益/EQ/压缩效果器参数编辑路径、采样器/SF2、实时回放与离线一致性。
- R0.5：帮助锚点真实渲染（R8）；剩余自定义控件禁用原因 tooltip。
- R0.7/R0.8：人工视觉走查、空 catch/静默失败审计；冷启动、大工程、Bounce 速度与内存基线脚本。
