# R0-AR 效果器架新增 Distortion 失真效果、真实 Bounce 波峰因数 golden 与效果器架高度修正（2026-12-22）

> 承接 R0-AQ / BUG-014。本轮新增 Distortion 失真效果（WaveShaperNode + tanh 软削波曲线 + dry/wet + 输出电平），提供命令面板入口 `effects:addDistortion`，扩展 E2E-16 用真实 Bounce 波形波峰因数验证高驱动失真；同时修复效果器架添加菜单项增多后弹出层被菜单栏遮挡的布局问题。

## 本阶段切片

1. **Distortion 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'distortion'`。
   - `normalizeDistortionParams`：`drive` 0.1–50（默认 10）、`mix` 0–1（默认 1）、`level` 0–1（默认 0.5）；`normalizeEffectParams` 分派；`defaultParams('distortion') = { drive: 10, mix: 1, level: 0.5 }`。
   - `buildDistortionCurve(drive)`：2049 点查找表，`y = tanh(drive·x) / tanh(drive)`，drive 0.1 时近似线性、drive 50 时接近方波。
   - 工厂 `distortion.build`：`input → dry(1-mix) → output`、`input → WaveShaper(oversample '2x') → wet(mix) → output`，`output.gain = level`；`distortionChains` WeakMap 缓存 `{ input, output, dry, wet, shaper, drive }`。
   - `update`：drive 变化 >0.001 时重建曲线赋给 `shaper.curve`，dry/wet/output 用 `setTargetAtTime` 实时调参。
   - `dispose`：断开失真网络全部 5 个节点（input/output/dry/wet/shaper）并删除缓存；reverb / distortion / delay 三个复合网络分支按序清理。

2. **效果器架 UI、布局修正与命令入口（`EffectRack.tsx`、`styles/index.css`、`cmd ids/registry`）**
   - 新增 `DistortionPanel`（`.fx-distortion`）：驱动（0.1–50，显示 `x20.0`）、混合（%）、输出（%）三滑杆。
   - 效果卡标题“失真 / Distortion”；添加菜单追加“失真”项（索引 8）。
   - 修正 `.effect-rack` 高度为 `calc(100vh - 64px)`：此前高度随内容收缩，9 个菜单项使向上弹出的 `.add-menu` 顶部伸入菜单栏（z-index 60 > 50）导致首行按钮被拦截；固定抽屉全高后菜单始终位于抽屉内。
   - 新增命令 `CMD.EFFECTS_ADD_DISTORTION = 'effects:addDistortion'`（label “Add Distortion”，描述/关键词 effect distortion drive 失真 效果，repeatable，首轨存在启用）；命令总数 159→160；`pnpm audit:capabilities` 通过（160 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 7 项）：distortion 默认参数与 drive/mix/level 上下界钳制、空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - Reverb 步骤后移除混响（卡片数归零）；真实添加 Distortion（菜单索引 8）→ 驱动 20 / 混合 100% / 输出 50% → 断言显示 `x20.0` / `100%` / `50%`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/主频 1kHz±10/minPeak 0.1/minRms 0.1/maxPeak 0.95；
     - 波峰因数（`mid.rms / mid.peak`）：基线正弦 0.65–0.76，失真后 0.9–1.0（近方波）；
     - `mid.rms` 相对基线比 1.05–1.3（驱动 20/输出 50% 理论约 1.17）；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 418 项通过**（`effects.test.ts` 7 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.87%**（21062/45910）、Branches **76.63%**（4979/6497）、Functions **59.49%**（1043/1753）、Lines **45.87%**（21062/45910）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Distortion 真实 UI 调参 + Bounce 波峰因数/能量断言）
- `pnpm audit:capabilities`：**160 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 891ms、打开 182ms、命令面板 49ms、静音 95ms、Bounce 1987ms、保存 239ms、内存 671→696MB、交互帧 51.9fps avg 19.26ms p95 31.5ms max 31.5ms longFrames 0、CPU peak 7%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：合唱/镶边/移相/降噪/变速变调/多段动态/母带限制器/预设收藏宏/批处理等。
- Distortion 仅 tanh 软削波（无 hard clip/foldback/bitcrush 模式、无前级/后级 EQ、无过采样倍率选项、无预设）；无频谱/谐波分析 UI。
- BUG-014 保持 open（已新增 Delay + Filter + Reverb + Distortion 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
