# 设计文档：乐谱桥 A4 音频智能分析（score-analysis）

> 日期：2026-12-20
> 状态：A4 收口（2026-12-20）：A4-2a / A4-2b 已完成；A4-1 / A4-3 已完成评估并暂缓默认接入（实现/评估细节见 [A4-2a 执行记录](../../discuss/20261220-乐谱桥A4音频分析执行记录.md)、[A4-2b 执行记录](../../discuss/20261220-乐谱桥A4b和弦识别执行记录.md) 与 [A4 转写与 OMR 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）
> 需求：[requirements.md](requirements.md)
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)

## 1. 架构与边界

```text
音频选区 (AudioBuffer / PCM)
        │
        ├─ A4-2a analyzeRhythmPcm/AudioBuffer ──▶ RhythmEstimate（BPM/拍号建议+置信+警告）
        │                                             │
        │                                  ScoreDraftDialog（建议 → 用户点「应用估计」）
        │                                             ▼
        │                                      buildScoreDraft 重算草稿
        │
        ├─ A4-2b chroma/chord recognizer ──▶ 和弦段建议 → 预览 → 用户确认写和弦轨（待做）
        ├─ A4-1 Basic Pitch/多声部评估（待做，需先评估离线许可/包体/CPU）
        └─ A4-3 OMR 评估（待做，输出 MusicXML 经 A2 适配器）
```

原则：

- 分析模块只消费音频采样，不修改工程/AudioBuffer；分析结果只是建议；
- 只有用户确认动作（应用估计/接受和弦）才改草稿或走 store 单次 commit/撤销；
- 不引入付费/云端模型；若未来引入可选模型，必须保持现有 YIN 快速路径可用；
- 工程 schema 保持 v8（A4-2a 无新增持久化字段）。

## 2. A4-2a 速度与拍号估计

### 2.1 模块 API

`src/audio/rhythmAnalysis.ts`

```ts
export interface RhythmCandidate { bpm: number; confidence: number }
export interface MeterCandidate { timeSignature: TimeSignature; confidence: number }
export interface RhythmEstimate {
  durationSec: number
  bpm: number | null
  bpmConfidence: number
  timeSignature: TimeSignature | null
  timeSignatureConfidence: number
  bpmCandidates: RhythmCandidate[]
  timeSignatureCandidates: MeterCandidate[]
  onsetCount: number
  warnings: string[]
}
export interface RhythmAnalysisOptions {
  offsetSec?: number
  durationSec?: number
  minBpm?: number // 默认 50，clamp 30..200
  maxBpm?: number // 默认 200，clamp minBpm..260
}
export function analyzeRhythmPcm(inputSamples: Float32Array, sampleRate: number, options?: RhythmAnalysisOptions): RhythmEstimate
export function analyzeRhythmAudioBuffer(buffer: AudioBuffer, options?: RhythmAnalysisOptions): RhythmEstimate
```

### 2.2 算法（确定性启发式）

1. **切片与降混**：`analyzeRhythmAudioBuffer` 按 `offsetSec/durationSec` 取范围并多声道取平均为单声道；`analyzeRhythmPcm` 也支持相同切片（直接传 PCM + offset/duration）。
2. **起音包络**：帧 hop=10ms、window=20ms，计算每帧 RMS 能量；`flux[f] = max(0, energy[f]-energy[f-1])`（首帧取能量以保留开头重音）。用显著 flux 的 85% 分位归一化并 clamp 1，再对 3 点做膨胀平滑（相邻 0.65 权重）容忍 10ms 帧网格与分数拍周期的抖动。
   - 过短（<1.2s）、起音数 <3、gate 后瞬态比例过低：返回 null 与中文 warnings。
3. **BPM 估计**：对起音包络做去均值归一化自相关（lag 覆盖 minBpm..maxBpm）；对 50..200 BPM 每个整数 BPM 按拍周期及其 2–4 倍谐波做加权梳状评分（权重 1 / 0.5 / 0.33 / 0.25），乘对数高斯先验（中心 110 BPM，宽容系数 0.62）以稳定倍速/半速歧义；取局部峰值 top 3（相隔 >3 BPM）作为候选；对峰值做抛物线插值细化 `refinedBpm`，用其计算拍周期，避免整数 BPM 误差在数拍后累积相位漂移。输出显示 `Math.round(refinedBpm)`，候选仍为整数 BPM。
4. **拍号估计**：按拍周期在 `[0, period)` 内搜索使拍点采样起音最大的拍相位；对每个拍点取 ±3 帧窗内最大 RMS 能量构成拍点能量序列（强/弱拍重音对比稳定，不依赖单帧起音峰值）；去均值后对候选拍号的大调长度拍数 `barBeats = beats * (4/beatType)` 求自相关（4/4 = 4 拍、3/4 = 3 拍、6/8 = 3 拍、7/8 = 3.5 拍，7/8 用线性插值）。候选分数 = `max(0, corr) * prior`（4/4 = 1，3/4 = 0.94，6/8 = 0.7，7/8 = 0.62）；最佳为结果，置信度 = `0.55 * clamp(topCorr/0.75) + 0.45 * separation`；topCorr < 0.16 返回 null。
   - 6/8 与 3/4 在当前首版共享 3 拍小节长度，仅靠先验倾向 3/4，6/8 作为候选呈现；后续和弦/细分分析可增强。
5. **边界**：仅估计全局速度/拍号，不做 beat tracking/变速追踪/弱起偏移；速度估计置信度 <0.35 或拍号 <0.35 时附中文 warning 建议手动确认。

### 2.3 UI 接入

- `ScoreDraftDialogProps` 新增可选 `audioBuffer?: AudioBuffer | null`、`audioOffsetSec?: number`、`audioDurationSec?: number`。
- `TranscribeDialog` 在识别时保存 `analyzedBuffer`（当前选区对应 `AudioBuffer`）并把 `analyzeOffset` / `analyzeDuration` 传给 `ScoreDraftDialog`；SSR/无缓冲区时禁用按钮。
- `ScoreDraftDialog` 在配置区下方新增 `score-draft-rhythm-row`：
  - 按钮「自动估计速度/拍号」`data-draft-estimate-rhythm`（无缓冲区 disabled）；点击调用 `analyzeRhythmAudioBuffer`，保存 `rhythmEstimate`，不修改 `config`/`draft`；
  - 结果建议 `data-draft-rhythm-suggestion` 显示 `建议 <bpm> BPM（置信 xx%）· <timeSig>（置信 xx%）`，并带 `data-bpm` / `data-bpm-confidence` / `data-time-sig` / `data-time-sig-confidence`（供 Electron 验证）；warnings 显示在 `data-draft-rhythm-warning`；
  - 「应用估计」按钮 `data-draft-apply-rhythm` 仅在有效建议时出现；点击后更新 config 的 tempo/timeSignature 并调用 `buildScoreDraft(result, nextConfig)` 重算草稿、更新状态文案；用户仍可使用原手工控件；不写工程。
- 样式：`.score-draft-rhythm-row` / `.score-draft-rhythm-suggestion` / `.score-draft-rhythm-warning`。

### 2.4 测试计划

- `src/audio/__tests__/rhythmAnalysis.test.ts`：120 BPM 4/4、90 BPM 3/4 华尔兹、132 BPM 4/4 音高脉冲（22.05kHz/44.1kHz 两采样率）、BPM 边界、空/静音/过短、噪声无明显起音、AudioBuffer 偏移/时长切片。
- `ScoreDraftDialog.test.tsx`：SSR 包含估算按钮且无缓冲区时 disabled；原有控制项/低置信/空草稿断言保持。
- Electron 实测脚本（临时合成 132 BPM 4/4 WAV）：导入 → 转 MIDI → 打开草稿 → 自动估计（草稿不变）→ 应用估计（BPM/拍号/小节重算）→ 无 console error/warning。

## 3. A4-2b 和弦识别（已完成 2026-12-20）

> 实现细节与参数/边界见 [A4-2b 执行记录](../../discuss/20261220-乐谱桥A4b和弦识别执行记录.md)。

- 新增 `src/audio/chordAnalysis.ts`（纯本地确定性零依赖）：
  - `analyzeChordsPcm` / `analyzeChordsAudioBuffer` 支持 offset/duration 选区；radix-2 FFT + Hann 窗，默认帧长约 0.16s 取 2 的幂、hop=frameSize/4；支持 PCM 与 AudioBuffer，多声道取平均，不修改输入。
  - Chroma：MIDI 36..83（C2–B5，4 个八度、每音高类 4 音）的 FFT bin 映射，按 `1/freq` 加权使宽带噪声期望均匀；L2 归一化；要求至少 2 个激活音高类（拒绝单音纯音）、前 4 音高类集中度 ≥`minChromaConcentration`（默认 0.55）、频谱平坦度 ≤`maxSpectralFlatness`（默认 0.38，白噪声约 0.56）以拒绝噪声。
  - 144 个模板（12 根音 × 12 品质：大三、m、7、maj7、m7、dim、aug、sus4、sus2、m7b5、6、m6，与 `parseChordSymbol` 兼容）+ 余弦相似度；低于 `minConfidence`（默认 0.62）跳过；静音门限为最大帧 RMS 的 6%。
  - 连续相同标签 run 合并；短于 `minSegmentSec`（默认 0.32s）的过渡/抖动段吸收至相邻较长段；按帧中心边界计算 `ChordSegment { startSec, durationSec, symbol, confidence }`；相邻同符号短间隙合并；空/短/静音/噪声/无稳定段返回中文 warnings。
  - `normalizeChordSymbolInput` 与 `buildChordTrackEvents(segments, rangeStartTime)`：规范首字母大写、过滤 ignored/无效符号、按 startTime 排序输出工程 `ChordEvent`（id 使用 `genId('chord')`）。
- UI：`src/components/ChordAnalysisDialog.tsx` + `DetailView` 音频详情页「识别和弦」入口（与「转 MIDI」并列，传入当前选区）：
  - 范围选择（选区/整段）、开始/重新识别（busy 提示）、结果段数/平均置信度/有效帧/warnings、时间条与段列表；
  - 每段可编辑符号（实时 `parseChordSymbol` 校验，无效标红阻止写入/试听）、单段试听、忽略/恢复；整体「试听检测和弦」；「写入和弦轨」经 `buildChordTrackEvents` + `acceptChordProposal` 单次提交/撤销替换范围内旧和弦，随后切到编排视图；无确认不写工程；
  - SSR/宿主复用支持可选 `clipOverride` 直接传音频片段（生产从 store 读取）。
- 测试：`chordAnalysis.test.ts`（合成 C–G–Am–F、44.1kHz 七和弦 Cmaj7/G7、PCM/AudioBuffer 选区、空/静音/过短/单音/白噪声、helper 规范化过滤）；`ChordAnalysisDialog.test.tsx` SSR；`chordAnalysisState.test.ts` 范围替换与 undo/redo；Electron 实测合成和弦音频，识别/无效编辑/有效编辑/忽略恢复/预览/写入和弦轨/撤销重做全部通过。

## 4. A4-1 Basic Pitch / 多声部评估（已完成评估：暂缓默认接入 2026-12-20）

- 调研结果（详见 [A4 转写与 OMR 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）：
  - `@spotify/basic-pitch@1.0.1`：Apache-2.0；npm unpacked 1,761,856 bytes / tarball 599,714 bytes；内置模型 `model.json` 174,537 bytes + `group1-shard1of1.bin` 742,392 bytes ≈ 0.92MB；依赖 `@tensorflow/tfjs ^3.2.0` 与 `@tonejs/midi ^2.0.28`（unpacked 287,668 bytes）。推理要求 22050Hz 单声道 Float32，按 2s 窗口逐帧 GraphModel 推理后转为复音音符/pitch bends。
  - TFJS 3.x npm unpacked 约 136MB（不同版本/子包体量不同；TFJS 4.22 core 约 37MB、webgl backend 约 21.5MB unpacked，tree-shaken bundle 较小但仍显著）；JS 包 1.0.1 依赖旧主版本，Electron 31 下 WebGL/WASM 性能/内存/稳定性尚未验证。
- **决策**：本轮**不把 Basic Pitch 加入默认依赖/安装包**，不改动 P0.5 YIN 快速路径，不引入新 npm 依赖；未来以“可选插件/独立下载 + 显式许可/哈希 + 性能/质量基线 + 进入草稿预览修正拒绝接受流程”为前置条件重新评估。

## 5. A4-3 OMR 评估（已完成评估：暂缓捆绑/内置 2026-12-20）

- 调研结果（详见 [A4 转写与 OMR 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）：
  - Audiveris：Java、GitHub license **AGPL-3.0**、latest release 5.11.0（2026-07）；官方安装包大小约 Windows MSI 85.1MB / macOS 84.9–87.1MB / Ubuntu .deb 77.7–78.0MB（不含外部 JDK 等运行时细节），可外部进程/CLI 输出 MusicXML，复杂排版/扫描质量仍通常需人工校对。
- **决策**：本轮**不捆绑 Audiveris、不内置 OMR 入口/AGPL 运行时**；继续以外部 OMR 工具导出 MusicXML → Mondo「导入 MusicXML…」经 A2 `parseMusicXmlData → ScoreDocument` 为兼容路径。未来若做可选外部插件：不捆绑二进制/不自动下载、显式 AGPL 合规与用户确认、外部进程超时/取消/错误处理、输出统一经 A2 预览/修正/接受流程，不直接写工程。

## 6. 模块与测试清单

- A4-2a：
  - 新：`src/audio/rhythmAnalysis.ts`、`src/audio/__tests__/rhythmAnalysis.test.ts`
  - 改：`src/components/score/ScoreDraftDialog.tsx`、`src/components/TranscribeDialog.tsx`、`src/styles/index.css`、`ScoreDraftDialog.test.tsx`
  - 临时验证（不提交）：`tmp/walkthrough/test-score-a4.mjs`、`tmp/walkthrough/a4-result.json`、`tmp/score/a4-rhythm-groove.wav`
- A4-2b：
  - 新：`src/audio/chordAnalysis.ts`、`src/audio/__tests__/chordAnalysis.test.ts`、`src/components/ChordAnalysisDialog.tsx`、`src/components/__tests__/ChordAnalysisDialog.test.tsx`、`src/state/__tests__/chordAnalysisState.test.ts`
  - 改：`src/views/DetailView.tsx`、`src/styles/index.css`
  - 临时验证（不提交）：`tmp/walkthrough/test-score-a4b.mjs`、`tmp/walkthrough/a4b-result.json`、`tmp/score/a4b-chords.wav`
