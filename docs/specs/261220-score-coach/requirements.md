# 需求文档：乐谱桥 A5 读谱/练习建议与谱面跟随评估（score-coach）

> 日期：2026-12-20
> 状态：**A5-2 读谱/练习建议提案首切片已完成（2026-12-20）**；**A5-1 谱面跟随首切片（本地 chroma + DTW 对齐、预览光标、清除）已完成（2026-12-20）并按现有合成样本自动验收收口**；真实人声/真实演奏样本与长曲/跳段/实时跟随列为后补人工/后续切片
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)
> 前序：score-bridge A0–A4（[tasks](../261219-score-bridge/tasks.md)）、score-analysis A4（[tasks](../261220-score-analysis/tasks.md)）
> 范围：A5-2 本地确定性难度/读谱/练习建议 + 提案式预览/接受/拒绝 + 只读 AI 工具；A5-1 首切片本地 chroma/DTW 对齐与谱面光标跟随预览（整段、上限 60 秒、不写工程）。

## 简介

A1–A4 已让 Mondo 能看谱、MusicXML 往返、从音频生成抓谱草稿并做速度/拍号/和弦分析。A5 继续把“谱面信息”转化为对用户可读、可练、可控的建议：

- 先用本地确定性、可离线、零额外依赖的分析给出难度摘要、调性/拼写读谱建议、谱号/左右手双谱表视图建议、按小节难度的慢练循环建议；
- 所有建议都是**提案**：可预览、可接受、可拒绝、可重置，默认不修改工程数据；视图建议只作用于乐谱显示克隆，练习建议只调整播放循环区间与建议 BPM 文案（不擅自修改工程 BPM）；
- 给内置 AI 助手提供同一报告的只读工具，保证人工 UI 与 AI 信息一致、无隐藏写入。

## 需求 1 - A5-2 本地难度评估与读谱/练习建议（首切片，已完成）

**用户故事：** 作为正在看谱/练琴的用户，我希望 Mondo 告诉我这段谱大概多难、为什么难、哪些小节值得慢练，并提供更适合当前音域的读谱视图建议；但所有改动都要我先预览确认，不能偷偷修改我的工程。

### 验收标准

1. 新增纯本地确定性模块 `src/score/coach.ts`：
   - `buildScoreCoachReport(score, options?)` 接受 `ScoreDocument`，可选覆盖 `tempo`、`currentKey`（工程当前调性）、`practiceTempoRatio`（默认 0.65）；不修改输入对象；
   - 输出 `ScoreCoachReport`：`difficulty`（`level: 1..5`、中文 label、`score: 0..100`、summary、factors）、`metrics`（音符数/小节数/时长/BPM/PPQ/音域/最大复音/平均每小节音符/短时值比例/大跳比例/低置信音符数/当前谱号与当前调号）、`suggestions`、`warnings`；
   - 空谱返回入门难度与中文 warning，不抛异常。
2. 难度评分与指标可解释：按平均密度、最大复音、≤16 分短时值比例、旋律大跳比例（同 tick 和弦取最高音代表避免和弦内误判）、音域跨度加权求 0–100 分并映射 Lv.1–5；factors 列出对应中文解释（含低置信音符计数）。
3. 建议均为提案（`ScoreCoachSuggestion`：id/kind/title/description/rationale/confidence/evidence + 可选 view/barRange/rangeTicks/suggestedTempo）：
   - **拼写/调性**（`kind: 'spelling'`）：复用 `analyzeLenses` 估计调性；当建议调号与当前调号不同时，给出 `view: { keyFifths, keyMode, spellingMode: 'auto' }`，说明调内契合度与调号变化；
   - **声部/谱号**（`kind: 'voice'`）：宽音域（≥24 半音且音符 ≥2）时建议按音高中位数分为高音/低音双谱表左右手视图 `view.splitHands.splitPitch`；否则在平均音高明显偏低/偏高且非打击乐谱号时建议低音/高音谱号 `view.clef`；
   - **练习**（`kind: 'practice'`）：按小节统计音符密度、短时值与旋律大跳，优先给出最难 1–2 个小节 `barRange`、`rangeTicks` 与慢练 `suggestedTempo`（默认当前 BPM 的 65%，下限 20，按 5 BPM 取整）；只建议循环与速度文案，不修改工程 BPM。
4. 视图补丁应用：
   - `buildCoachViewPatch(report, acceptedIds, previewId)` 合并已接受与当前预览的视图补丁（预览覆盖已接受；拒绝/隐藏后不生效）；
   - `applyCoachViewPatch(score, patch)` 返回 `ScoreDocument` 克隆：可更新调号/重拼音名、切换谱号、按 `splitHands.splitPitch` 生成高音/低音双谱表事件；不修改原 `ScoreDocument`，不写工程；
   - 双谱表可被 `buildScoreLayout(..., { staffIndex: 0|1 })` 正确排版。
5. 手工 UI（`ScoreWorkspace` + `ScoreCoachPanel`）：
   - 乐谱工具栏新增可见按钮「练习建议」`data-score-coach-toggle`（有选中 MIDI 片段可用）；打开右侧面板 `data-score-coach-panel`，显示难度 level/score/summary/factors、metrics、warnings 与建议卡片；
   - 每张卡片显示类型、标题、置信度、描述/理由/证据；练习卡片额外显示小节范围与建议慢练 BPM；
   - 卡片提供「预览/取消预览」「接受」「拒绝/移除」与底部「重置已应用建议」：
     - 视图类预览/接受只在乐谱视图应用（meta 显示预览/已应用徽章，notice 明确“仅乐谱视图，不写入工程”）；接受后可拒绝恢复；双谱表在五线谱/简谱页按 `data-staff-count` 显示两个谱表块；
     - 练习类预览临时设置工程循环到建议小节范围并提示“不修改工程 BPM”，取消预览恢复预览前循环；接受确认当前循环；拒绝/移除或重置时若循环仍匹配该建议范围则清除；
     - 切换片段/量化/速度/调性时重置建议状态；关闭面板不改变已应用视图；不自动写工程、不增加撤销栈记录。
6. 只读 AI 工具：`src/ai/tools.ts` 新增 `score_coach_report`（可选 `clipId`，缺省当前/首个 MIDI 片段）：返回同一难度/指标/建议/warnings 与 `readOnly: true` 说明，不修改工程；人工 UI 为对应可见入口。
7. 自动测试：
   - `src/score/__tests__/coach.test.ts`：简单/密集+宽音域难度与指标、G 大调读谱建议与克隆重拼、双谱表分声部及 layout、低音谱号建议、练习小节/慢速建议与视图补丁合并/构建、空谱 warning 与低置信计数；
   - `src/components/score/__tests__/ScoreCoachPanel.test.tsx`：难度/建议卡片/接受与预览状态/notice/重置/关闭、warnings 与空态。
8. Electron 实测：新建工程导入宽音域 MusicXML → 乐谱页打开建议面板 → 验证拼写/声部/练习建议；拼写预览/接受；声部双谱表预览/接受/拒绝恢复单谱表；练习循环预览/取消恢复/接受/拒绝清除；重置与关闭；无 console error/warning；基准工程不被触碰。
9. 文档回写：执行记录、路线现状、总体设计、specs 索引、README、score-bridge tasks 与后续建议。

## 需求 2 - A5-1 谱面跟随首切片（本地 chroma + DTW 对齐与光标预览，已完成 2026-12-20）

> 实现与验证见 [A5-1 执行记录](../../discuss/20261220-乐谱桥A5-1谱面跟随执行记录.md)。

**用户故事：** 作为用户，我希望选择工程中的一段演奏音频与当前乐谱对齐，在乐谱页预览跟随光标和偏差/置信度，帮助我跟谱或检查演奏与谱面是否对应；但只作为可视化预览，不自动修改工程、音符或调性。

### 验收标准

1. 新增纯本地确定性模块 `src/score/scoreFollowing.ts`（零新增依赖/网络/模型）：
   - `analyzeScoreFollowingPcm(samples, sampleRate, score, options?)` 与 `analyzeScoreFollowingAudioBuffer(buffer, score, options?)`；支持 `offsetSec` / `durationSec` 音频选区、`frameSec`（默认 0.1，clamp 0.05..0.2）、`minConfidence`（默认 0.68）、`maxDurationSec`（默认 60）、`expandRepeats`（默认 false，对齐可见谱面原始时间线）；
   - 输出 `ScoreFollowResult`：`success`、`points[{ audioTimeSec, scoreTimeSec, scoreTick, confidence }]`、`offsetSec`、`durationSec`、`scoreDurationSec`、`frameSec`、`audioFrameCount`、`scoreFrameCount`、`averageConfidence`、`minConfidence`、`warnings`；
   - 音频：多声道降混、Hann 窗 FFT、55–2000Hz 最近半音映射到 C2–B6（1/freq 加权）得到 chroma，去均值+L2 归一化；相对能量门限判有效帧并裁掉首尾静音；中位频谱平坦度 >0.48 拒绝宽带噪声；
   - 谱面：经 `scoreToPerformance` 取实现音符，按帧中心汇总同时发声音高类并做同样的中心归一化；静音/休止帧作为 rest 参考；
   - DTW：对角/音频推进/谱面推进三步，偏好对角（跳过惩罚 0.18），局部代价 `1 - centeredCosine`；回溯聚合每音频帧的平均谱面时间与置信度；置信度基于音高类余弦映射到 0..1，休息/静音/错配有明确低成本或低置信处理；
   - 首切片上限与失败提示：音频或谱面有效时长 > `maxDurationSec` 拒绝并提示；空/过短（<0.3s 或有效帧 <3）/静音/噪声/无音符谱面/平均置信 < 阈值均返回 `success:false`、`points:[]` 与中文 `warnings`，不抛异常；音频与谱面有效时长比 >1.6 或 <0.6 给拉伸警告；平均置信接近阈值给参考提示；
   - `mapAudioTimeToScore(result, audioTimeSec)`：按对齐点线性插值（超出范围 clamp 首/末点），返回 `{ scoreTimeSec, confidence }`；不修改输入 PCM/AudioBuffer/ScoreDocument。
2. 手工 UI（`ScoreFollowDialog` + `ScoreWorkspace`）：
   - 乐谱页工具栏「音频跟随」`data-score-follow-open` 打开对话框；选择工程音频片段（`data-follow-clip-select`，无音频片段给空态与禁用的开始按钮），显示首切片上限与“不改工程”说明；
   - 「开始对齐」`data-follow-run` 只读分析所选片段（使用 clip.buffer 或 AudioEngine 已加载缓冲区）；错误（缓冲区未加载等）显示 `data-follow-error`；完成后结果卡 `data-follow-result[data-follow-status]`：
     - 成功：平均/最低置信度、音频/谱面时长、帧数、warnings、对齐曲线 SVG `data-follow-curve`（对齐路径 + 理想对角线）与采样映射点表 `data-follow-point-row[data-audio-time][data-score-time][data-score-tick][data-confidence]`；
     - 失败：显示“无法可靠对齐/匹配失败”和 warnings，不显示曲线/映射点，应用按钮保持禁用；
   - 「应用到谱面跟随预览」`data-follow-apply` 仅在成功时可用，关闭对话框并在乐谱页显示 `data-score-follow-active="true"`、meta 徽章 `data-score-follow-badge`（片段名 + 置信度）、工具栏「清除跟随」`data-score-follow-clear` 与状态栏跟随位置 `data-score-follow-position[data-score-follow-score-time][data-score-follow-confidence]`；
   - 跟随预览开启且播放/定位位于所选音频片段工程时间范围时，用“音频源时间 = clip.offset + (当前工程时间 − clip.startTime)”调用 `mapAudioTimeToScore`，把映射的谱面 tick 作为谱面光标/当前小节/自动滚动位置（不替换工程时间线/不改变播放内容）；超出片段范围回退普通光标；清除跟随恢复普通光标；
   - 切换当前 MIDI 片段/量化/速度/调性时清除跟随预览；关闭对话框不应用；预览不写工程数据、不修改音符/调性、不增加撤销栈。
3. 自动测试：
   - `src/score/__tests__/scoreFollowing.test.ts` 5 项：匹配合成 8 音旋律对齐与时间/tick 映射、较慢演奏 (0.6s/音) 的 DTW 拉伸 + offset 切片 + 自动裁掉前导静音、错配移调旋律/静音/过短/噪声/空谱面/超时长拒绝、多声道 AudioBuffer 降混与非法输入、映射插值/clamp/无效输入；
   - `src/components/score/__tests__/ScoreFollowDialog.test.tsx` 3 项：成功结果曲线/置信度/映射点/warnings、失败结果无曲线/中文提示、对话框片段选择/按钮禁用态与空态。
4. Electron 实测：新建工程导入匹配 MusicXML（2 小节 8 个四分音符 C4 D4 E4 G4 A4 G4 E4 C4）与对应 4s 合成 WAV → 乐谱页打开「音频跟随」→ 选择到 a5-follow.wav → 开始对齐得到成功结果（平均置信 97% / 最低帧 92%、曲线与 9 个映射采样点）→ 应用到谱面跟随预览（徽章/位置 0:00.05）→ 播放约 1.1s 跟随谱面时间推进约 0.99s 到 0:01.04s、暂停 → 清除跟随（徽章/位置/active 清除）→ 回编排确认仍为 2 轨（1 MIDI clip + 1 audio clip）；无 console error/warning，基准工程不被触碰。
5. 文档回写：执行记录、路线现状、总体设计、specs 索引、README、score-bridge tasks 与后续建议；明确首切片限制（整段对齐、≤60 秒、单次全量 DTW、未验证真实人声/复音/复杂变速/跳段/重复结构）与真实样本待补测。

## 范围外

- 自动改谱/自动写入建议（视图或练习建议必须经用户预览/接受，且不写工程数据）；
- 自动修改工程 BPM 来“应用”慢练建议；
- 自动修改工程数据/轨迹/音符/调性（A5-1 仅谱面光标与跟随预览，不保存映射到工程 schema）；
- 云端模型、付费模型、端到端编曲/演奏评分服务；
- 实时流式/低延迟麦克风跟随、任意跳段/反复展开/移调演奏/超过 60 秒的分窗口对齐（首切片范围外，真实麦克风与真实演奏样本待补测）；
- B4 演奏台进阶项与风格改编 MVP 扩展（保持冻结等待验收清单）。

## 依赖与约束

- 纯 TS/零新增依赖；复用 `src/audio/theory.ts` 调性 lens、Score 模型/布局/适配器、`scoreToPerformance`；不修改工程 schema v8，不新增持久化字段；
- 所有建议不直接修改 `Project`；视图建议只操作 `ScoreDocument` 克隆，练习建议仅设置现有 loop 状态，用户可一键清除/恢复；A5-1 仅做只读对齐与谱面光标预览，不写工程；
- 新增 AI 工具只读，与人工 UI 展示同一确定性报告；工具不绕过人工预览/接受/拒绝；
- A5-1 首切片限制（整段对齐、音频/谱面时长均 ≤60 秒、帧间隔默认 0.1 秒、单次全量 DTW、未验证真实人声/复音/复杂变速/跳段/重复结构）在 UI 与文档中明确；不引入付费/云端服务；
- 每阶段需 `pnpm typecheck`、`pnpm test`、`pnpm build` 通过并回写执行记录与路线现状。
