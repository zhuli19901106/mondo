# 实施计划：乐谱桥 A4 音频智能分析（score-analysis）

> 状态：A4 收口（2026-12-20）：A4-2a 与 A4-2b 已完成；A4-1 / A4-3 已完成评估并暂缓默认接入（见 [评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)）
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每完成一个切片需跑 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI 需 Electron 实测并回写执行记录。

## 阶段 A4-2a - 自动速度与拍号估计（首切片，已完成 2026-12-20）

- [x] 设计并实现 `src/audio/rhythmAnalysis.ts`：纯本地确定性 `analyzeRhythmPcm` / `analyzeRhythmAudioBuffer`；起音包络/自相关梳状 tempo 候选 + 抛物线细化；拍点能量序列按候选小节拍数自相关估计 4/4、3/4、6/8、7/8 候选与置信度；空/短/静音/噪声 warnings。
- [x] 自动测试 `src/audio/__tests__/rhythmAnalysis.test.ts` 8 项：120 BPM 4/4、90 BPM 3/4 waltz、132 BPM 4/4 音高脉冲（22.05k/44.1kHz）、BPM 边界、空/静音/过短、噪声、AudioBuffer offset/duration 切片。
- [x] A3 草稿界面接入：`ScoreDraftDialog` 新增「自动估计速度/拍号」按钮（无缓冲区 disabled）、建议与置信度/警告展示、不自动修改草稿、用户点「应用估计」后才重算 BPM/拍号；`TranscribeDialog` 传入选区 `AudioBuffer`/offset/duration；CSS 样式；SSR 测试更新。
- [x] Electron/CDP 实测（合成 132 BPM 4/4 音频）：导入→转 MIDI→草稿初始 120 BPM/4/4→自动估计建议 132 BPM/4/4（置信 100%/67%）且草稿未变→点击应用后 BPM 132/4/4 重算 5 小节、状态提示正常；无 console error/warning。脚本 `tmp/walkthrough/test-score-a4.mjs`，结果 `tmp/walkthrough/a4-result.json`，截图 `watch-140-a4-rhythm-suggestion.png` / `watch-141-a4-rhythm-applied.png`。
- [x] 文档回写：[A4 执行记录](../../discuss/20261220-乐谱桥A4音频分析执行记录.md) + 路线现状/总体设计/README/specs 索引/score-bridge tasks 状态。

## 阶段 A4-2b - 和弦识别（已完成 2026-12-20）

- [x] 实现 `src/audio/chordAnalysis.ts`：radix-2 FFT/Hann 窗 + 12 音高类 chroma（1/freq 加权、48 半音 4 八度）+ 频谱平坦度/激活音高类/集中度过滤 + 144 和弦模板余弦匹配 + run 平滑短段吸收 + 选区 offset/duration + `buildChordTrackEvents`/`normalizeChordSymbolInput`；`parseChordSymbol` 兼容符号。
- [x] 自动测试 `src/audio/__tests__/chordAnalysis.test.ts` 5 项：C–G–Am–F 合成进行、44.1kHz 七和弦 Cmaj7/G7、PCM/AudioBuffer 切片、空/静音/过短/单音/白噪声、helper 规范化/忽略/无效过滤。
- [x] 手工入口 UI：`src/views/DetailView.tsx` 音频详情页「识别和弦」按钮（传当前选区）+ `ChordAnalysisDialog`：范围选择/开始与重新识别/时间条/段列表；编辑符号并校验、单段试听、忽略/恢复、试听检测和弦；「写入和弦轨」单次 `acceptChordProposal` 提交/撤销并切到编排；无确认不写工程；`ChordAnalysisDialog.test.tsx` SSR 与 `chordAnalysisState.test.ts` 范围替换 undo/redo 测试。
- [x] Electron/CDP 实测：合成 C–G–Am–F WAV 导入→识别 4 段（99% 置信）→试听→无效编辑阻止写入→改 Cm→忽略/恢复→写入和弦轨（Cm/G/Am/F）→切编排→Ctrl+Z 清空/Ctrl+Y 恢复；无 console error/warning。脚本 `tmp/walkthrough/test-score-a4b.mjs`，结果 `tmp/walkthrough/a4b-result.json`，截图 `watch-150-a4b-chord-dialog.png` / `watch-151-a4b-chord-track.png`。
- [x] 文档回写：[A4-2b 执行记录](../../discuss/20261220-乐谱桥A4b和弦识别执行记录.md) + 路线现状/总体设计/README/specs 索引/score-bridge tasks 状态。

## 阶段 A4-1 - Basic Pitch / 多声部音频转写评估与接入（评估完成：暂缓默认接入 2026-12-20）

- [x] 调研 `@spotify/basic-pitch@1.0.1`（Apache-2.0；unpacked 1,761,856 bytes；内置模型 ≈0.92MB；依赖 `@tensorflow/tfjs ^3.2.0`、`@tonejs/midi ^2.0.28`；22050Hz 单声道/2s 帧 GraphModel 推理）及 TensorFlow.js 包体/版本代际/Electron 兼容/质量约束。
- [x] 决策：本轮暂缓默认接入/不新增依赖/不改 P0.5 YIN 快速路径；记录未来可选插件或独立下载的前置条件（许可声明、bundle/启动预算、Electron 31 WebGL/WASM 性能、质量基线、进入草稿预览修正拒绝撤销流程）。
- [x] 文档回写：[A4 转写与 OMR 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md) + 需求/设计/路线现状/索引；本轮未引入新依赖，无需新增 Electron UI 实测。

## 阶段 A4-3 - OMR 插件式评估（评估完成：暂缓捆绑/内置 2026-12-20）

- [x] 调研 Audiveris：Java、AGPL-3.0、latest release 5.11.0（2026-07）、官方安装包约 78–87MB、外部进程/CLI 输出 MusicXML、复杂排版/扫描需人工校对。
- [x] 决策：本轮不捆绑 AGPL/Java 运行时、不提供不可用的假入口；保持“外部 OMR 导出 MusicXML → Mondo 导入 MusicXML”兼容路径（经 A2 `parseMusicXmlData → ScoreDocument`），并记录未来可选外部插件边界（不捆绑/不自动下载、显式合规确认、进程超时取消/错误、预览修正接受、不直接写工程）。
- [x] 文档回写：[A4 转写与 OMR 评估记录](../../discuss/20261220-乐谱桥A4转写与OMR评估.md)。

## 后续阶段

- [ ] A5 谱面跟随（音频↔Score DTW/chroma）与 A5-2 AI 拼写/声部/难度/练习建议提案（另拆 spec）
- [x] （非本 spec）B4 演奏台进阶项维持另拆详细规划；风格改编 MVP 保持冻结等待真实使用验收

## 当前建议起点

1. 另拆 A5 spec（优先可落地的 AI 拼写/声部/难度/练习建议提案或 DTW/chroma 谱面跟随评估），注意提案式预览/接受/拒绝与离线/轻量约束
2. 补测真实人声选区草稿、真实音乐速度/拍号与真实歌曲和弦样本
3. 或按需另拆 B4 详细规划；风格改编 MVP 保持冻结等待真实使用验收清单
