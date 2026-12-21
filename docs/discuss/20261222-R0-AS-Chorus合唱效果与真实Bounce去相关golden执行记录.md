# R0-AS 效果器架新增 Chorus 合唱效果与真实 Bounce 去相关 golden 执行记录（2026-12-22）

> 承接 R0-AR / BUG-014。本轮新增 Chorus 合唱效果（LFO 正弦调制 DelayNode.delayTime + dry/wet 混合），提供命令面板入口 `effects:addChorus`，扩展 E2E-16 用真实 Bounce 波形与基线的相关度及 RMS 比值验证调制延迟去相关效果。

## 本阶段切片

1. **Chorus 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'chorus'`。
   - `normalizeChorusParams`：`rate` 0.05–10Hz（默认 0.8）、`depth` 0–0.02s（默认 0.005）、`baseDelay` 0.002–0.05s（默认 0.012）、`mix` 0–1（默认 0.5）；`normalizeEffectParams` 分派；`defaultParams('chorus') = { rate: 0.8, depth: 0.005, baseDelay: 0.012, mix: 0.5 }`。
   - 工厂 `chorus.build`：
     - `input → dry(1-mix) → output`；`input → DelayNode(max 0.08s) → wet(mix) → output`；
     - `OscillatorNode(sine, frequency=rate) → lfoGain(depth) → delay.delayTime`，`lfo.start()`；
     - 深度实际取 `min(depth, baseDelay)` 避免延迟时间为负；`chorusChains` WeakMap 缓存 `{ input, output, dry, wet, delay, lfo, lfoGain }`。
   - `update`：rate、depth、baseDelay、dry/wet 用 `setTargetAtTime` 实时调参。
   - `dispose`：先 `lfo.stop()`（忽略已停止异常），再断开 input/output/dry/wet/delay/lfo/lfoGain 全部节点并清理缓存。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `ChorusPanel`（`.fx-chorus`）四滑杆：速率（Hz，两位小数）、深度（ms）、基础延迟（ms）、混合（%）。
   - 效果卡标题“合唱 / Chorus”；添加菜单追加“合唱”项（索引 9，既有顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_CHORUS = 'effects:addChorus'`（label “Add Chorus”，描述/关键词 effect chorus modulation 合唱 效果，repeatable，首轨存在启用）；命令总数 160→161；`pnpm audit:capabilities` 通过（161 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 8 项）：chorus 默认参数与 rate/depth/baseDelay/mix 上下界钳制、空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - 失真步骤后移除失真（卡片数归零）；真实添加 Chorus（菜单索引 9）→ 速率 1Hz / 深度 6ms / 基础延迟 12ms / 混合 50% → 断言显示 `1.00 Hz` / `6 ms` / `12 ms` / `50%`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/minPeak 0.05/minRms 0.05/maxPeak 0.95；
     - `mid.rms / baseline.mid.rms` 位于 0.45–1.25（干湿梳状滤波合理区间）；
     - `compareWavCorrelation(baseline, chorus, 0.05–1.4s, ch0)` 相关度位于 -0.2 到 0.85（LFO 调制延迟与干声去相关）；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 419 项通过**（`effects.test.ts` 8 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.78%**（21086/46055）、Branches **76.68%**（4992/6510）、Functions **59.49%**（1046/1758）、Lines **45.78%**（21086/46055）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Chorus 真实 UI 调参 + Bounce 去相关/能量断言）
- `pnpm audit:capabilities`：**161 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 902ms、打开 174ms、命令面板 26ms、静音 140ms、Bounce 1678ms、保存 235ms、内存 674→704MB、交互帧 54.3fps avg 18.41ms p95 31.4ms max 31.6ms longFrames 0、CPU peak 7%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：镶边/移相/降噪/变速变调/多段动态/母带限制器/预设收藏宏/批处理等。
- Chorus 为单声道单 LFO 调制延迟（无多声部 chorus、左右相位差/立体声宽度、反馈、高通/低通染色、Tempo 同步与预设）；无频谱/相位分析 UI。
- BUG-014 保持 open（已新增 Delay + Filter + Reverb + Distortion + Chorus 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
