# R0-AG SF2 stereo linked sample 解析/播放与真实双声道 golden 执行记录（2026-12-22）

> 承接 R0-AF。SF2 真实音色常见 stereo linked sample：shdr 左右声道各一条记录（sampleType 4=left / 2=right，sampleLink 互指），各自指向自己的 PCM 段。本轮实现立体声配对解码，离线 Bounce 与实时 runtime 自动以 2 通道 AudioBuffer 播放，并扩展真实 `.sf2` golden 逐声道测频验证。

## 本阶段切片

1. **shdr 立体声字段解析（`SoundFontLoader.ts`）**
   - `RawSampleHeader` 增加 `sampleLink`（offset 42 u16）与 `sampleType`（offset 44 u16）。
   - zone 解码阶段：
     - 当引用 header 为 `sampleType === 4`（left）时，通过 `sampleLink` 找到 right header；
     - 当引用 header 为 `sampleType === 2`（right）时，通过 `sampleLink` 找到 left header，并按 [left, right] 顺序组装；
     - 两段 PCM 取较小帧长，`ctx.createBuffer(2, frameLen, sampleRate)` 分别写入左右声道；loop 点/根音/pitchCorrection 取自 left header（根音仍支持 overridingRootKey）。
     - link 缺失或单声道文件保持原有单通道路径。
   - `SoundFontPlayer.triggerNote` 与 `LiveInstrumentRuntime.buildSf2Voice` 无需改动即可通过 `AudioBufferSourceNode` 以双声道播放（Bounce PCM 左右声道独立混合）。

2. **真实 `.sf2` 夹具支持立体声（`tests/e2e/helpers/sf2.mjs` + `.d.mts`）**
   - `buildSf2` zone/preset 支持 `stereo?: boolean`、`frequencyRight?`、`amplitudeRight?`：
     - 生成 left/right 两段 PCM 与两条 shdr（left：sampleType 4、sampleLink=rightIndex；right：sampleType 2、sampleLink=leftIndex），zone 的 sampleID 指向 leftIndex。
   - `GOLDEN_SF2` 新增 program 6 `Golden Stereo`：left 440Hz / right 880Hz，rootKey 69。
   - `writeGoldenSf2` 生成 4 个 preset、6 个 shdr（Golden A/B 各 1 个单声道、Golden Split 2 个 zone sample、Golden Stereo 左右 2 个 sample）。

3. **E2E WAV 分析增强（`tests/e2e/helpers/audio.mjs`）**
   - `estimateDominantFrequencyHz` 增加 `channel` 参数，按 `(frame * channels + channel)` 取样；
   - `analyzeWav` 新增 `channelFrequenciesHz: number[]`（逐声道主频），`dominantFrequencyHz` 保持第 0 声道原语义。

4. **单元/真实 E2E 验证**
   - `soundFontLoader.test.ts` 新增 1 项（共 5 项）：立体声夹具解析为 2 通道 AudioBuffer、左右声道零交叉比约 2（440Hz vs 880Hz）、播放器触发使用同一双声道 buffer。
   - `golden.e2e.mjs` E2E-19 扩展：
     - 选择器断言 4 个 preset `[0] Golden A 440`/`[2] Golden B 880`/`[4] Golden Split`/`[6] Golden Stereo`；
     - 选择 Golden Stereo → 真实 A4(69) Bounce → `analyzeWav` 断言 `channels=2`、`channelFrequenciesHz[0]=440±5`、`channelFrequenciesHz[1]=880±8`；
     - 重启重开后选择器仍恢复 4 个 preset。

## 验证结果（2026-12-22）

- `pnpm verify`：通过
  - `pnpm typecheck`：通过
  - `pnpm test`：**95 个测试文件 / 405 项通过**（`soundFontLoader` 5 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.17%**（20531/44465）、Branches **76.19%**（4801/6301）、Functions **59.24%**（1009/1703）、Lines **46.17%**（20531/44465）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **20 项全部通过**（8 smoke + 11 golden WAV + 1 性能基线；E2E-19 含 Golden Stereo 双声道 Bounce 逐声道测频）
- 命令注册未变化：156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量
- 本次性能基线 `MONDO_PERF`：冷启动 883ms、打开 173ms、Bounce 1779ms、保存 235ms、内存 674→705MB、交互帧 54.1fps avg 18.47ms p95 31.7ms max 32.5ms longFrames 0、CPU peak 7%、异常日志探针通过

> 说明：首次运行 `pnpm verify` 时 E2E 出现过 1 次未复现失败；随后 `pnpm test:e2e` 与重新 `pnpm verify` 均 20 项全过。若后续复现需记录具体用例并排查时序。

## 仍未完成 / 边界

- SF2 modulators（pmod/imod）、preset 级 generator 叠加/交叉淡变 generators 尚未实现。
- 实时多层 zone 同时发声（LiveInstrumentRuntime 取首匹配 zone）仍待后续。
- stereo 仅按 linked pair 直接播放；StereoMod/pan 等 generators 未实现。
- BUG-019 保持 fixed 并补充 R0-AG 证据；BUG-020 保持 in-progress。
