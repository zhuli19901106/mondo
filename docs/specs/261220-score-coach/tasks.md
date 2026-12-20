# 实施计划：乐谱桥 A5 读谱/练习建议与谱面跟随评估（score-coach）

> 状态：**A5-2 读谱/练习建议提案首切片已完成（2026-12-20）**；**A5-1 谱面跟随首切片（本地 chroma + DTW 对齐、预览光标、清除）已完成并按现有合成样本自动验收收口（2026-12-20）**；真实人声/真实演奏样本与长曲/跳段/实时跟随列为后补人工/后续切片
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每完成一个切片需跑 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI 需 Electron 实测并回写执行记录。

## 阶段 A5-2 - 读谱/练习建议提案（首切片，已完成 2026-12-20）

- [x] 实现纯本地确定性 `src/score/coach.ts`：`buildScoreCoachReport`（难度 Lv.1–5/0–100、metrics、空谱 warning、低置信计数）、拼写/调性建议（`analyzeLenses` → 调号 fifths/keyMode）、声部建议（宽音域双谱表 `splitHands` 或低/高音谱号）、练习建议（小节难度排序、1–2 小节范围、慢练 BPM 65% 取整到 5）；`buildCoachViewPatch` / `mergeCoachViewPatches` / `applyCoachViewPatch`（克隆、调号/拼写/谱号/双谱表）。
- [x] 自动测试 `src/score/__tests__/coach.test.ts` 6 项：简单 vs 密集宽音域难度与指标、G 大调拼写建议与克隆重拼、双谱表建议/两谱表 layout、低音谱号建议、练习建议与补丁构建/合并、空谱/低置信。
- [x] 手工入口 UI：`src/components/score/ScoreCoachPanel.tsx` + `ScoreWorkspace` 工具栏「练习建议」/右侧面板/双谱表渲染/预览・接受・拒绝・重置状态；练习建议仅设置/恢复/清除 loop 与定位，不改工程 BPM/数据；视图建议仅作用于 Score 克隆；meta 预览/已应用徽章；`data-score-coach-*` 标记与 `.score-coach-*` CSS。
- [x] SSR 测试 `src/components/score/__tests__/ScoreCoachPanel.test.tsx` 2 项：难度/卡片/接受与预览/notice/重置/关闭；warnings/空态。
- [x] 只读 AI 工具：`src/ai/tools.ts` `score_coach_report`（可选 clipId，当前/首个 MIDI 片段）返回同一报告与 `readOnly: true`，不修改工程；人工 UI 对应可见入口。
- [x] Electron/CDP 实测：新建工程导入宽音域 MusicXML（G2–B5 两小节）→ 乐谱页 → 打开「练习建议」面板（Lv./分数/factors/metrics）→ 拼写 G 大调建议预览/接受 → 声部按 F#5/78 双谱表预览（`data-staff-count=2`）/接受/拒绝恢复单谱表 → 练习第 2/1 小节慢练 80 BPM 循环预览/取消恢复/接受/移除清除 → 重置/关闭 → 回编排轨道数一致；无 console error/warning。脚本 `tmp/walkthrough/test-score-a5.mjs`，结果 `tmp/walkthrough/a5-result.json`，截图 `watch-160..163`。
- [x] 文档回写：[A5-2 执行记录](../../discuss/20261220-乐谱桥A5读谱练习建议执行记录.md) + 路线现状/总体设计/README/specs 索引/score-bridge tasks 状态。

## 阶段 A5-1 - 谱面跟随首切片（本地 chroma + DTW 对齐与光标预览，已完成 2026-12-20）

- [x] 实现纯本地确定性 `src/score/scoreFollowing.ts`：`analyzeScoreFollowingPcm` / `analyzeScoreFollowingAudioBuffer`（offset/duration 选区、多声道降混、Hann FFT 55–2000Hz 最近半音 chroma、1/freq 加权、去均值+L2 归一化、相对能量 voiced 与首尾静音裁剪、中位频谱平坦度 >0.48 拒绝噪声）；`scoreToPerformance` 谱面帧参考；DTW 对角/音频推进/谱面推进（跳过惩罚 0.18）、局部 `1-centeredCosine` 与 0..1 置信度、回溯聚合每音频帧映射；`mapAudioTimeToScore` 线性插值/clamp；上限与失败提示（音频/谱面均 ≤60 秒、空/过短/静音/噪声/无音符谱面/错配/超上限返回 `success:false` + 中文 warnings）。
- [x] 自动测试 `src/score/__tests__/scoreFollowing.test.ts` 5 项：8 音合成旋律对齐与时间/tick 映射；0.6s 慢速演奏 DTW 拉伸 + offset 切片 + 自动裁首静音；移调错配/静音/过短/噪声/空谱面/超上限拒绝；多声道假 AudioBuffer 降混与非法输入；映射插值/clamp/失败输入 null。
- [x] 手工入口 UI：`src/components/score/ScoreFollowDialog.tsx`（选择工程音频片段/空态/运行/错误/成功结果曲线+映射点+置信度+warnings/失败提示/应用到谱面跟随预览；`ScoreFollowResultCard`、`buildFollowCurvePoints`）+ `ScoreWorkspace` 工具栏「音频跟随」/清除跟随/预览徽章/状态栏跟随位置/映射 tick 驱动谱面光标与小节滚动/切换参数重置；不写工程、不改音符/调性、不增撤销栈；`data-score-follow-*`/`data-follow-*` 标记与 `.score-follow-*` CSS。
- [x] SSR 测试 `src/components/score/__tests__/ScoreFollowDialog.test.tsx` 3 项：成功结果曲线/置信度/映射点/warnings、失败结果无曲线/中文提示、对话框片段选择/按钮禁用与空态。
- [x] Electron/CDP 实测：新建工程导入匹配 MusicXML（2 小节 8 四分音符 C4 D4 E4 G4 A4 G4 E4 C4）与合成 4s WAV → 乐谱页打开「音频跟随」→ 选择 a5-follow.wav → 对齐成功（平均置信 97%、最低帧 92%、帧 40→40、曲线与 9 个映射采样点）→ 应用预览（徽章“音频跟随：a5-follow.wav · 置信 97%”、位置 0:00.05、清除按钮）→ 播放约 1.1s 跟随谱面时间 0:01.04（推进 ~0.99s）、暂停 → 清除跟随（active/badge/position/清除按钮均清除）→ 回编排仍 2 轨（1 MIDI clip + 1 audio clip）；无 console error/warning；结果 `tmp/walkthrough/a5-follow-result.json`（`ok:true`），截图 `watch-170..172`。
- [x] 文档回写：[A5-1 执行记录](../../discuss/20261220-乐谱桥A5-1谱面跟随执行记录.md) + 路线现状/总体设计/README/specs 索引/score-bridge tasks 状态。
- [x] 自动验收收口（2026-12-20）：现有合成样本覆盖匹配对齐、0.6s 慢速 DTW 拉伸、PCM/AudioBuffer `offsetSec` 切片与首尾静音裁剪、立体声降混/只读、错配/静音/过短/噪声/空谱面/超上限拒绝、映射 clamp/无效输入、对话框 SSR、Electron 97%/播放推进 ~0.99s/清除/轨道数不变；`pnpm test` 54 文件/259 项、typecheck/build 通过，基准工程未触碰（见执行记录第 3 节）。
- [ ]（后补人工/后续，不阻塞自动收口）真实人声/真实演奏/复音/复杂变速样本与真实麦克风低延迟跟随、跳段/长曲分窗口；如需要再另切后续 spec，不扩大默认依赖。

## 后续建议起点

1. 用真实人声/真实音乐/真实演奏样本补测 A3 草稿、A4 速度/拍号/和弦、A5-1 跟随对齐与 A5-2 练习难度的主观一致性；按真实使用反馈迭代 A5-1 阈值/帧间隔与 A5-2 权重（保持只读预览/提案式，不自动改工程）。
2. 若真实样本显示需要长曲/跳段/分窗口或更好特征，再另切 A5-1 后续 spec/评估，不直接扩大默认依赖与包体。
3. 或按需另拆 B4 详细规划（叠录/多 take/CC 自动化/MIDI Clock/MPE）；风格改编 MVP 保持冻结等待真实使用验收清单。
