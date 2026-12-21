# R0-AE SF2 多 zone 解析/播放（keyRange、velRange、overridingRootKey）与真实多 zone golden 执行记录（2026-12-22）

> 承接 BUG-019 后续（R0-W 已修真实 SF2 单 zone 解析）。此前每个 preset 只取第一个 instrument zone、第一个 sample，无法表达键区/力度分层。本轮实现多 zone 解析并接入离线 Bounce、实时 LiveInstrumentRuntime 与真实 `.sf2` 黄金测试，全部 20 项 E2E 通过。

## 本阶段切片

1. **SF2 pdta 多 zone 解析（`src/audio/SoundFontLoader.ts`）**
   - `PresetInfo` 增加 `zones?: SoundFontZone[]`（保留 `sampleIndex/rootKey` 为首 zone 兼容字段）。
   - `SoundFontZone` 记录 `sampleIndex/rootKey/keyLow/keyHigh/velLow/velHigh`。
   - 解析 instrument 下全部 ibag zone（不再在找到首个 sampleID 后停止）：
     - oper 43 `keyRange`（amount 低字节=keyLow、高字节=keyHigh，自动按 min/max 归一化）；
     - oper 44 `velRange`（低字节=velLow、高字节=velHigh，同样归一化）；
     - oper 53 `sampleID`、54 `sampleModes`（loop）、58 `overridingRootKey`；
     - 每个 zone 按其 sample 独立解码 AudioBuffer 与 loop 点，分别进入 `samples`；preset 的 `sampleIndex/rootKey` 指向首个 zone。
   - 导出 `selectSf2Zones(preset, pitch, velocity)`：按 pitch/velocity 过滤匹配 zone；旧式无 `zones` 的 mock/数据退化为全键全力度单 zone。

2. **离线播放与实时 runtime 接入**
   - `SoundFontPlayer.triggerNote` 遍历全部匹配 zone 触发（支持力度分层/重叠 zone 同时发声；单 zone 时与原行为一致），rootKey 取 zone.rootKey；循环/包络/清理逻辑沿用。
   - `LiveInstrumentRuntime.buildSf2Voice` 改为按 pitch/velocity 选择首个匹配 zone 的 sample/rootKey，并补齐 loop 点设置；弯音沿用 zone rootKey；无匹配 zone 时回退（不发音并走原逻辑）。多层实时同时发声暂不在本切片范围。

3. **真实 `.sf2` 夹具支持多 zone（`tests/e2e/helpers/sf2.mjs` + `.d.mts`）**
   - `buildSf2` 支持 `preset.zones[]`（每个 zone 独立 sample/shdr、ibag、igen 43/44/53/54/58），旧单 zone 字段保持兼容。
   - `GOLDEN_SF2` 新增 program 4 `Golden Split`：首 zone 高键区 72..127（660Hz/root72），次 zone 低键区 0..71（440Hz/root69）；若仍只取首 zone，A4(69) 会得到约 554Hz 而非 440Hz。
   - `writeGoldenSf2` 生成含 3 个 preset、4 个 sample 的真实 `.sf2`。

4. **测试与真实 E2E**
   - `soundFontLoader.test.ts` 新增 1 项（共 4 项）：多 zone 夹具解析（2 个键区 + 2 个力度层 + overridingRootKey）、`selectSf2Zones` 边界（69/72/127/200 越界、vel 63/64 分层）、`SoundFontPlayer` 按 zone 触发对应 buffer/rootKey rate。
   - `liveInstrumentRuntime.test.ts` 新增 1 项（共 12 项）：实时 `noteOn` 按键区与力度选择 zone buffer/rate，`setConfig` 切换力度层。
   - `tests/e2e/golden.e2e.mjs` E2E-19 扩展：选择器断言 3 个 preset `[0] Golden A 440`/`[2] Golden B 880`/`[4] Golden Split`；新增步骤选择 Golden Split → A4(69) 真实 Bounce 断言 440Hz±5（证明命中低键区而非旧解析的首 zone 554Hz），再切回 Golden B 880 保存断言 `program=2`。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**95 个测试文件 / 404 项通过**（`soundFontLoader` 4 项、`liveInstrumentRuntime` 12 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.26%**（20497/44302）、Branches **76.22%**（4794/6289）、Functions **59.32%**（1008/1699）、Lines **46.26%**（20497/44302）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-19 新增多 zone Golden Split Bounce 440Hz）
- 命令注册未变化：156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量
- 本次性能基线 `MONDO_PERF`：冷启动 883ms、打开 184ms、Bounce 2200ms、保存 230ms、内存 674→698MB、交互帧 53.2fps avg 18.79ms p95 32ms max 32.7ms longFrames 0、CPU peak 7%、异常日志探针通过

## 仍未完成 / 边界

- SF2 stereo linked sample（shdr sampleLink/立体声 sample 左右声道）、modulators（pmod/imod）、全局 zone 与 preset 级 generators 叠加、交叉淡变/包络 generators 尚未实现。
- 真实多 zone 实时演奏的多层叠加（当前取首个匹配 zone）未做。
- 重开工程后 SF2 重新绑定/缺失提示仍待做（`file:<name>` 目前依赖本次会话已载入的 engine cache；未把 SF2 文件随工程持久化/重载）。
- BUG-019 保持 fixed（单 zone → 多 zone key/vel 能力已补，上述扩展列后续）；BUG-020 保持 in-progress。
