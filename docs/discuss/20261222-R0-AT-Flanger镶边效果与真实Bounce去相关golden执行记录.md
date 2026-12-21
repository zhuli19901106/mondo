# R0-AT 效果器架新增 Flanger 镶边效果、真实 Bounce 去相关 golden 与 E2E-18 保存竞态加固（2026-12-22）

> 承接 R0-AS / BUG-014。本轮新增 Flanger 镶边效果（短延迟 LFO 调制 + 反馈回路 + dry/wet），提供命令面板入口 `effects:addFlanger`，扩展 E2E-16 用真实 Bounce 波形相关度与 RMS 比值验证镶边调制；同时修复 E2E-18 保存后立即 `Ctrl+N` 偶发触发未保存确认弹窗的竞态。

## 本阶段切片

1. **Flanger 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'flanger'`。
   - `normalizeFlangerParams`：`rate` 0.05–10Hz（默认 0.3）、`depth` 0–0.01s（默认 0.002）、`baseDelay` 0.001–0.02s（默认 0.003）、`feedback` 0–0.9（默认 0.5）、`mix` 0–1（默认 0.5）；`normalizeEffectParams` 分派；`defaultParams('flanger')`。
   - 工厂 `flanger.build`：
     - `input → dry(1-mix) → output`；`input → DelayNode(max 0.05s) → wet(mix) → output`；
     - `delay → feedbackGain(feedback) → delay` 反馈回路（上限 0.9 防自激）；
     - `OscillatorNode(sine, rate) → lfoGain(min(depth, baseDelay)) → delay.delayTime`，`lfo.start()`；
     - `flangerChains` WeakMap 缓存 `{ input, output, dry, wet, delay, feedback, lfo, lfoGain }`。
   - `update`：rate、depth、baseDelay、feedback、dry/wet 用 `setTargetAtTime` 实时调参。
   - `dispose`：`lfo.stop()` 后断开 flanger 网络全部 8 个节点并清理缓存。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `FlangerPanel`（`.fx-flanger`）五滑杆：速率（Hz）、深度（ms）、基础延迟（ms）、反馈（%）、混合（%）。
   - 效果卡标题“镶边 / Flanger”；添加菜单追加“镶边”项（索引 10，既有顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_FLANGER = 'effects:addFlanger'`（label “Add Flanger”，描述/关键词 effect flanger modulation 镶边 效果，repeatable，首轨存在启用）；命令总数 161→162；`pnpm audit:capabilities` 通过（162 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 9 项）：flanger 默认参数与 rate/depth/baseDelay/feedback/mix 上下界钳制、空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - 合唱步骤后移除合唱（卡片数归零）；真实添加 Flanger（菜单索引 10）→ 速率 0.5Hz / 深度 2ms / 基础延迟 3ms / 反馈 60% / 混合 50% → 断言显示 `0.50 Hz` / `2 ms` / `3 ms` / `60%` / `50%`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/minPeak 0.05/minRms 0.05/maxPeak 0.95；
     - `mid.rms / baseline.mid.rms` 位于 0.35–1.4；
     - `compareWavCorrelation(baseline, flanger, 0.05–1.4s, ch0)` 相关度位于 -0.3 到 0.85（调制延迟+反馈与干声去相关）；源 WAV 未改写。

4. **E2E-18 保存竞态加固（`tests/e2e/golden.e2e.mjs`）**
   - 全量 verify 中 E2E-18（采样器工程保存）首次运行失败于 `Ctrl+N` 后等待轨道数 ≤1 超时：`project.json` 已落盘但渲染进程 `isDirty` 尚未清除，`Ctrl+N` 弹出未保存确认。
   - 按 README 约定在保存断言后等待 `document.title` 去掉 `*` 再 `Ctrl+N`；重跑 golden 11/11 与全量 verify 20/20 通过。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 420 项通过**（`effects.test.ts` 9 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.67%**（21111/46217）、Branches **76.73%**（5006/6524）、Functions **59.5%**（1049/1763）、Lines **45.67%**（21111/46217）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Flanger 真实 UI 调参 + Bounce 去相关/能量断言）
- `pnpm audit:capabilities`：**162 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 946ms、打开 173ms、命令面板 22ms、静音 126ms、Bounce 1799ms、保存 231ms、内存 673→698MB、交互帧 54.2fps avg 18.44ms p95 31.4ms max 31.6ms longFrames 0、CPU peak 8%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：移相/降噪/变速变调/多段动态/母带限制器/预设收藏宏/批处理等。
- Flanger 为单延迟线 LFO 调制+反馈（无 through-zero flanging、左右相位差、Tone 滤波、Tempo 同步与预设）；无频谱/相位分析 UI。
- BUG-014 保持 open（已新增 Delay + Filter + Reverb + Distortion + Chorus + Flanger 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
