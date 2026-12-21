# R0-BQ SF2 ModEnv / ModLFO / VibLFO 与 CC/通道压力默认调制器执行记录（2026-12-22）

> 承接 BUG-019 / R6.3 SF2 播放：在 R0-BM 低通滤波与 Note-On velocity 默认调制器基础上，补齐 SF2 调制源（ModLFO / VibLFO / ModEnv）与经典默认调制器（CC1 / CC7 / CC10 / CC11 / 通道压力），并接入实时 InputRouter / MidiInput 控制器状态；新增真实 Electron golden 断言 ModEnv 关闭低通包络生效。

## 本阶段改动

1. **SF2 解析（`src/audio/SoundFontLoader.ts`）**
   - 解析 instrument zone igen：5 modLfoToPitch、10 modLfoToFilterFc、21 delayModLfo、22 freqModLfo；6 vibLfoToPitch、23 delayVibLfo、24 freqVibLfo；7 modEnvToPitch、11 modEnvToFilterFc、25 delayModEnv、26 attackModEnv、27 holdModEnv、28 decayModEnv、29 sustainModEnv、30 releaseModEnv。
   - 新增 `SoundFontLfoParams`（delaySec / freqHz / toPitchCents / toFilterFcCents）与 `SoundFontModEnvParams`（delay/attack/hold/decay/release 秒 + sustain 0..1 + toPitch/toFilterFc cents）；挂到 `SoundFontZone.modLfo / vibLfo / modEnv`。
   - timecents 用 `sf2TimecentsToSeconds` 转换，绝对 cents 用 `sf2AbsoluteCentsToHz` 转换。

2. **ModEnv 包络纯函数（新建 `src/audio/sf2Envelope.ts`）**
   - `modEnvelopeValueAt(env, t, noteDurationSec)`：delay（0）→ attack（0→1）→ hold（1）→ decay（1→sustain）→ sustain，note-off 后按 release 从当前值线性衰减到 0。
   - `buildModEnvelopeCurve(env, noteDurationSec, points)`：生成离线 ConstantSource 曲线采样（末值强制 0）。

3. **调制器求值扩展（`src/audio/soundFontModulators.ts`）**
   - `SoundFontModulationInput` 新增 `cc`（CC 号 → 0..127）与 `channelPressure`。
   - 源支持通用 MIDI CC（bit7 置位 + index）与通道压力（general index 13）；Direction/Polarity/Linear/Concave/Convex/Switch 与 amtSrc/Transform 沿用 R0-BL/BM。
   - 目标新增 dest 6 `vibLfoToPitch`，结果新增 `vibLfoToPitchCents`。
   - `SF2_DEFAULT_MODULATORS` 扩至 7 项：velocity→attenuation 960cB、velocity→filterFc -2400c、channel pressure→vibLfoToPitch 50c、CC1→vibLfoToPitch 50c、CC7→attenuation 960cB、CC10→pan 500、CC11→attenuation 960cB。缺少对应 CC/通道压力输入时求值返回 null 并忽略，不改变无控制器输入的离线 Bounce。
   - 新增 `sf2TimecentsToSeconds` / `sf2AbsoluteCentsToHz`；弯音 §8.4.10 继续由 `LiveInstrumentRuntime` 的 ±2 半音弯音路径实现（不重复放入调制器列表）；CC91/CC93 发送目标暂不支持。

4. **离线播放与实时 runtime（`SoundFontLoader.ts` / `LiveInstrumentRuntime.ts`）**
   - `SoundFontPlayer.triggerNote`：ModLFO/VibLFO 建 Oscillator→depth Gain→`src.detune` / `filter.detune`（含 delay）；ModEnv 建 ConstantSource + `setValueCurveAtTime` 输出曲线→depth Gain→detune；受 LFO/ModEnv 调制时低通不 bypass；`src.onended` 停止并断开全部调制节点。
   - `LiveInstrumentRuntime.buildSf2Voice`：实时 ModLFO/VibLFO（含 delay 前 0 深度）与 ModEnv 实时 ADSR ramp；noteOff/release 取消并保持模块包络后按 release 归零，释放/清理停止全部 Oscillator/ConstantSource 并断开 depth Gain；新增层字段 `lfoOscs/modEnvSource/releaseSec/modGains`。
   - `LiveInstrumentRuntime` 新增 `setController(cc, value)` 与 `setChannelPressure(value)`，将实时 CC/通道压力传入 SF2 调制器求值（控制器状态在 prepare/setConfig 保留，dispose 清空）。
   - `InputRouter.handleControlChange` 转发 CC 给 runtime、新增 `setChannelPressure`；`MidiInputService` aftertouch 路由转发通道压力。全局 CC/压力状态不按通道分离，MPE 成员压力仍仅监控。

5. **夹具、golden 与测试**
   - `tests/e2e/helpers/sf2.mjs` / `sf2.d.mts`：`Sf2ZoneSpec`/`Sf2PresetSpec` 与 buildSf2 支持 ModLFO/VibLFO/ModEnv 字段及 igen 5/6/7/10/11/21–30；`GOLDEN_SF2` 新增 program 14 `Golden ModEnv`（440Hz、filterFc 8000c、Q 0、ModEnv→filterFc -6000c、attack 0.25s、sustain 1.0）。
   - `tests/e2e/golden.e2e.mjs` E2E-19：选择器断言 8 个 preset（新增 `[14] Golden ModEnv`）；选择 Golden ModEnv 真实 Bounce 断言 early（0.02–0.08s）RMS > late（0.6–0.95s）RMS×3 且 late>0；重启重开恢复 8 个 preset。E2E 总数仍 23 项（9 smoke + 13 golden + 1 perf）。
   - 单测：新增 `sf2Envelope.test.ts` 2 项；扩展 `soundFontModulators.test.ts`（CC/通道压力源、dest 6、默认调制器列表与 CC 输入结果，共 3 项）；扩展 `soundFontLoader.test.ts`（igens 解析、LFO/ModEnv 节点调度与清理、dest 6 叠加，共 9 项）；扩展 `liveInstrumentRuntime.test.ts`（实时 LFO/ModEnv 调度、CC1/通道压力默认调制器，共 15 项）。

## 验证结果（2026-12-22）

- `pnpm verify`：通过（`EXIT=0`）
  - `pnpm typecheck`：通过
  - `pnpm test`：**106 个测试文件 / 466 项通过**（`sf2Envelope.test.ts` 2 项；`soundFontLoader.test.ts` 9 项；`liveInstrumentRuntime.test.ts` 15 项；`soundFontModulators.test.ts` 3 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.55%**（23324/50097）、Branches **77.34%**（5699/7368）、Functions **61.5%**（1179/1917）、Lines **46.55%**（23324/50097）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **23 项全部通过**（9 smoke + 13 golden WAV + 1 性能基线；E2E-19 现覆盖 8 个 SF2 预设与 Golden ModEnv 真实 Bounce）
- `pnpm audit:capabilities`：**171 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 200（171+29）**

## 仍未完成 / 边界

- SF2 其余默认/显式调制器：CC91 reverb send、CC93 chorus send、其余目标 generator（filter envelope / LFO / volume 等）、linked modulators、preset 级 generator 叠加、Biquad Q 精确映射仍待后续 R6.3。
- 离线 Bounce 的 `MidiNote` 不含 CC/通道压力，因此离线仅 velocity/key 源生效；实时演奏台通过 InputRouter/MidiInput 注入 CC/通道压力，但为全局通道状态，未实现每通道独立 CC/压力与弯音范围 RPN。
- 真实 USB MIDI 键盘/控制器/MPE 硬件人工验收仍未完成（BUG-008）；按既定口径本记录不携带性能基线/帧率结论。
