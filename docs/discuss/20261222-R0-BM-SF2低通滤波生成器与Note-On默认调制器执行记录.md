# R0-BM SF2 低通滤波生成器（initialFilterFc/Q）与 Note-On 默认调制器执行记录（2026-12-22）

> 承接 R0-BL 显式 pmod/imod 调制器。本轮补齐 SF2 低通滤波链路：解析 igen 8 initialFilterFc（绝对 cents）、igen 9 initialFilterQ（cB），在 `SoundFontPlayer` 与 `LiveInstrumentRuntime` 插入低通 `BiquadFilterNode`；同时接入规范 §8.4.1 / §8.4.2 两条 Note-On 默认调制器（velocity→initialAttenuation 960cB concave、velocity→initialFilterFc -2400c linear），并实现 concave/convex 曲线与 filter cutoff/Q 调制目标（dest 8/9）。夹具与 golden.sf2 增加 program 12 `Golden Filtered`。

## 本阶段改动

1. **调制器纯函数（`src/audio/soundFontModulators.ts`）**
   - 曲线：Type 1 Concave `-(20/96)·log10((1-u)^2)`、Type 2 Convex 为 concave 镜像；Direction 先反向后曲线，Polarity 双极 -1..1；Switch 保持。
   - 目标新增：`8 initialFilterFc`（绝对 cents，结果钳制 1500..13500）、`9 initialFilterQ`（cB，钳制 0..960）。
   - 换算 helper：`sf2FilterCutoffHz(cents)=8.176×2^(cents/1200)`；`sf2FilterQ(cB)=clamp(10^(cB/200), 0.0001, 30)`（近似映射，非精确声学曲线）。
   - `SF2_DEFAULT_MODULATORS`：默认 Note-On 调制器 `0x0502 → 48 amount 960`、`0x0102 → 8 amount -2400`。
   - `mergeSoundFontModulators(presetMods, zoneMods)`：简化 §9.5.1 —— 默认项先入列；preset 同 identity（src/dest/amtSrc）叠加 amount；instrument zone 同 identity 替换（可取消/覆盖默认），其余追加。
   - 明确边界：CC7/CC10/CC11、通道压力、弯音、LFO/vibrato 等其他默认调制器未接入；链接调制器与其他目标仍 ignored/unsupported。

2. **解析与滤波回放（`SoundFontLoader.ts`）**
   - `SoundFontZone.filterFcCents/filterQCb`（igen 8/9，clamp 1500..13500 / 0..960）；`PresetInfo` 同步首 zone 值。
   - `SoundFontPlayer.triggerNote`：每 zone 用 `mergeSoundFontModulators(presetMods, zoneMods)` 求值（base 含 attenuation/pan/filterFc/filterQ）。
   - 若调制后 `filterFcCents < 13400` 或 `filterQCb > 0`，创建低通 `BiquadFilterNode`：`frequency = min(sampleRate×0.49, sf2FilterCutoffHz(cents))`、`Q = sf2FilterQ(cB)`；链路 `source → filter → gain → panner? → dest`；`src.onended` 一并断开 filter。
   - 默认 cutoff 13500 + velocity 127 时无 filter 调制且 Q=0 → 走 bypass，不创建滤波节点。

3. **实时 runtime（`LiveInstrumentRuntime.ts`）**
   - `buildSf2Voice` 每层同样合并默认/显式调制器并创建低通 filter（`source → filter → gain` 或 `source → gain`）；layers 增加 `filter`，cleanup 时断开；pitchOffset/setBend 逻辑保持。

4. **夹具与测试**
   - `tests/e2e/helpers/sf2.mjs` / `sf2.d.mts`：preset/zone 支持 `filterFcCents`（igen 8）/`filterQCb`（igen 9）；`GOLDEN_SF2` 增加 program 12 `Golden Filtered`（440Hz、filterFcCents=7000、filterQCb=0）。
   - `soundFontModulators.test.ts` 增至 **3 项**：concave/convex 曲线断言；dest 8/9 filter 调制与 unsupported dest 6；默认调制器合并（preset 叠加/zone 替换/vel127 行为）。
   - `soundFontLoader.test.ts` 增至 **8 项**：fake context 新增 `createBiquadFilter` 与 `sampleRate`；R0-W/R0-BL 测试计入默认 velocity→attenuation 与默认 filter cutoff；新增 test 验证 igen 8/9 解析、velocity 100 下 cutoff 7000-2400×(1-100/127)≈6489.8c、Q=10^(120/200)、source→filter→gain 连接及 onended 清理；velocity 127 默认 bypass 断言 `createdFilters=0`。
   - `liveInstrumentRuntime.test.ts`（14 项）：R0-BL 测试扩展 filterFc/Q 断言（lowpass、cutoff/Q、默认+显式衰减增益）。
   - `golden.e2e.mjs` E2E-19：预置选择器断言 7 个 preset（含 `[12] Golden Filtered`）；选中后真实 Bounce：整体 RMS 相对 program 0 基线位于 0.15–0.85（低通明显衰减 440Hz 基频能量）、左声道主频仍 440Hz±8；重启重开后选择器恢复 7 个 preset。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**102 个测试文件 / 451 项通过**（`soundFontModulators.test.ts` 3、`soundFontLoader.test.ts` 8、`liveInstrumentRuntime.test.ts` 14）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.2%**（22495/48684）、Branches **77.27%**（5460/7066）、Functions **60.66%**（1129/1861）、Lines **46.2%**（22495/48684）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **21 项全部通过**（9 smoke + 11 golden WAV + 1 性能基线；E2E-19 含 Golden Modulated 与 Golden Filtered 真实 Bounce 断言）
- `pnpm audit:capabilities`：**169 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**

## 仍未完成 / 边界

- SF2 低通滤波目前为 2 阶 Biquad 近似，Q 为 `10^(cB/200)` 近似映射，未实现规范滤波器 passband/resonance 的精确增益/相位与调制包络/LFO（ModEnv/ModLFO/VibLFO）。
- 默认调制器仅接入 Note-On velocity→attenuation 与 velocity→initialFilterFc；CC7/CC10/CC11、通道压力、弯音、振动等未接入；linked modulators 未实现。
- preset 级 generator 叠加（pgen 除 instrument 外参数）与交叉淡变仍待 R6.3；真实多音色听感/硬件人工验收待 R6.5/BUG-008。
- BUG-019 保持 fixed；后续 SF2 LFO/包络调制与真实采样库回归按 R6.3 继续。
- 按 2026-12-22 决定：常规切片记录不携带性能基线或 BUG-020 帧率结论。
