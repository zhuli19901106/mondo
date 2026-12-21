# R0-AV 效果器架新增 Limiter 限制器效果与真实 Bounce 天花板 golden 执行记录（2026-12-22）

> 承接 R0-AU / BUG-014。本轮新增 Limiter 软限制器效果（WaveShaper tanh 天花板曲线 + dry/wet 混合），提供命令面板入口 `effects:addLimiter`，扩展 E2E-16 用真实 Bounce 峰值/能量验证 -12 dB 天花板约束与增益衰减。

## 本阶段切片

1. **Limiter 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'limiter'`。
   - `normalizeLimiterParams`：`ceiling` -36–0 dBFS（默认 -6）、`mix` 0–1（默认 1）；`normalizeEffectParams` 分派；`defaultParams('limiter') = { ceiling: -6, mix: 1 }`。
   - `buildLimiterCurve(ceilingDb)`：2049 点查找表，`ceiling = 10^(dB/20)`，`y = ceiling · tanh(x / ceiling)`，输出渐近不超过 ceiling。
   - 工厂 `limiter.build`：`input → dry(1-mix) → output`、`input → WaveShaper(oversample 2x) → wet(mix) → output`；`limiterChains` WeakMap 缓存 `{ input, output, dry, wet, shaper, ceiling }`。
   - `update`：ceiling 变化 >0.001 时重建曲线，dry/wet 用 `setTargetAtTime` 实时调参。
   - `dispose`：断开 limiter 网络全部 5 个节点并清理缓存。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `LimiterPanel`（`.fx-limiter`）：天花板（-36–0 dB，显示 `-12.0 dB`）、混合（%）两滑杆。
   - 效果卡标题“限制器 / Limiter”；添加菜单追加“限制器”项（索引 12，既有顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_LIMITER = 'effects:addLimiter'`（label “Add Limiter”，描述/关键词 effect limiter ceiling 限制器 效果，repeatable，首轨存在启用）；命令总数 163→164；`pnpm audit:capabilities` 通过（164 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 11 项）：limiter 默认参数与 ceiling/mix 上下界钳制、空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - 移相步骤后移除 Phaser（卡片数归零）；真实添加 Limiter（菜单索引 12）→ 天花板 -12 dB / 混合 100% → 断言显示 `-12.0 dB` / `100%`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/minPeak 0.05/minRms 0.05/maxPeak 0.95；
     - 效果链位于声像之前：以基线峰值/0.6 推导声道 pan 增益（实测基线 peak 0.4242 → panGain≈0.707），-12 dB 线性天花板 0.2512 折算声道天花板约 0.1776；断言 Bounce 中段峰值 ≤ 声道天花板×1.01 且 > 声道天花板×0.85（实测 0.1746）；
     - 峰值相对基线比 0.34–0.48（实测约 0.412）、RMS 相对基线比 0.42–0.56（实测约 0.498）；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 422 项通过**（`effects.test.ts` 11 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.5%**（21157/46489）、Branches **76.81%**（5029/6547）、Functions **59.47%**（1055/1774）、Lines **45.5%**（21157/46489）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Limiter 真实 UI 调参 + Bounce 天花板断言）
- `pnpm audit:capabilities`：**164 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 911ms、打开 190ms、命令面板 36ms、静音 139ms、Bounce 2045ms、保存 249ms、内存 674→700MB、交互帧 52.9fps avg 18.9ms p95 32.1ms max 32.5ms longFrames 0、CPU peak 11%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：降噪（Noise Gate）/变速变调/多段动态/预设收藏宏/批处理等。
- Limiter 为无状态软削波天花板（无查找前瞻/释放包络/自动增益/真峰值 oversampling 测量/立体声链接）；主输出母带限制器与真实峰值检测待补。
- BUG-014 保持 open（已新增 Delay + Filter + Reverb + Distortion + Chorus + Flanger + Phaser + Limiter 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
