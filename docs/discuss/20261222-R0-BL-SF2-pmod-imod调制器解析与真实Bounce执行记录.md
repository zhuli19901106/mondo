# R0-BL SF2 pmod/imod 显式调制器解析与真实 Bounce 执行记录（2026-12-22）

> 承接 R0-BH 静态 generator（igen 48 衰减 / igen 17 声像）。本轮补齐 SF2 显式调制器：解析 `pmod`（preset zone）与 `imod`（instrument zone）记录，按 Note-On Velocity / Key Number 源求值并应用到衰减、声像与音高；离线 `SoundFontPlayer` 与实时 `LiveInstrumentRuntime` 同步生效。夹具与 golden.sf2 新增 `Golden Modulated` program 10，用真实 Bounce 验证 pmod（velocity→pan）与 imod（velocity→initialAttenuation）叠加。

## 本阶段改动

1. **调制器求值纯函数（`src/audio/soundFontModulators.ts` 新增）**
   - `SoundFontModulator { src, dest, amount, amtSrc, transform }`。
   - 源解析（SF2 16-bit 位域）：index（bits 0..6）、CC flag（bit 7）、Direction（bit 8，反向 max→min）、Polarity（bit 9，双极）、Type（bits 10..15，支持 0 线性与 3 开关）。
   - `evaluateSoundFontModulatorSource(raw, { velocity, key })`：支持 general index 2 Velocity、3 Key Number；amtSrc=0 表示无第二源（固定 1）；CC 源、未知 index、concave/convex 曲线返回 null 并由调用方忽略。
   - `applySoundFontModulators(mods, input, base)`：Transform 0 线性 / 2 绝对值；支持目标：
     - 48 initialAttenuation（cB，叠加基础 attenuation 后钳制 0..1440）；
     - 17 pan（-500..500）；
     - 14 coarseTune（semitones，±48）；
     - 13 fineTune（cents，±1200）。
     - 高位链接 dest（`0x8000`）、不支持的 dest、无效源计入 ignored，并记录 `unsupportedDestinations`。
   - 明确边界：未实现 SF2 规范隐式默认调制器（如 velocity→initialFilterFc/resonance）、MIDI CC/Channel Pressure/ Pitch Wheel 实时源、链接调制器与其他目标；不宣称完整 SF2 调制器实现。

2. **SF2 解析器（`src/audio/SoundFontLoader.ts`）**
   - `SoundFontZone.modulators?: SoundFontModulator[]`（imod）；`PresetInfo.modulators?: SoundFontModulator[]`（pmod）。
   - pbag/ibag 读取 `modNdx`；`pmod`/`imod` 可选解析（缺省为空），按 10 字节记录读取，排除末尾全 0 终止记录。
   - pmod 范围 `[bag.modNdx, nextBag.modNdx)`（末 bag 到全部记录末尾）汇总为该 preset 的 `modulators`；imod 同理按 instrument zone 收集；instrument 全局 zone（无 sampleID）的 imod 调制器叠加到该 instrument 全部 zone。
   - `SoundFontPlayer.triggerNote`：每 zone 合并 `[...preset.modulators, ...zone.modulators]` 求值；使用调制后 attenuation 计算增益，pan 决定 StereoPanner，coarse/fine 调制加入 `playbackRate` 的 semitone 偏移。

3. **实时 runtime（`src/audio/LiveInstrumentRuntime.ts`）**
   - `buildSf2Voice` 每层同样应用 preset + zone 调制器，得到 attenuation/pan/pitchOffset；层结构增加 `pitchOffset`，初始 playbackRate、`setBend` 均计入该偏移，声部计数/释放/清理逻辑不变。

4. **夹具与测试**
   - `tests/e2e/helpers/sf2.mjs` / `sf2.d.mts`：`buildSf2` 支持 preset `modulators`（pmod）与 zone `modulators`（imod）；生成 pmod/imod 记录并正确写 pbag/ibag `modNdx` 与终止记录；`GOLDEN_SF2` 增加 program 10 `Golden Modulated`：preset pmod velocity→pan amount 500，zone imod velocity→initialAttenuation amount 100。
   - 新增 `src/audio/__tests__/soundFontModulators.test.ts` **2 项**：源曲线/方向/双极/开关/CC 拒绝；目标应用/amtSrc 缩放/忽略计数/钳制/空调制器不变。
   - `soundFontLoader.test.ts` 增至 **7 项**：真实夹具解析 pmod/imod 到 preset/zone，触发 velocity 100 + key 69 后校验 pan、coarse+fine 音高、attenuation 后增益与连线。
   - `liveInstrumentRuntime.test.ts` 增至 **14 项**：实时 SF2 调制器验证 playbackRate 音高偏移、pan、衰减增益与弯音叠加偏移。
   - `golden.e2e.mjs` E2E-19：预置选择器断言 6 个 preset（含 `[10] Golden Modulated`）；选中后真实离线 Bounce 断言右声道 RMS > 左声道 ×3、右声道 440Hz±8、整体 RMS 相对 program 0 基线约等于 `10^(-(100×100/127)/200)`（±25%）。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**102 个测试文件 / 449 项通过**（`soundFontModulators.test.ts` 2、`soundFontLoader.test.ts` 7、`liveInstrumentRuntime.test.ts` 14）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.08%**（22375/48553）、Branches **77.21%**（5421/7021）、Functions **60.49%**（1121/1853）、Lines **46.08%**（22375/48553）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **21 项全部通过**（9 smoke + 11 golden WAV + 1 性能基线；E2E-19 含 Golden Modulated 真实 Bounce 断言）
- `pnpm audit:capabilities`：**169 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**

## 仍未完成 / 边界

- SF2 隐式默认调制器（velocity→initialFilterFc、initialFilterQ/resonance 等）与 lowpass filter generator (8/9) 尚未实现；未来需要先补 initialFilterFc/Q 生成器与滤波节点，再接入默认调制器。
- MIDI CC/通道压力/弯音/力度等实时调制源、`sfModDestOper` 链接调制器、concave/convex 曲线、其他目标 generator（如 envelope、filter cutoff）暂不应用（解析保留/按忽略处理）。
- preset 级 generator 叠加（pgen 除 instrument 外的参数）、交叉淡变与真实硬件多音色听感仍待 R6.3/R6.5。
- BUG-019 保持 fixed（原始加载/解析/多 zone/立体声/静态 generator/显式 pmod+imod 均已回归）；后续 SF2 调制器与滤波扩展按 R6.3 继续。
- 按 2026-12-22 决定：常规切片记录不携带性能基线或 BUG-020 帧率结论。
