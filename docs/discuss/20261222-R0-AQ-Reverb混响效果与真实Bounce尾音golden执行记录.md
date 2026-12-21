# R0-AQ 效果器架新增 Convolver 混响效果、真实 Bounce 混响尾音 golden 与 E2E 收尾加固（2026-12-22）

> 承接 R0-AP / BUG-014。本轮新增 Reverb 混响效果（确定性冲激响应 + ConvolverNode + dry/wet 混合），提供命令面板入口 `effects:addReverb`，扩展 E2E-16 用真实 Bounce 尾音验证卷积混响；同时修复全量 verify 中暴露的 `mondo.close()` 跨重启 Provenance localStorage 偶发丢失问题。

## 本阶段切片

1. **Reverb 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'reverb'`。
   - `normalizeReverbParams`：`decay` 0.2–5s（默认 1.8）、`mix` 0–1（默认 0.25）；`normalizeEffectParams` 分派；`defaultParams('reverb') = { decay: 1.8, mix: 0.25 }`。
   - `buildReverbImpulse(ctx, decaySec)`：确定性 LCG 双声道噪声（种子 `0x1234567` / `0x89abcdef`）× `(1-t)^2.2 × 0.6` 指数衰减包络，长度 `sampleRate × decaySec`。
   - 工厂 `reverb.build`：`input → dry(1-mix) → output`、`input → ConvolverNode → wet(mix) → output`；`reverbChains` WeakMap 缓存 `{ input, output, dry, wet, convolver, decay }`。
   - `update`：decay 变化 >0.001 时重建冲激 buffer 赋给 convolver，`dry/wet` 用 `setTargetAtTime` 实时调参。
   - `dispose`：断开 reverb 网络全部 5 个节点并删除缓存；既有 delay 网络分支改为 `else if` 保持原清理路径。

2. **效果器架 UI 与命令入口（`EffectRack.tsx`、`cmd ids/registry`）**
   - 新增 `ReverbPanel`（`.fx-reverb`）：衰减时间滑杆（0.2–5s，step 0.1，显示 `1.8 s`）、混合滑杆（0–1，step 0.01，显示百分比）。
   - 效果卡标题“混响 / Reverb”；添加菜单追加“混响”项（索引 7，既有增益/EQ/压缩/反相/延迟/滤波顺序不变）。
   - 新增命令 `CMD.EFFECTS_ADD_REVERB = 'effects:addReverb'`（label “Add Reverb”，描述/关键词 effect reverb 混响 效果，repeatable，首轨存在启用）；命令总数 158→159；`pnpm audit:capabilities` 通过（159 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 6 项）：reverb 默认参数与 decay/mix 上下界钳制、空对象默认。
   - `golden.e2e.mjs` E2E-16 扩展：
     - Filter 步骤后移除滤波（卡片数归零）；
     - 真实添加 Reverb（菜单索引 7）→ 衰减 1.2s / 混合 50% → 断言显示 `1.2 s` / `50%`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/minPeak 0.02/minRms 0.01/maxPeak 0.95（卷积改变频谱故不约束主频）；
     - `tail.rms > 0.01` 且 `> baseline.tail.rms × 5`（源片段 1.5s 结束后卷积尾音延续至 1.6–2.6s）；源 WAV 未改写。

4. **E2E 收尾加固（`tests/e2e/helpers/mondo-app.mjs`）**
   - 全量 verify 曾出现 smoke.e2e Provenance 重启用例（19/20）失败：`app.exit(0)` 前虽两次 `flushStorageData`，仍偶发丢 localStorage。
   - `mondo.close()` 改为：先 flushStorageData → `win.destroy()` 全部窗口（跳过脏工程原生关闭确认弹窗）→ 120ms 后再次 flush 并 `electronApp.quit()` 走正常退出让 Chromium 落盘 → 等待 Playwright `app.close()`（3s 上限）→ 最后 `electronApp.exit(0)` 兜底（1s 上限）防进程残留。
   - 单测滤波验证 Provenance 用例连续 3 次通过；随后全量 verify 20/20 通过。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**96 个测试文件 / 417 项通过**（`effects.test.ts` 6 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.95%**（21039/45778）、Branches **76.59%**（4968/6486）、Functions **59.53%**（1040/1747）、Lines **45.95%**（21039/45778）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Reverb 真实 UI 调参 + Bounce 卷积尾音）
- `pnpm audit:capabilities`：**159 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 861ms、打开 174ms、Bounce 1684ms、保存 251ms、内存 673→698MB、交互帧 53.6fps avg 18.67ms p95 31.6ms max 31.8ms longFrames 0、CPU peak 8%、异常日志探针通过

## 仍未完成 / 边界（BUG-014 保持 open）

- Audition 效果分类仍大量未实现：合唱/镶边/移相/失真/降噪/变速变调/多段动态/母带限制器/预设收藏宏/批处理等。
- Reverb 为确定性合成 IR 卷积（无预延迟/阻尼/高低通/Early-Late 参数分离、无真实 IR 导入与预设）；全局混响总线仍为独立菜单路径。
- BUG-014 保持 open（已新增 Delay + Filter + Reverb 实装与真实产物回归）；BUG-020 保持 in-progress（约 50–55fps，0 长帧）。
