# R0-AY 多段动态 Multiband 效果、真实 Bounce 中频压制 golden 与首次全量 verify 60fps 执行记录（2026-12-22）

> 承接 R0-AX / BUG-014 / BUG-020。本轮新增 Multiband Dynamics 多段动态效果（低/中/高三段分频 + 每段独立 DynamicsCompressor 后求和），补充 3 个预设（共 15 类型/39 预设），扩展 E2E-16 用真实 Bounce 验证仅中频带 1kHz 被强压缩后的能量/峰值/频率；本次全量 verify 的性能基线首次实测 **60.0fps**（avg 16.66ms / 0 长帧）。

## 本阶段切片

1. **Multiband 效果 DSP 与参数归一化（`src/audio/effects/index.ts` + `src/audio/Clip.ts`）**
   - `EffectType` / `EffectInstance.type` 增加 `'multiband'`。
   - `normalizeMultibandParams`：`lowThreshold` / `midThreshold` / `highThreshold` -60–0 dB（默认 -24）、`ratio` 1–20（默认 4）；`normalizeEffectParams` 分派；`defaultParams('multiband')`。
   - 工厂 `multiband.build`：
     - 三分频：低 `lowpass 250Hz Q0.707`；中 `highpass 250Hz → lowpass 4000Hz`；高 `highpass 4000Hz`；
     - 每段独立 `DynamicsCompressorNode`（threshold 对应频段阈值、knee 6、ratio=ratio、attack 0.003、release 0.25），三段输出汇入 output；
     - `multibandChains` WeakMap 缓存 `{ input, output, filters[4], compressors[3] }`。
   - `update`：三段 threshold 与 ratio 用 `setTargetAtTime` 实时调参。
   - `dispose`：断开 input/output、4 个 filter、3 个 compressor 共 9 节点并清理缓存。

2. **预设与命令入口（`presets.ts`、`cmd ids/registry`）**
   - 新增 multiband 预设 3 项：`gentle`（轻多段 -18/-18/-18 3:1）、`broadcast`（广播控制 -24/-30/-24 6:1）、`midfocus`（中频压制 0/-60/0 20:1）；预设总计 15 类型 / 39 项。
   - 新增命令 `CMD.EFFECTS_ADD_MULTIBAND = 'effects:addMultiband'`（Add Multiband，keywords effect multiband compressor 多段 动态 效果，repeatable）；命令总数 165→166；`pnpm audit:capabilities` 通过（166 命令 / 14 分类 / 29 AI 工具 / 0 未注册）。

3. **效果器架 UI（`EffectRack.tsx`）**
   - 新增 `MultibandPanel`（`.fx-multiband`）四滑杆：低频阈值（dB）、中频阈值（dB）、高频阈值（dB）、压缩比（`:1`）。
   - 效果卡标题“多段动态 / Multiband”；添加菜单追加“多段动态”项（索引 14，既有顺序不变）。

4. **测试与真实 golden**
   - `effects.test.ts` 新增 1 项（共 13 项）：multiband 默认参数与 thresholds/ratio 上下界钳制、空对象默认。
   - `effectPresets.test.ts` 的 `ALL_TYPES` 增补 `multiband`（仍 3 项，覆盖 15 类型/39 预设归一化与匹配）。
   - `golden.e2e.mjs` E2E-16 新增第 16 步：
     - 移除 Delay 预设卡（卡片数归零）；真实添加 Multiband（菜单索引 14）→ 低频 0dB / 中频 -60dB / 高频 0dB / 压缩比 20 → 断言显示 `0.0 dB` / `-60.0 dB` / `0.0 dB` / `20.0:1`；
     - 离线 Bounce 断言 48k/16bit/双声道/3.5s/主频 1kHz±10（实测 1000.07Hz）/minPeak 0.03/minRms 0.003/maxPeak 0.95；
     - 仅 1kHz 所在中频带被 -60dB/20:1 强压缩：中段 RMS 比基线 0.01–0.08（实测约 0.023，整体 RMS 0.0061、中段 RMS 0.0068），中段峰值比基线 <0.2（实测约 0.102）；源 WAV 未改写。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**97 个测试文件 / 427 项通过**（`effects.test.ts` 13 项、`effectPresets.test.ts` 3 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **45.5%**（21351/46917）、Branches **76.99%**（5083/6602）、Functions **59.54%**（1064/1787）、Lines **45.5%**（21351/46917）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-16 新增 Multiband 真实 UI 调参 + Bounce 中频压制断言）
- `pnpm audit:capabilities`：**166 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**
- 本次性能基线 `MONDO_PERF`：冷启动 844ms、打开 282ms、命令面板 30ms、静音 142ms、Bounce 2485ms、保存 252ms、内存 676→701MB、交互帧 **60.0fps** avg 16.66ms p95 29.1ms max 29.2ms longFrames 0、CPU peak 9%、异常日志探针通过
  - 说明：这是全量 verify 首次实测 60.0fps；此前多次全量 verify 在 50–55fps 波动，仍可能因机器负载回落；BUG-020 保持 in-progress，继续观察重复性与慢机器/长时运行。

## 仍未完成 / 边界（BUG-014 保持 open）

- Multiband 为固定分频点（250Hz/4kHz）三段动态，无分频点/斜率可调、无各段独立 ratio/knee/attack/release、无独听/旁路/增益补偿、无联动总线压缩。
- Audition 其余效果：降噪（Noise Gate）/变速变调/批处理；用户自定义预设/收藏/导入导出仍缺。
- BUG-014 保持 open；BUG-020 保持 in-progress（本次全量 60.0fps，0 长帧）。
