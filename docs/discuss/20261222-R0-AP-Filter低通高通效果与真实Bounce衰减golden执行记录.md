# R0-AP 效果器架新增低通/高通 Filter 效果与真实 Bounce 高通衰减 golden 执行记录（2026-12-22）

> 承接 R0-AO / BUG-014。本轮新增 Biquad 低通/高通滤波效果（截止频率 + Q 共振 + 模式切换），提供命令面板入口 `effects:addFilter`，并扩展 E2E-16 使用 1kHz 源音经 4kHz 高通真实衰减验证滤波曲线。

## 本阶段切片

1. **Filter 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'filter'`。
   - `normalizeFilterParams`：`frequency` 20–20000Hz（默认 1000）、`resonance` 0.1–20（默认 1）、`mode` 0=lowpass / 1=highpass（默认 0）；`normalizeEffectParams` 分派；`defaultParams('filter')`。
   - 工厂 `filter.build`：`ctx.createBiquadFilter()`，type 随 mode（lowpass/highpass）、frequency、Q 初始化；`update` 用 `setTargetAtTime` 实时切换 type/频率/Q（走普通 `input` 单节点路径，复用原 dispose）。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `FilterPanel`（`.fx-filter`）：类型下拉（`.fx-filter-mode select` 低通/高通）、截止频率滑杆（20–20000Hz，显示 Hz/kHz）、Q/共振滑杆（0.1–20，显示 1 位小数）。
   - 效果卡标题“滤波 / Filter”；添加菜单追加“滤波”项（索引 6，既有增益/EQ/压缩/反相/延迟顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_FILTER = 'effects:addFilter'`（label “Add Filter”，描述/关键词 effect filter lowpass highpass 效果 滤波，repeatable，首轨存在启用）；命令总数 157→158；`pnpm audit:capabilities` 通过（158 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 5 项）：filter 默认参数与 frequency/resonance 上下界钳制、mode 阈值（>=0.5 为 1）与空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - Delay 步骤后移除延迟（卡片数归零）；
     - 真实添加 Filter → 模式选高通 → 截止频率 4000Hz / Q 1.0 → 断言 select 值 `1`、显示 `4.00 kHz` 与 `1.0`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/1kHz±10/minPeak 0.01/minRms 0.005/maxPeak 0.95；
     - `filterRatio = mid.rms / baseline.mid.rms` 位于 0.03–0.12（2 阶 4kHz 高通对 1kHz 理论约 0.064），源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 416 项通过**（`effects.test.ts` 5 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.04%**（21017/45647）、Branches **76.55%**（4957/6475）、Functions **59.56%**（1037/1741）、Lines **46.04%**（21017/45647）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Filter 真实 UI 调参 + Bounce 高通衰减）
- `pnpm audit:capabilities`：**158 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 966ms、打开 170ms、Bounce 1792ms、保存 235ms、内存 672→706MB、交互帧 51.7fps avg 19.36ms p95 31.7ms max 32.3ms longFrames 0、CPU peak 7%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：混响/合唱/镶边/移相/失真/降噪/变速变调/多段动态/母带限制器/预设收藏宏/批处理等。
- Filter 为单 Biquad（12dB/oct）无斜率切换/带通/陷波/搁架模式、无频谱可视化与自动增益补偿。
- BUG-014 保持 open（已新增 Delay + Filter 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
