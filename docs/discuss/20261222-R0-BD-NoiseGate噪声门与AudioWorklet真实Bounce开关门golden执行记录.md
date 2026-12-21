# R0-BD 噪声门 Noise Gate（AudioWorklet 峰值包络）与真实 Bounce 开/闭门 golden 执行记录（2026-12-22）

> 承接 R0-BC / BUG-014 的“降噪（Noise Gate）”缺口。本轮新增 AudioWorklet 噪声门效果（阈值/启动/释放/衰减范围），在离线 Bounce 与实时 AudioEngine 两侧按上下文注册 Worklet 模块，补充 3 个预设（共 17 类型/45 预设）及命令/UI 入口；扩展 E2E-16 用真实 Bounce 验证阈值 -3dB 关门衰减与 -12dB 开门保真。

## 本阶段切片

1. **AudioWorklet 处理器与模块注册（`src/audio/noiseGateWorklet.ts`）**
   - `MondoNoiseGateProcessor`（processor 名 `mondo-noise-gate`）：
     - 参数：`threshold` -80–0 dB（默认 -40）、`attack` 0.0005–0.1s（默认 0.003）、`release` 0.01–2s（默认 0.15）、`range` -90–0 dB（默认 -60）。
     - 逐样本峰值包络（attack/release 系数）+ 门限开关平滑，输出增益 = `floor + (1-floor)·gate`，支持多声道输入。
   - `ensureNoiseGateWorklet(ctx)`：Blob URL 生成模块并 `ctx.audioWorklet.addModule()`，按上下文幂等缓存 Promise + ready WeakSet；不支持或失败时 `console.warn` 并返回 false。
   - 实测修正：最初给 `AudioWorkletNode` 显式 `outputChannelCount: [2]`，在单声道效果输入下产生左声道有信号/右声道静音的立体声输出，经声像后峰值比基线高 √2；移除显式输出声道配置让 Worklet 跟随输入声道数后，开门 RMS/峰值均与基线一致。

2. **效果接入（`src/audio/effects/index.ts`、`src/audio/Clip.ts`、`Bounce.ts`、`AudioEngine.ts`）**
   - `EffectType` 增加 `'noisegate'`；`normalizeNoiseGateParams` 四参数钳制、`defaultParams('noisegate')` 与 `normalizeEffectParams` 分派。
   - 工厂 `noisegate.build`：模块就绪时创建 `AudioWorkletNode('mondo-noise-gate', { parameterData })`，`noiseGateChains` 保存 `node.parameters`；未就绪时返回旁路 GainNode 并触发模块加载。
   - `update`：四参数通过 `AudioParam.setTargetAtTime` 实时调参；`dispose` 清理 WeakMap。
   - `bounceProject`：存在已启用 noisegate 轨道时 `await ensureNoiseGateWorklet(offline)` 再建图；`AudioEngine.ensureContext` 异步加载模块，完成后 `rebuildWorkletEffects()` 重建包含噪声门的轨道链。

3. **预设、UI 与命令（`presets.ts`、`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 3 预设：`gentle` 轻柔降噪（-50/0.005/0.12/-40）、`vocal` 人声门限（-36/0.003/0.15/-60）、`hard` 硬门限（-24/0.001/0.08/-90）；预设总计 **17 类型 / 45 项**。
   - `NoiseGatePanel`（`.fx-noisegate`）四滑杆：阈值（dB）、启动（ms）、释放（ms）、衰减范围（dB）；效果卡标题“噪声门 / Noise Gate”；添加菜单索引 16。
   - 新增命令 `CMD.EFFECTS_ADD_NOISEGATE = 'effects:addNoiseGate'`（Add Noise Gate，keywords effect noisegate gate noise 噪声门 降噪 效果，repeatable）；命令总数 168→169；`pnpm audit:capabilities` 通过（169 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

4. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 15 项）：noisegate 默认参数与四参数上下界钳制、空对象默认。
   - `effectPresets.test.ts` 类型清单增补 `noisegate`（覆盖 17 类型/45 预设）。
   - `golden.e2e.mjs` E2E-16 新增第 20 步：
     - 移除 Auto-Pan → 真实添加 Noise Gate（菜单索引 16）→ 阈值 -3dB / 启动 5ms / 释放 150ms / 衰减 -60dB → 断言显示 `-3.0 dB`/`5 ms`/`150 ms`/`-60.0 dB`；
     - 关门 Bounce：48k/16bit/双声道/3.5s/minPeak 0.00005/minRms 0.00003/maxPeak 0.95；中段峰值比基线 <0.01（阈值高于 0.6 输入峰值 → 衰减至约 -60dB）；
     - 阈值改 -12dB → 开门 Bounce：golden 含 1kHz±10/minPeak 0.1/minRms 0.1；中段 RMS 比基线 0.9–1.05、峰值比 0.9–1.05；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**99 个测试文件 / 435 项通过**（`effects.test.ts` 15 项、`effectPresets.test.ts` 3 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.58%**（21744/47697）、Branches **77.14%**（5226/6774）、Functions **60.03%**（1092/1819）、Lines **45.58%**（21744/47697）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增噪声门关门/开门双 Bounce）
- `pnpm audit:capabilities`：**169 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 918ms、打开 181ms、命令面板 32ms、静音 134ms、Bounce 1783ms、保存 234ms、内存 686→722MB、交互帧 **64.4fps** avg 15.53ms p95 25ms max 33.3ms longFrames 0、CPU peak 10%、异常日志探针通过
  - 最近六次全量 verify 帧率 60.0 / 61.2 / 58.4 / 61.1 / 62.4 / 64.4fps（5/6 ≥60，均 0 长帧）；仍有波动，BUG-020 保持 in-progress。

## 仍未完成 / 边界（BUG-014 保持 open）

- Noise Gate 只有峰值包络门限（无侧链/频段选择性降噪、无保持 hold/迟滞 hysteresis、无频谱降噪/去嘶声）；Worklet 加载失败时回退旁路。
- Audition 其余效果：变速变调（Pitch/Time stretch）与更完整的批量文件面板；效果参数元数据仍分散在各 UI 面板。
- BUG-014 保持 open；BUG-020 保持 in-progress（最近六次 5/6 ≥60fps，0 长帧）。
