# R0-AU 效果器架新增 Phaser 移相效果与真实 Bounce 去相关 golden 执行记录（2026-12-22）

> 承接 R0-AT / BUG-014。本轮新增 Phaser 移相效果（4 级 allpass BiquadFilter 串接 + LFO 调制中心频率 + dry/wet 混合），提供命令面板入口 `effects:addPhaser`，扩展 E2E-16 用真实 Bounce 波形相关度与 RMS 比值验证扫频移相去相关效果。

## 本阶段切片

1. **Phaser 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'phaser'`。
   - `normalizePhaserParams`：`rate` 0.05–10Hz（默认 0.5）、`baseFreq` 100–8000Hz（默认 1000）、`depth` 0–3000Hz（默认 600）、`mix` 0–1（默认 0.5）；`normalizeEffectParams` 分派；`defaultParams('phaser')`。
   - 工厂 `phaser.build`：
     - `input → dry(1-mix) → output`；
     - `input → 4 级 allpass BiquadFilter（Q=1）串接 → wet(mix) → output`；
     - `OscillatorNode(sine, rate) → lfoGain(min(depth, max(0, baseFreq-50))) → 每个 filter.frequency`，`lfo.start()`；
     - `phaserChains` WeakMap 缓存 `{ input, output, dry, wet, filters, lfo, lfoGain }`。
   - `update`：rate、扫频深度、中心频率（逐 filter）、dry/wet 用 `setTargetAtTime` 实时调参。
   - `dispose`：`lfo.stop()` 后断开 phaser 网络全部节点（含 4 个 filter）并清理缓存。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `PhaserPanel`（`.fx-phaser`）四滑杆：速率（Hz）、中心频率（Hz/kHz）、扫频深度（Hz/kHz）、混合（%）。
   - 效果卡标题“移相 / Phaser”；添加菜单追加“移相”项（索引 11，既有顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_PHASER = 'effects:addPhaser'`（label “Add Phaser”，描述/关键词 effect phaser modulation 移相 效果，repeatable，首轨存在启用）；命令总数 162→163；`pnpm audit:capabilities` 通过（163 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 10 项）：phaser 默认参数与 rate/baseFreq/depth/mix 上下界钳制、空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - 镶边步骤后移除 Flanger（卡片数归零）；真实添加 Phaser（菜单索引 11）→ 速率 0.5Hz / 中心 1000Hz / 深度 800Hz / 混合 50% → 断言显示 `0.50 Hz` / `1.00 kHz` / `800 Hz` / `50%`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/minPeak 0.05/minRms 0.05/maxPeak 0.95；
     - `mid.rms / baseline.mid.rms` 位于 0.4–1.4；
     - `compareWavCorrelation(baseline, phaser, 0.05–1.4s, ch0)` 相关度位于 -0.6 到 0.85（4 级全通扫频与干声去相关）；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 421 项通过**（`effects.test.ts` 10 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.57%**（21135/46370）、Branches **76.77%**（5019/6537）、Functions **59.5%**（1052/1768）、Lines **45.57%**（21135/46370）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Phaser 真实 UI 调参 + Bounce 去相关/能量断言）
- `pnpm audit:capabilities`：**163 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 895ms、打开 203ms、命令面板 36ms、静音 145ms、Bounce 1876ms、保存 241ms、内存 675→707MB、交互帧 52.4fps avg 19.09ms p95 31.1ms max 31.2ms longFrames 0、CPU peak 6%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：降噪/变速变调/多段动态/母带限制器/预设收藏宏/批处理等。
- Phaser 为固定 4 级 allpass（无级数/反馈/立体声相位差/左右独立 LFO/Tempo 同步与预设）；无频谱/相位分析 UI。
- BUG-014 保持 open（已新增 Delay + Filter + Reverb + Distortion + Chorus + Flanger + Phaser 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
