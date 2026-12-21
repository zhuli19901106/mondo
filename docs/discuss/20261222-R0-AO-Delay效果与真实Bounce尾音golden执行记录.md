# R0-AO 效果器架新增 Delay/Echo 效果与真实 Bounce 尾音 golden 执行记录（2026-12-22）

> 承接 BUG-014（效果覆盖不足）。本轮在真实效果链与效果器架 UI 中新增 Delay/Echo 效果（延迟时间/反馈/混合 + dry/wet 反馈网络），新增命令面板入口 `effects:addDelay`，并扩展 E2E-16 用真实回调尾音验证延迟反馈。

## 本阶段切片

1. **Delay 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'delay'`。
   - `normalizeDelayParams`：`delayTime` 0.02–1s（默认 0.25）、`feedback` 0–0.85（默认 0.3，上限防自激）、`mix` 0–1（默认 0.3）；`normalizeEffectParams` 按类型分派。
   - `defaultParams('delay')` 返回默认值。
   - 工厂 `delay.build`：
     - `input` Gain → `dry` Gain（1-mix）→ `output` Gain；
     - `input` → `DelayNode(max 1.5s)` → `wet` Gain（mix）→ `output`；
     - `delay` → `feedback` Gain（feedback）→ `delay` 反馈回路；
     - 复合节点 `{ input, output }`，`delayChains` WeakMap 缓存供 `update()` 实时调参（`setTargetAtTime`）。
   - `dispose` 针对 delay 网络断开 input/output/dry/wet/delay/feedback 全部节点并删除缓存（其他效果保持原路径）。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `DelayPanel`（`.fx-delay`）：延迟时间（显示 ms）、反馈（%）、混合（%）三滑杆。
   - 效果卡标题/副标题：延迟 / Delay / Echo；添加菜单新增“延迟”项（索引 5，保留既有增益/EQ/压缩/反相菜单顺序）。
   - 新增命令 `CMD.EFFECTS_ADD_DELAY = 'effects:addDelay'`（label “Add Delay”，描述/关键词“effect delay echo 效果 延迟”，repeatable，enabled 首轨存在），命令总数 156→157；`pnpm audit:capabilities` 通过（157 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `src/audio/__tests__/effects.test.ts` 新增 1 项（共 4 项）：delay 默认参数与 delayTime/feedback/mix 上下界钳制/空对象默认。
   - `tests/e2e/golden.e2e.mjs` E2E-16 扩展：
     - 测试分段新增 `tail`（1.6–2.6s，源片段 1.5s 结束后）；
     - 移除压缩后通过真实效果器架添加 Delay → 三滑杆设 `0.25 / 0.5 / 0.5` → 断言显示 `250 ms` / `50%` / `50%` → 离线 Bounce；
     - 断言 Bounce 仍为 48k/16bit/双声道/3.5s/1kHz±5/minPeak 0.05/minRms 0.04/maxPeak 0.98，且 `tail.rms > 0.03` 并且 `tail.rms > baseline.tail.rms * 10`（真实反馈尾音，dry 基线尾段近静音），源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 415 项通过**（`effects.test.ts` 4 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.07%**（20987/45548）、Branches **76.51%**（4946/6464）、Functions **59.56%**（1034/1736）、Lines **46.07%**（20987/45548）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Delay 真实效果器架 UI 调参 + Bounce 尾音能量）
- `pnpm audit:capabilities`：**157 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 863ms、打开 198ms、Bounce 2105ms、保存 291ms、内存 672→695MB、交互帧 52.5fps avg 19.06ms p95 32.4ms max 32.5ms longFrames 0、CPU peak 8%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：混响/合唱/镶边/移相/失真/降噪/变速变调/多段动态/母带限制器/预设收藏宏/批处理等。
- Delay 仅单延迟线反馈（无左右独立时间/交叉反馈/高通低通阻尼/Tempo 同步）；效果链无侧链/并行路由。
- BUG-014 保持 open（已新增 Delay 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
