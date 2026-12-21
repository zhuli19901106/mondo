# R0-AW 效果器架新增 Tremolo 颤音效果与真实 Bounce 包络 golden 执行记录（2026-12-22）

> 承接 R0-AV / BUG-014。本轮新增 Tremolo 颤音效果（LFO 正弦调制增益），提供命令面板入口 `effects:addTremolo`，扩展 E2E-16 用真实 Bounce 分段 RMS（LFO 波峰/波谷窗口）与整体峰值/能量验证振幅调制包络。

## 本阶段切片

1. **Tremolo 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'tremolo'`。
   - `normalizeTremoloParams`：`rate` 0.1–20Hz（默认 5）、`depth` 0–1（默认 0.5）；`normalizeEffectParams` 分派；`defaultParams('tremolo') = { rate: 5, depth: 0.5 }`。
   - 工厂 `tremolo.build`：
     - 单个 `GainNode` 作为复合节点 `{ input: gainNode, output: gainNode }`，固有增益 `1 - depth/2`；
     - `OscillatorNode(sine, rate) → lfoGain(depth/2) → gainNode.gain`，`lfo.start()`；
     - 增益随时间在 `1-depth` 与 `1` 之间正弦摆动（depth=1 时 0..1）；
     - `tremoloChains` WeakMap 缓存 `{ gainNode, lfo, lfoGain }`。
   - `update`：rate、depth（lfoGain/固有增益联动）用 `setTargetAtTime` 实时调参。
   - `dispose`：`lfo.stop()` 后断开 gainNode/lfo/lfoGain 并清理缓存。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `TremoloPanel`（`.fx-tremolo`）两滑杆：速率（Hz，两位小数）、深度（%）。
   - 效果卡标题“颤音 / Tremolo”；添加菜单追加“颤音”项（索引 13，既有顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_TREMOLO = 'effects:addTremolo'`（label “Add Tremolo”，描述/关键词 effect tremolo modulation 颤音 效果，repeatable，首轨存在启用）；命令总数 164→165；`pnpm audit:capabilities` 通过（165 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 12 项）：tremolo 默认参数与 rate/depth 上下界钳制、空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - 限制器步骤后移除 Limiter（卡片数归零）；真实添加 Tremolo（菜单索引 13）→ 速率 2Hz / 深度 100% → 断言显示 `2.00 Hz` / `100%`；
     - `segmentSpec` 新增 `tremoloLoud`（0.105–0.145s，LFO 2Hz 在 0.125s 达波峰）与 `tremoloQuiet`（0.355–0.395s，0.375s 达波谷）窗口；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/minPeak 0.05/minRms 0.05/maxPeak 0.95；
     - `mid.rms / baseline.mid.rms` 位于 0.52–0.68（满深度平均增益 0.5，理论增益 RMS √0.375≈0.612）；
     - `mid.peak / baseline.mid.peak` 位于 0.85–1.05（LFO 达波峰时增益回到 1）；
     - 波峰窗口 RMS > 基线 mid RMS×0.8、波谷窗口 RMS < 基线 mid RMS×0.2 且 `loud > quiet×5`；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 423 项通过**（`effects.test.ts` 12 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.45%**（21179/46591）、Branches **76.83%**（5036/6554）、Functions **59.47%**（1058/1779）、Lines **45.45%**（21179/46591）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Tremolo 真实 UI 调参 + Bounce 包络/能量断言）
- `pnpm audit:capabilities`：**165 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 908ms、打开 157ms、命令面板 33ms、静音 138ms、Bounce 1684ms、保存 227ms、内存 676→708MB、交互帧 50.7fps avg 19.71ms p95 31.7ms max 31.9ms longFrames 0、CPU peak 8%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：降噪（Noise Gate）/变速变调/多段动态/预设收藏宏/批处理等。
- Tremolo 为正弦 LFO 单声道振幅调制（无方波/锯齿波形状、立体声左右相位差/Auto-Pan、平滑 mix、Tempo 同步与预设）；无包络可视化。
- BUG-014 保持 open（已新增 Delay + Filter + Reverb + Distortion + Chorus + Flanger + Phaser + Limiter + Tremolo 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
