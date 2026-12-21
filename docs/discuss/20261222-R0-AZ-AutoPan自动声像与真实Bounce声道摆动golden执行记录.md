# R0-AZ 自动声像 Auto-Pan 效果、真实 Bounce 左右声道摆动 golden 与连续第二次全量 verify ≥60fps 执行记录（2026-12-22）

> 承接 R0-AY / BUG-014。本轮新增 Auto-Pan 自动声像效果（LFO 正弦调制 StereoPannerNode.pan，±depth 左右摆动），补充 3 个预设（共 16 类型/42 预设），扩展 E2E-16 用真实 Bounce 分段逐声道 RMS 验证 0.25s 最右/0.75s 最左的声像摆动；本次全量 verify 性能基线连续第二次 ≥60fps（avg 16.35ms / **61.2fps** / 0 长帧）。

## 本阶段切片

1. **Auto-Pan 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'autopan'`。
   - `normalizeAutoPanParams`：`rate` 0.1–10Hz（默认 1）、`depth` 0–1（默认 0.8）；`normalizeEffectParams` 分派；`defaultParams('autopan') = { rate: 1, depth: 0.8 }`。
   - 工厂 `autopan.build`：
     - 单个 `StereoPannerNode` 作为复合节点 `{ input: panner, output: panner }`，固有 pan=0；
     - `OscillatorNode(sine, rate) → lfoGain(depth) → panner.pan`，`lfo.start()`；
     - pan 在 ±depth 之间正弦摆动（depth=1 时满左右）；
     - `autoPanChains` WeakMap 缓存 `{ panner, lfo, lfoGain }`。
   - `update`：rate、depth 用 `setTargetAtTime` 实时调参；`dispose`：`lfo.stop()` 后断开 panner/lfo/lfoGain 并清理缓存。

2. **预设、UI 与命令入口（`presets.ts`、`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 autopan 预设 3 项：`slow`（慢速 0.5Hz depth 0.7）、`classic`（经典 1Hz depth 0.8）、`fast`（快速 3Hz depth 0.6）；预设总计 **16 类型 / 42 项**。
   - 新增 `AutoPanPanel`（`.fx-autopan`）两滑杆：速率（Hz）、深度（%）；效果卡标题“自动声像 / Auto-Pan”；添加菜单追加“自动声像”（索引 15，既有顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_AUTOPAN = 'effects:addAutoPan'`（label “Add Auto-Pan”，描述/关键词 effect autopan pan modulation 自动 声像 效果，repeatable，首轨存在启用）；命令总数 166→167；`pnpm audit:capabilities` 通过（167 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 14 项）：autopan 默认参数与 rate/depth 上下界钳制、空对象默认。
   - `effectPresets.test.ts` 的 `ALL_TYPES` 增补 `autopan`（仍 3 项，覆盖 16 类型/42 预设归一化与匹配）。
   - `golden.e2e.mjs` E2E-16 新增第 17 步：
     - 移除 Multiband（卡片数归零）；真实添加 Auto-Pan（菜单索引 15）→ 速率 1Hz / 深度 100% → 断言显示 `1.00 Hz` / `100%`；
     - `segmentSpec` 新增 `autopanRight`（0.15–0.35s，0.25s 声像最右）与 `autopanLeft`（0.65–0.85s，0.75s 最左）；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/minPeak 0.05/minRms 0.05/maxPeak 0.95；
     - `autopanRight.channelRms[1] > [0]×3`、`autopanLeft.channelRms[0] > [1]×3`（等功率声像左右摆动）；
     - 整体 `mid.rms / baseline.mid.rms` 位于 0.6–1.25；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**97 个测试文件 / 428 项通过**（`effects.test.ts` 14 项、`effectPresets.test.ts` 3 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.46%**（21379/47022）、Branches **77.02%**（5093/6612）、Functions **59.54%**（1067/1792）、Lines **45.46%**（21379/47022）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Auto-Pan 真实 UI 调参 + Bounce 逐声道摆动断言）
- `pnpm audit:capabilities`：**167 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 904ms、打开 246ms、命令面板 27ms、静音 127ms、Bounce 2024ms、保存 277ms、内存 686→722MB、交互帧 **61.2fps** avg 16.35ms p95 25.1ms max 29.3ms longFrames 0、CPU peak 9%、异常日志探针通过
  - 说明：连续第二次全量 verify ≥60fps（R0-AY 60.0fps、本次 61.2fps）；此前多次全量在 50–55fps 波动，BUG-020 保持 in-progress，继续在慢机器/长时运行/不同负载下观察稳定性。

## 仍未完成 / 边界（BUG-014 保持 open）

- Auto-Pan 为正弦 LFO 声像摆动（无方波/随机形状、左右独立 LFO/滞后相位、Tempo 同步、声像曲线可编辑与预设说明试听）。
- Audition 其余效果：降噪（Noise Gate）/变速变调/批处理；用户自定义预设/收藏/导入导出仍缺。
- BUG-014 保持 open；BUG-020 保持 in-progress（连续两次全量 60.0/61.2fps，0 长帧）。
