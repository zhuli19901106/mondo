# Mondo 功能验收清单（2026-12-21 重建）

> 说明：旧版清单（L1–L8 历史、0 勾选、内容陈旧）已归档到 [archive/20261220-acceptance-checklist-legacy.md](archive/20261220-acceptance-checklist-legacy.md)。
> 本清单从当前产品状态重新建立，配合 [功能总账](../audit/feature-matrix.md)、[缺陷库](../audit/defects.md) 与 [规划包](261220-product-master-plan/README.md) 使用。
> 规则：
> - 自动回归项必须可由 `pnpm verify` / `pnpm test` / `pnpm test:e2e` 重复执行；在“证据”列写测试名或结果路径。
> - 人工体验项必须真人操作确认；不要用单测/脚本日志代替。硬件项需记录设备与环境。
> - 未经当前版本验证不要勾选；发现缺陷登记到 `docs/audit/defects.md` 并补充回归测试。
> - 自动项 `[x]` 表示当前自动化已通过；人工项默认 `[ ]`。

---

## A. 自动回归基线（每次提交/里程碑必须通过）

- [x] A1 `pnpm typecheck`：主进程 + 渲染进程类型检查通过。
- [x] A2 `pnpm test`：Vitest 全量通过（当前 **143 文件 / 659 项**；含 schema v1–v14 历史 fixture 迁移矩阵与 v14 文本/字幕/转写文档往返、R2-C `r2cSubtitles` 8 项、`speechWorkflow` 2 项、`speechService` 4 项（mock/OpenAI 兼容/腾讯 TC3/阿里 DashScope 本地 HTTP 合同、密钥脱敏与降级）、R2-B 既有单测、schema/媒体/视觉/音频/事务/助手/AI 工具/质量合同等；新增测试需同步更新此数字或改由 CI 读取）。
- [x] A2b `pnpm test:coverage`：Vitest V8 覆盖率通过全局阈值 40/70/50/40（仅统计 `src` + `electron` 产品源码，排除测试与产物；当前 Statements **49.14%** / Branches **75.24%** / Functions **69.61%** / Lines **49.14%**）。
- [x] A3 `pnpm test:e2e`：生产构建真实 Electron E2E **50 项通过（279.4s）**（9 项 smoke + 25 项 golden WAV + 1 项性能基线 + 1 项媒体服务 + 14 项视频，含 R2-C1 字幕核心与 R2-C2/C3/C4 语音服务全链路；`pnpm test:perf` 可单独运行性能基线）：
  - E2E-1 启动：10 个顶层菜单、效果菜单包含“开关混响总线”入口、菜单点击后悬停自动切换/离开关闭、视图菜单切换项来自 CommandSummary 且禁用原因 tooltip 正确、首选项打开关闭（R0-AK/AL/AM/AN 音频硬件页：设备/引擎诊断块、440Hz 测试音后采样率 48000Hz、刷新、左右声道测试消息、运行自检列表含 media-devices/clock/engine 48000Hz/自检完成消息、默认输入回环选择后重开首选项仍持久化、不可用已保存输出回显“已保存设备（不可用）”、禁用回环输入→重开仍禁用→重新启用）、工程设置弹窗 Esc 关闭、帮助 > 快捷键来自 CapabilityRegistry（`edit:commandPalette` 行与 `Ctrl+Shift+P`、总数、搜索收敛到 1 行、Esc 关闭）、帮助 > 文档统一能力目录（`clip:renderMidiToAudio` 与 `ai:render_midi_to_audio` 行、AI 行“需预览”+手动路径、搜索 `renderMidiToAudio` 命中 2 行、Esc 关闭）；R0-BE 帮助指南 6 卡/`guide/quick-start` 锚点/`guide/video-editing` 视频指南/`#guide/effects` 含“噪声门”→ 点击 effects 指南筛选 → 搜索框值 `效果` 且出现 effects 分组；R0-BK 硬件页 `data-hw-clock-source` 含 Web Audio、`data-hw-calibrate-latency` 生成含“合计/非声学往返测量”的 `data-hw-latency-calibration`、延迟模式 interactive→playback 后 `data-hw-latency-mode-current` 含“播放”、声道映射 auto→swap 保存，重开首选项两项偏好持久化。
  - E2E-2 多轨交互：空白右键新增音频/MIDI 轨（CommandSummary 命令项）、轨道头自适应、音量/声像弹层、BPM 清空校验回退；右键音频轨道头菜单显示 `multitrack:duplicateTrack`/`multitrack:delete` 命令项与描述 tooltip，点击“复制轨道”真实新增第 2 条音频轨；R0-BC 首条音频轨 FX 添加增益 → “复制到全部轨道” → 点击第 2 条音频轨轨名（selected）显示“增益”卡 → Ctrl+Z 单次撤销卡片归 0 → Ctrl+Y 恢复 1；R0-BF 第二音频轨“全部旁路”→ 卡片 `.off` 且按钮变“全部启用”→ 再点恢复 → “清空效果”出现 ConfirmDialog 含“清空当前轨道效果”→ 确认后卡片归 0 → Ctrl+Z 单步恢复 1 → 关闭效果器架。
  - E2E-3 命令面板：`Ctrl+Shift+P` 打开/自动聚焦、搜索 `Redo` 显示禁用原因且 Enter 不执行、`repeatLast` 初始禁用原因与动态标签“重复 新增音频轨”并真实新增第二轨、搜索 `addAudio` 执行新增音频轨、Esc 关闭、首选项弹窗 Esc 关闭。
  - E2E-4 工程设置事务：修改名称与速度确定生效、`Ctrl+Z` 一次同时恢复两者；操作记录审计视图显示 `manual/accepted` 条目与描述，点击“导出 JSON…”经真实保存对话框写出 `transaction-history.json`（schema/version/ISO 时间/来源/状态/diff 断言）并可 Esc 关闭；空工程导出触发非阻塞 warning toast（“当前工程为空”，原生 dialog 数为 0）并可关闭。
  - E2E-5 工程往返：主进程对话框保存/新建/打开、schema v11、`project.json` `sampleRate=48000`（R0-AJ）、轨道输入设备与速度往返。
  - E2E-6 Windows 录音：WASAPI 回环录音实时反馈（红轨/增长片段/计时；R0-BI 改为每 250ms 录音块提交 `data-recording-blocks`：约 650ms 内 1–4 块、之后 1.75s 增加 4–10 块，波形宽度与计时均增长）+ 停止生成片段 + 保存 WAV 非静音。
  - E2E-7 golden WAV（音频）：命令面板导入 440Hz 源 WAV → `Ctrl+Shift+M` 离线 Bounce → 输出 48k/16bit/立体声/3.5s/440Hz±4/peak/rms 指标对照 golden，源 WAV 字节未改写。
  - E2E-8 golden WAV（MIDI）：命令面板导入 A4 440Hz MIDI → `Ctrl+Z` 单次撤销同时移除 MIDI 轨与片段、`Ctrl+Y` 重做恢复 → `Ctrl+Shift+M` 离线 Bounce 内置合成器 → 输出 48k/16bit/立体声/3.0s/440Hz±4/peak/rms 指标对照 golden，源 `.mid` 字节未改写。
  - E2E-9 golden WAV（自动化）：导入 440Hz WAV → 真实 AUTO 编辑器音量曲线取前低后高两点、声像曲线取前左后右两点 → 接受为单次提交（`.auto-btn.active`，`Ctrl+Z` 撤销/`Ctrl+Y` 重做恢复）→ 离线 Bounce → 48k/16bit/立体声/3.5s/440Hz±4 基础指标 + `late` 段 RMS > `early` 段 ×1.5 + 前段左声道 RMS > 右声道 ×1.5、后段右声道 > 左声道 ×1.5。
  - E2E-10 确认弹窗与焦点：脏工程 `Ctrl+N` 弹出应用内 `alertdialog`（原生 dialog 数为 0、危险样式）、初始焦点在取消按钮、Tab/Shift+Tab 在弹窗内循环、Esc 取消保留工程并把焦点归还到打开前工具栏按钮、再次 `Ctrl+N` 点击确认后新建空工程。
  - E2E-11 golden WAV（效果链）：导入 440Hz WAV → 离线 Bounce 基线 WAV 通过 `TONE_440_GOLDEN` → 命令面板执行 `addInvertPhase` → 再次离线 Bounce → 反相 WAV 通过基础 golden，`compareWavCorrelation` 在 0.05–1.4s 断言相关系数 < -0.98 且 RMS 差 < 0.002。
  - E2E-12 golden WAV（MIDI 渲染音频）：命令面板导入 A4 440Hz MIDI → 点击 MIDI 片段选中 → 执行 `renderMidiToAudio` → `Ctrl+Z` 单步撤销同时移除新音频轨与片段并保留 MIDI 片段、`Ctrl+Y` 重做恢复 → `Ctrl+S` 保存工程 → `project.json` schema v11、新音频轨/片段存在、源 MIDI 轨 muted、`media/<mediaId>.wav` 16bit/双声道/440Hz±4/约 2.5s/peak>0.03/rms>0.01。
  - E2E-13 golden WAV（选区导出）：命令面板导入 440Hz/1.5s WAV → 真实双击片段打开 `.detail-view .waveform` → 波形拖拽选择 10%–90% 区间（编辑器显示“选区”）→ 命令面板 `file:exportSelectionWav` 可用并执行 → 输出 WAV 16bit/单声道/时长 1.12–1.28s/440Hz±4/peak>0.05/rms>0.03，源 WAV 字节未改写。
  - E2E-14 Provenance 持久化：应用 A 修改工程设置产生 manual/accepted 事务后关闭，使用同一隔离用户数据目录启动应用 B，打开操作记录恢复该条目（文本包含 `projectSettings` 与“修改工程设置”）并可 Esc 关闭，前后两次会话 console/pageerror 均为空。
  - E2E-15 golden WAV（轨道头音量/声像）：导入 440Hz/1.5s WAV → 离线 Bounce 基线通过 `TONE_440_GOLDEN` → 真实轨道头音量旋钮弹层滑杆设 0.25（读数 `-12.0 dB`）、声像旋钮弹层滑杆设 -1（读数 `L100`）→ 再次离线 Bounce → `adjusted.rms / baseline.rms` 位于 0.21–0.29、`adjusted.peak / baseline.peak` 位于 0.30–0.41、`mid.channelRms[0] > mid.channelRms[1] * 10`、左声道波形相关系数 > 0.98，源文件未改写。
  - E2E-16 golden WAV（效果器架增益/EQ/压缩/延迟/滤波/混响/失真/合唱/镶边/移相/限制器/颤音/多段动态/自动声像 + 预设 + 自定义预设收藏持久化）：导入 1kHz/1.5s/幅度 0.6 WAV → 离线 Bounce 基线 → 点击轨道头 FX 打开效果器架，真实添加/移除增益（滑杆 0.5，读数 `-6.0 dB`，Bounce 中段 RMS 比 0.44–0.56）、10 段 EQ（1kHz 列设 -12，读数 `-12.0`，RMS 比 0.21–0.29）、压缩器（阈值 -60 dB / 20:1 / 0 ms / 100 ms，断言读数，RMS 比 0.25–0.5 且主频仍 1kHz±5）、延迟（R0-AO：Delay 面板 0.25/0.5/0.5 读数 `250 ms`/`50%`/`50%`，Bounce tail 1.6–2.6s RMS>0.03 且 > 基线 tail×10）、滤波（R0-AP：高通模式 4000Hz/Q1.0 读数 `4.00 kHz`/`1.0`，Bounce 中段 RMS 比基线 0.03–0.12 且主频 1kHz±10）、混响（R0-AQ：Reverb 面板 1.2s/50% 读数 `1.2 s`/`50%`，Bounce tail 1.6–2.6s RMS>0.01 且 > 基线 tail×5）、失真（R0-AR：Distortion 面板驱动 20/混合 100%/输出 50% 读数 `x20.0`/`100%`/`50%`，Bounce 波峰因数 0.9–1.0（基线正弦 0.65–0.76）且 RMS 比基线 1.05–1.3）、合唱（R0-AS：Chorus 面板速率 1Hz/深度 6ms/基础延迟 12ms/混合 50% 读数 `1.00 Hz`/`6 ms`/`12 ms`/`50%`，Bounce RMS 比基线 0.45–1.25 且与基线波形相关度 -0.2~0.85）、镶边（R0-AT：Flanger 面板速率 0.5Hz/深度 2ms/基础延迟 3ms/反馈 60%/混合 50% 读数 `0.50 Hz`/`2 ms`/`3 ms`/`60%`/`50%`，Bounce RMS 比基线 0.35–1.4 且与基线波形相关度 -0.3~0.85）、移相（R0-AU：Phaser 面板速率 0.5Hz/中心 1000Hz/深度 800Hz/混合 50% 读数 `0.50 Hz`/`1.00 kHz`/`800 Hz`/`50%`，Bounce RMS 比基线 0.4–1.4 且与基线波形相关度 -0.6~0.85）、限制器（R0-AV：Limiter 面板天花板 -12dB/混合 100% 读数 `-12.0 dB`/`100%`，Bounce 中段峰值 ≤ 声道天花板×1.01 且 >×0.85（实测 0.1746 vs 0.1776）、峰值比基线 0.34–0.48、RMS 比基线 0.42–0.56）、颤音（R0-AW：Tremolo 面板速率 2Hz/深度 100% 读数 `2.00 Hz`/`100%`，Bounce RMS 比基线 0.52–0.68（理论 0.612）、峰值比 0.85–1.05、波峰窗口 0.105–0.145s RMS>基线 mid×0.8 且波谷窗口 0.355–0.395s RMS<基线 mid×0.2 且 loud>quiet×5）、预设（R0-AX：添加 Delay 预设下拉初始 `custom`/选项 `custom,slapback,echo,dub` → 选 `echo` 读数 `450 ms`/`50%`/`50%` → Ctrl+Z 整组回 `custom` 与 `250 ms`/`30%`/`30%` → Ctrl+Y 恢复 `echo` → Bounce tail 1.6–2.6s RMS>0.03 且 > 基线 tail×10）、多段动态（R0-AY：Multiband 面板低 0dB / 中 -60dB / 高 0dB / 压缩比 20:1 读数 `0.0 dB`/`-60.0 dB`/`0.0 dB`/`20.0:1`，Bounce 主频 1kHz±10、中段 RMS 比基线 0.01–0.08（实测约 0.023）、中段峰值比基线 <0.2（实测约 0.102））、自动声像（R0-AZ：Auto-Pan 面板速率 1Hz/深度 100% 读数 `1.00 Hz`/`100%`，Bounce 右窗 0.15–0.35s 右声道>左×3、左窗 0.65–0.85s 左声道>右×3、整体 RMS 比基线 0.6–1.25）、自定义预设收藏（R0-BA：Auto-Pan 点击 ＋ 保存 `我的自动声像` → 下拉值 `/^u_/`、选中项 `我的自动声像` → ☆ 收藏变 ★ 且选项 `★ 我的自动声像` → 深度改 0.5 回 `custom` → 选回用户预设恢复 `1.00 Hz`/`100%` → localStorage `mondo.effectPresets.v1` version 1/1 条 autopan 预设/收藏 `autopan:<id>`）、预设库导出/删除/导入（R0-BB：真实保存对话框导出 `mondo-effect-presets.json`（parse-ready 等待）→ 断言 version 1/kind/1 条预设/favorites → 点击删出现 ConfirmDialog 含“删除自定义预设”→ 确认后下拉 `custom`/收藏按钮 disabled/localStorage 清空 → 真实打开对话框 + `.rack-import-merge` → ConfirmDialog 预览“含 1 个预设、1 个收藏/保留现有 0 个预设”→ 确认导入恢复用户 id/收藏 ★/读数 `1.00 Hz`/`100%`/localStorage；R0-BG 替换路径：保存第二个“临时预设”(2 预设) → `.rack-import-replace` → ConfirmDialog 预览“含 1 个预设、1 个收藏/清空当前 2 个预设与 1 个收藏”→ 确认后 localStorage 仅 1 个 `我的自动声像` 与 1 个收藏）、噪声门（R0-BD：Noise Gate 面板阈值 -3dB / 启动 5ms / 释放 150ms / 衰减 -60dB 读数 `-3.0 dB`/`5 ms`/`150 ms`/`-60.0 dB`，关门 Bounce 中段峰值比基线 <0.01（minPeak 0.00005/minRms 0.00003）→ 阈值 -12dB 开门 Bounce 主频 1kHz±10、RMS 比基线 0.9–1.05、峰值比 0.9–1.05）；源文件未改写。
  - E2E-17 性能基线（R0-T）：真实 `Ctrl+O` 打开落盘 schema v10 大工程（24 轨/192 片段/512 音符）→ 校验标题、轨头、片段数；冷启动 < 15s、大工程打开 < 15s、命令面板 < 1.5s、轨道静音 < 1s、18s 大工程 Bounce < 20s、总工作集 < 2048MB、渲染 JS 堆 < 512MB、Bounce WAV 18s±0.15s/48k/16bit/双声道/peak 0.02–0.98/rms>0.005；输出 `MONDO_PERF` 实测（本次冷启动 966ms/打开 213ms/命令面板 39ms/静音 120ms/Bounce 1889ms/保存 234ms/内存 689→725MB/交互帧 59.1fps avg 16.92ms p95 26.4ms max 29.3ms longFrames 0/CPU peak 9%/异常日志 `logs/errors.log` 探针）。
  - E2E-18 golden WAV（采样器，R0-U）：真实 `Ctrl+O` 打开 schema v10 采样器工程（440Hz/880Hz 源 WAV + 静音音频源轨 + 采样器轨 C5 音符）→ 初始 Bounce 880Hz±5 → 真实 `.sampler-editor` 换源 `tone_a→tone_b`（副标题 Tone B 880）→ Bounce 1760Hz±8 → Root note 改 72（显示 C5）→ Bounce 880Hz±5 → `Ctrl+S` 断言 `project.json` v11 的 `sampleFile/sampleMediaId='tone_b'`、`rootNote=72`、`sampleName='Tone B 880'` 与两份媒体 WAV 存在 → 等标题去 `*` 后 `Ctrl+N` 再重开工程 Bounce 仍 880Hz±5。
  - E2E-19 golden WAV（真实 SF2，R0-W/R0-AE/R0-AF/R0-AG/R0-BH/R0-BL/R0-BM/R0-BQ）：打开落盘 v10 SF2 工程（MIDI 轨 A4/69 音符，初始音色 “未载入 SF2”）→ 真实 `.instrument-picker` 点击“载入 .sf2…”（真实 `.sf2` 夹具：Golden A 440 program 0 / Golden B 880 program 2 / Golden Split program 4 双 zone / Golden Stereo program 6 左右 440Hz+880Hz / Golden Panned program 8 衰减 60cB+pan +500 / Golden Modulated program 10 pmod velocity→pan + imod velocity→attenuation / Golden Filtered program 12 initialFilterFc 7000c + Q 0 / Golden ModEnv program 14 ModEnv→filterFc -6000c、attack 0.25s）→ 自动选中首 preset、轨头显示 `golden.sf2 - Golden A 440` → Bounce 440Hz±5 → 重开选择器断言 8 项 `[0] Golden A 440`/`[2] Golden B 880`/`[4] Golden Split`/`[6] Golden Stereo`/`[8] Golden Panned`/`[10] Golden Modulated`/`[12] Golden Filtered`/`[14] Golden ModEnv` → 选 Golden B 880 → Bounce 880Hz±8 → 选 Golden Split → A4(69) 命中低键区 440Hz（旧单 zone 取首 zone 会得到约 554Hz）Bounce 440Hz±5 → 选 Golden Stereo → 真实 Bounce 断言 `channels=2`、`channelFrequenciesHz[0]=440±5`、`[1]=880±8` → R0-BH 选 Golden Panned → 真实 Bounce 断言右声道 RMS>左声道×10、左声道<0.01、右声道 440Hz±5、整体 RMS 比 program 0 基线 0.35–0.75 → R0-BL 选 Golden Modulated → 真实 Bounce 断言右声道 RMS>左声道×3、右声道 440Hz±8、整体 RMS 比 program 0 基线约 `10^(-(100×100/127)/200)` ±25% → R0-BM 选 Golden Filtered → 真实 Bounce 断言整体 RMS 比基线 0.15–0.85（低通衰减）、左声道 440Hz±8 → R0-BQ 选 Golden ModEnv → 真实 Bounce 断言 early 段 RMS > late 段 RMS×3 且 late 段 RMS>0（ModEnv 关闭低通）→ 切回 Golden B 880 → 命令面板 `file:save` 等标题去脏后断言 `project.json` v11 的 `instrument.source='file:golden.sf2'`、`program=2`、`name` 含 `Golden B 880`、`media/instruments/golden.sf2` 存在 → 关闭重启重开工程无需重选 SF2 直接 Bounce 880Hz±8 且选择器恢复 8 个 preset → 删除工程内 SF2 文件重启重开出现“SF2 音色文件缺失”非阻塞 warning。
  - E2E-20 采样器缺失源/键区越界（R0-X）：打开 `采样器限制` 工程（sampler 引用 `missing_tone`）→ 点击采样器音色按钮 → `[data-sampler-error]` 显示“采样源缺失或尚未载入：Missing Tone” → 下拉选 `tone_a` 错误消失且试听无错误 → 最低/最高键设 `80/90` 点试听显示“超出键区 80–90” → 应用并 Bounce：48k/16bit/双声道/7.5s、peak<0.001、rms<0.0005（越界音符不发声）。
  - E2E-21 多轨录音与输入监听（R0-BJ）：新增 2 条音频轨均选 WASAPI 回环 → 监听按钮 `data-input-monitor` off→on 出现 warning“输入监听已开启”（含“耳机”）→ off → 两轨 `.mini-btn.r` 同时 active=2 → 开始录音后两轨 `[data-recording-preview]`、红轨头/红轨 2/2、REC 状态含 `2 轨` → 约 650ms 两轨各 1–4 块、播放 440Hz 1.5s 后再 1.75s 各增加 4–10 块 → 停止生成两个“录音”片段且预览清除 → Ctrl+Z 单步同时移除两片段、Ctrl+Y 恢复 → 保存 `project.json` 两条音频轨各含“录音”片段且两份媒体 WAV 时长>1.2s/peak>0.02/rms>0.005。
  - E2E-22 片段离线变速变调（R0-BN）：导入 440Hz/1.5s 音频 → 选中片段 → 命令面板 `timeStretch` 打开对话框（预览 1.50s）→ +12 半音保持时长 → 应用后离线 Bounce 3.5s/约 880Hz±10/peak>0.08/rms>0.02 → Ctrl+Z 撤销后 Bounce 恢复 440Hz±6/3.5s → 再设 2× 拉伸（预览 3.00s）→ 应用后 Bounce 5.0s±0.12 且仍 440Hz±6 → 保存工程片段时长约 3.0s 且 media WAV 约 3.0s/440Hz±6。
  - E2E-23 批量音频文件处理（R0-BO）：命令面板 `batchProcess` 打开面板 → 多选 `batch-a.wav`(440Hz/0.5s)/`batch-b.wav`(880Hz/0.5s)/`batch-bad.wav`(损坏文本) → 3 项列表 → 选择输出目录 → +12 半音 + 峰值标准化到 -1dBFS → 开始处理 → 汇总“完成 2/失败 1”，状态 `[done,done,error]` 且损坏项显示可读错误、出现重试按钮 → 输出 `batch-a_processed.wav`≈880Hz、`batch-b_processed.wav`≈1760Hz，均单声道（保持源声道）/48k/16bit/0.5s/峰值 0.8–0.95/有效 RMS → 关闭面板且无 console/pageerror。
  - E2E-24 golden WAV（EffectRegistry 离线 Process，R0-BR）：导入 440Hz/1.0s/幅度 0.25 WAV → 基线 Bounce → 命令面板 `processAudio` 打开处理片段对话框（`data-process-id=process:gain`、默认 noop 禁用应用、8 个算法选项来自 `effectRegistry`）→ 设增益 -6 dB（读数 `-6.0 dB`）→ 试听预览显示 `时长 1.00s`/`峰值 -18.0 dBFS` 并可停止 → 应用后 Bounce 峰值比 ≈ `10^(-6/20)`、时长 3.0s/440Hz → Ctrl+Z 撤销恢复基线峰值 → 切 `process:peakNormalize`（默认目标 -1 dBFS）应用 → Bounce 峰值比 ≈ `10^(-1/20)/0.25`、440Hz/3.0s → 切 `process:timeStretch` 设倍率 2（预计 `2.00s`）/变调 +12（`+12.0 半音`）→ Esc 取消不写工程 → 无 console/pageerror。
  - E2E-25 golden WAV（Process 多步链模板，R0-BS/R0-BT）：导入 440Hz/1.0s/幅度 0.25 WAV → 基线 Bounce → `processAudio` 对话框选内置模板 `builtin:boostSafe`（步骤 2、链摘要含增益/峰值标准化、step0 gainDb=-6 / step1 targetPeakDb=-1）→ 预览整链 `时长 1.00s`/`峰值 -1.0 dBFS` → 应用（步骤级异步进度/取消）后 Bounce 峰值比 ≈3.564、3.0s/440Hz → Ctrl+Z 恢复基线 → 重开自定义两步链（gain -12 + peakNormalize）保存模板 `我的两步链`（localStorage `mondo.processTemplates.v1` version 1/1 条）→ 真实保存对话框导出模板库 `mondo-process-templates.json`（`mondo.process-templates` v1/1 条）→ 关闭重开仍列出并加载该用户模板 → 删除走 ConfirmDialog 后 localStorage 0 条/下拉回 custom/草稿保留 → 真实打开导出文件合并导入，ConfirmDialog 预览 `含 1 个模板、2 个步骤`/`保留现有 0 个用户模板`，确认后 localStorage/UI 选项恢复 → 选内置模板 Esc 取消后 Bounce 仍基线峰值 → 批量处理选 `builtin:boostSafe` 处理源文件输出 `process-chain-source_tpl.wav` 1.0s/440Hz/峰值 0.85–0.94 → 无 console/pageerror。
  - E2E-26 golden WAV（Process 多片段/轨道作用域与收藏宏，R0-BU）：导入 440Hz/1.0s/0.25 WAV → 点击片段中心（playhead≈0.5s）→ `clip:splitAtPlayhead` 拆成 2 个音频片段 → `edit:selectAll` → 基线 Bounce 3.0s/峰值≈0.177 → `processAudio`：默认当前片段目标 1、切所选片段目标 2 → 点击收藏宏 `builtin:gainMinus6`（步骤 1 gainDb=-6）→ 应用后 Bounce 峰值比基线≈0.501（只处理一个会≈1）、3.0s/440Hz → Ctrl+Z 单步恢复两片段基线峰值 → 重开对话框：track 目标 2 / selected 目标 2 / current 目标 1 → Esc 关闭后 Bounce 仍基线峰值 → 无 console/pageerror。
  - E2E-27 缺失媒体重链（R1-A）：导入 220Hz/1.5s WAV → 保存工程后删除 `media/<mediaId>.wav` → 新建再打开工程出现“媒体文件缺失”warning 且 clip 占位仍在 → `file:relinkMissingMedia` 打开缺失媒体对话框（行含 mediaId/片段数）→ Esc 关闭不写工程 → 重开选择替换 440Hz/1.5s WAV 重链 → 对话框显示“没有缺失媒体”并关闭 → Bounce 440Hz/3.5s/可听 → Ctrl+S 写回媒体文件 → 清理通知后新建再打开同一工程无缺失 warning 且再次 Bounce 仍 440Hz 可听 → 无 console/pageerror。
  - E2E-28 崩溃恢复（R1-C）：导入 440Hz/1.5s/0.25 WAV → 等待 userData/recovery/snapshot.json 与 media 目录自动写入（编辑后 1.2s 防抖）→ 校验 snapshot version 1/sourceDir null → app.exit(1) 模拟异常退出（快照保留）→ 同 userData 重启出现恢复提示 → 恢复后对话框关闭/快照清除/clip 出现 → Bounce 440Hz/3.5s/可听 → 无 console/pageerror。
  - E2E-29 自动恢复偏好与最近工程管理（R1-C 收尾）：导入 440Hz/0.5s WAV → Ctrl+S 保存到隔离目录 → 首选项存储页最近工程列表显示工程路径 → 移除后列表为空并显示“暂无最近工程” → 首选项启动页自动恢复默认勾选/间隔 1200ms → 关闭自动恢复后添加轨道编辑等待 1.8s 不写恢复快照 → 重新开启设间隔 500ms 后再次编辑等待恢复快照写入 → 偏好提交后添加轨道编辑等待快照生成 → 无 console/pageerror。
  - E2E-30 崩溃恢复丢弃与 Esc（R1-C 收尾）：首次启动无恢复快照不误弹 → 导入 440Hz/1.5s WAV 等恢复快照写入 → 异常退出保留快照 → 重启出现恢复提示，Esc 丢弃后对话框关闭、快照清除、不恢复片段 → 再导入产生新快照并异常退出 → 重启点击“丢弃快照”按钮，对话框关闭、快照清除 → 再次重启等待 1.8s 不弹恢复提示 → 无 console/pageerror。
  - E2E-31 崩溃恢复正常退出（R1-C 收尾）：导入 440Hz/1.5s WAV 等恢复快照写入 → 正常退出触发 `before-quit` 清理恢复快照 → 同一 userData 重启等待 1.8s 不弹恢复提示且无片段 → 无 console/pageerror。
  - E2E-32 Save As/Revert（R1-D）：导入 440Hz/0.5s WAV → 改工程名保存目录 A → 加轨并改名 → Save As 到目录 B，断言 B 为新名称/2 轨、A 的 project.json 字节与 media 清单不变、B 进入最近工程 → 再次加轨→Revert 弹确认→Esc 取消保留 3 轨编辑 → 再 Revert 确认恢复 2 轨/标题去脏/撤销按钮禁用/磁盘内容不变 → Save As 到已有工程的目录 A 出现“覆盖”确认，Esc 取消后 A 不变。
  - E2E-33 音频导出（R1-D）：导入 440Hz/1.0s WAV → `exportAudio` 对话框默认预览整个会话 3.00s/48000Hz/16-bit/目标文件名 → 切时间选区无选区显示“没有时间选区”且导出禁用 → 设 44100Hz/24-bit 导出并校验 WAV 头与 24-bit 峰值/3.0s → MP3 320kbps 导出校验 MP3 头 → 所选片段导出 1.0s/440Hz → 所选轨导出 3.0s/440Hz → 详情页拖拽 10%–90% 选区后按选区导出约 0.8s/440Hz，源 WAV 未改写。
  - E2E-34 分轨与 MIDI/MusicXML 导出（R1-D）：导入 440Hz/1.0s 与 880Hz/0.5s 两条音频轨并命名工程“导出测试” → 整曲分轨 WAV 输出 `导出测试_01_stem-440.wav`/`导出测试_02_stem-880.wav`（共用 3.0s 会话长度；分别 440Hz/880Hz、峰值可闻）→ 分轨 MP3 输出同名 `.mp3` 且通过 MP3 头校验 → 选第二片段所在轨导出 selectedTracks 为 2.50s/880Hz（排除第一轨）→ 导入 A4 MIDI 后导出 SMF（MThd/MTrk + 0x90/69 note-on）与 MusicXML（`score-partwise` + `<step>A</step>` + `<octave>4</octave>`）。
  - E2E-35 SourceMedia/schema v11（R1-B）：复制同内容 WAV 为 dup-a/dup-b 并先后导入 → 通知“复用已有媒体” → 保存断言 `project.json` version 11、media 仅 1 条（id/name/file/duration≈0.5/sampleRate=48000/channels=1/bitDepth=16/checksum 16hex）、两 clip 同 mediaId、磁盘仅 1 个 media WAV 且 440Hz/0.5s/16bit/单声道可解析 → 撤销到 1 clip 保存仍为同 mediaId → 重做到 2 clip 保存引用不变 → 清空片段保存后 `project.json` media 为空且磁盘旧文件保留 → 无 console/pageerror。
  - E2E-36 R2-A 媒体服务（`media.e2e.mjs`）：真实对话框 `openVisualFiles` → preload IPC `importVisualMedia` 流式复制 staging/工程 media（sha256/进度/源文件只读）→ 同内容改名校验复用 → `mondo-media://media/<token>` `<video>` 加载/Range 206/缩略图 → 图片/链接导入 → 540p 代理（960×540 无音轨）→ 内嵌音频提取并转正受管音频 SourceMedia；无 console/pageerror。
  - E2E-37 R2-A 视频工作区（`video.e2e.mjs`）：真实导入视频/图片 → 手动代理切换 → 预览 WebGL2/Canvas2D 像素 → 播放/暂停时间推进与内嵌音频 → 检查器 X/不透明度/翻转/重置 → 标尺 seek/分割/删除/撤销/缩放/多选/右键菜单 → 提取音频默认静音并切音频工作区；无 console/pageerror。
  - E2E-38 R2-A 保存/另存/重开/缺失重链：保存 A/另存 B（A 原目录字节不变、B 复制媒体）→ 重开恢复 `video` 视图/参数 → 删除视频媒体后重开 warning+占位 → 重链替换→预览恢复→保存写回；移除图片媒体确认/Esc/撤销；无 console/pageerror。
  - E2E-39 R2-A MP4 导出/取消：360p/30fps/CRF30 1.5s 视频 → 真实保存对话框 → MP4 ffprobe h264/yuv420p/640×360/45 帧/AAC 48k stereo/红色抽帧/440Hz；对已有目标文件导出→取消→旧目标 `OLD-CONTENT` 保持且无 `.tmp.mp4` 残留；无 console/pageerror。
  - E2E-40 R2-A 提取后无双声：提取 880Hz 视频→默认静音原视频→切音频工作区删除独立 AudioClip→回视频导出无音频流/30 帧/蓝色抽帧；无 console/pageerror。
  - E2E-41 R2-A 视频崩溃恢复：未保存视频导入并加时间线→恢复快照 schema v13→异常退出→同 userData 重启恢复→`video` 视图/staging 媒体预览红帧；无 console/pageerror。
  - E2E-42 R2-A 交互/偏好：首选项默认画布 1280×720@25 → `file:new` 后视频工作区显示对应画布；导入视频/`video:addTrack`/媒体卡拖入轨道/`video:duplicateSelected` 后撤销/`video:deleteSelected` 后 `edit:undo`；最大缩放 `Shift+滚轮` 横向平移 `scrollLeft > 0`；无 console/pageerror。
  - E2E-43 R2-A 提取音频入口/目标轨/进度取消控件：加入时间线两个视频片段 → 命令面板新增空音频轨 `音频 1` → 检查器目标音频轨下拉选择 `音频 1` → 提取时 MutationObserver 断言共享进度/取消控件可见、默认静音/链接、结果消息、切音频工作区出现 `音频 1` 与提取片段 → 返回视频工作区右键第二片段出现「提取音频」并执行（再次捕获进度/取消控件）→ 切音频工作区共 2 个非 MIDI 片段且出现新轨 `extract-context.mp4 音频`；无 console/pageerror。
  - E2E-44 R2-B 视觉编辑：红图亮度滤镜走 WebGL2 基础调色 shader 且像素变暗→混合模式/关键帧增设、数值修改、SVG 曲线圆点拖拽、加第二点、删除→色度键抠红（切 Canvas2D）→椭圆蒙版→滤镜+蒙版导出 360p/30fps 1s MP4 并 ffprobe/抽帧断言中心红偏暗与角落近黑；无 console/pageerror。
  - E2E-45 R2-B3/B4 音频桥增强：主视频速度 2×+倒放+速度曲线启用提取→检查器响度（RMS/峰值/近似 LUFS 非认证）→自动闪避应用→节拍点添加 + 本地节拍检测按钮反馈/时间线标线→保存 schema v13 断言视觉 speedCurve 2 点/linked audio `playbackRate=2/reverse=true`/轨道 volume 自动化/beatMarkers→导出对话框 `small360` 预设与响度提示；无 console/pageerror。
  - E2E-46 R2-C1 字幕传统核心：导入红色图片与 SRT（2 条）→自动创建字幕轨/文本片段→预览 CPU Canvas2D 黄色字幕像素→编辑文本/应用字幕样式预设/字号→批量应用到全部字幕→添加手动文本片段→保存 v14 断言字幕轨/文本/样式→导出 SRT 与 VTT 检查时间戳和内容→导出 360p/30fps MP4（144 帧）抽帧断言黄色字幕像素；无 console/pageerror。
  - E2E-47 R2-C2/C3/C4 语音服务：首选项独立语音页显示离线 mock 并测试连接成功→导入含 440Hz 音频的视频→ASR 选择来源/服务，发送范围/离线提示可见→识别预览可编辑文本/起止/删行→校对后接受写入字幕轨+转写文档→保存 v14 断言 transcripts/provider/字幕文本→undo/redo 验证单事务→从字幕检查器打开 TTS 预选文本→刷新音色列表→试听合成不写工程→接受生成音频轨/片段（保存断言 `origin.kind=generated`）→导出 360p/30fps MP4（45 帧）含 AAC 音轨且提取音频 RMS 非静音；无 console/pageerror。
  - E2E-48 R2-D1 完整调色：导入红图→新增调整层（最上层轨道）→HSL 去饱和变灰→重置→导入 `.cube` 反转 LUT 预览变青→保存 v14 断言 `colorLuts`/adjustment/colorGrading.lutId→导出 360p/30fps 5s MP4（150 帧）抽帧中心像素一致；无 console/pageerror。
  - E2E-49 R2-D2/D3 转场预设与源入点滑移：导入视频→拖右裁剪缩短片段→转场预设 zoom-in 断言类型/位置/时长→滑移源入点 0.4s 保持时间线起点→保存断言 transition/sourceIn→undo 两次恢复；无 console/pageerror。
  - E2E-50 R2-C1/C5 字幕增强：导入红图与含填充词/长停顿/重复的 SRT→不存在的字体提示回退→关键词高亮绿色像素→动画预设/手动双语→样式模板包导出/改字号/导入恢复→取消烧录导出 MP4+SRT sidecar（sidecar 含双语、画面无字幕像素）→打开字幕校对工作区，本地规则生成候选/CutPlan 预览→接受单事务波纹删减→仅剩首条字幕且 undo 恢复；无 console/pageerror。
  - E2E-51 R2-D 复合片段/预合成：导入红图→打包为复合片段（原片段移除）→嵌套预览红色→打开内部编辑器把内部图片不透明度改 0.5→预览变暗→保存 v14 断言 `precomps` 嵌套轨道/片段与 compound `precompId`→导出 360p/30fps 2s MP4（60 帧）中心像素与预览一致；无 console/pageerror。
  - E2E-52 R2-D 批量导出：导入 1s 红图→批量导出对话框多选 `small360` + `fast720`→选择输出目录→顺序导出 2 文件→ffprobe 断言 640×360/30 帧与 1280×720/30 帧及文件名后缀；无 console/pageerror。
  - E2E-53 R2-D 多序列/本地搜索/模板包/诊断：导入红图与 SRT→本地搜索命中并定位→字幕样式捕获/改字号/应用恢复→效果预设捕获（zoom-in）/导出本地模板包/删除/导入恢复/应用→多序列新建空白切换（时间线清空）→切回主序列恢复片段→工程诊断模态断言活动序列/片段数/Canvas2D 后端/原因/缓存统计→保存 v14 断言 `activeSequenceName` 与 `visualSequences`；无 console/pageerror。
  - E2E-54 R2-D 高级传统：导入两个视频→多机位切点 0.5s 切机位 2 生成新视频轨并撤销→钢笔蒙版路径关键帧计数 + 追加组合蒙版 subtract；无 console/pageerror。
  - E2E-55 R2-G 长素材与 4K：导入 125s/720p 长素材与 4K 视频→自动生成预览代理（720p）且长素材低分辨率不放大、预览代理标记/长素材提示消失；125s 内嵌音频提取为 48k stereo PCM WAV（>20MB）并验证缓存统计与按桶清理；代理生成取消无 `.tmp`/目标残留；无 console/pageerror。
  - E2E-56 R2-G2 视觉合成性能：打开 schema v14 视觉性能夹具（5 轨/6 片段：蒙版/滤镜/字幕/调整层/复合片段）→ 进入视频工作区/预览→播放 60 帧 rAF 采样断言预算（avgFps > 5、maxFrameMs < 800）并输出 `MONDO_VISUAL_PERF`；无 console/pageerror。
  - E2E-57 R2-F/G 完整多序列（视觉+音频/MIDI）：主序列导入 440Hz 音频→新建空白序列→导入 880Hz 音频并 Bounce 断言 880Hz→切回主序列恢复音频并 Bounce 断言 440Hz→保存 v14 断言活动 tracks 音频片段与后台序列 audioTracks/midiClips 及媒体保留；无 console/pageerror。
- [x] A4 `pnpm build`：生产构建通过（允许既有 Bounce 动态导入警告）。
- [x] A5 `pnpm audit:capabilities`：生成 `docs/audit/command-inventory.md` 与 `tests` 中 CMD 注册审计一致（198 命令 / 15 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 `capabilityRuntime` 227 项 = 198 命令 + 29 AI 工具；AI 工具表含暴露/需预览/文档锚点/手动路径）。
- [x] A6 `qualityContract`（随 `pnpm test`）：`src`+`electron` 产品源码无空 catch / 空块注释 catch；无 `.catch(() => undefined/null/false/true/0/''/{})` 静默拒绝；扫描 >100 个按钮中图标按钮均有 `title`/`aria-label`/`aria-labelledby` 或 `data-command-id`。
- [x] A7 Windows 安装包（2026-12-22；2026-12-23 R2-A/R2-B/R2-C 更新）：`pnpm build:installer:stage` 暂存守卫通过（app.asar 仅编译运行时条目，无源码/map；extraResources 含 `lamejs`、`media-tools` 二进制与 `LICENSE-NOTICE.txt`/`COPYING-GPL-3.0.txt`）；`pnpm build:installer` 产出最新 `release/Mondo-Setup-0.1.0.exe`（**118.1 MB / 123,831,097 bytes**，含 FFmpeg/ffprobe 侧车；R1 为 81.2 MB）；解包版与静默安装版均成功启动并完成主进程 MP3 编码与媒体工具链加载/视频工作区进入；R2-C 安装版 smoke 重新执行通过（输出 MP4 17,114 bytes，h264/640×360/30 帧/AAC 48k stereo）；静默卸载退出码 0 且隔离安装目录移除；详见 `docs/discuss/20261222-打包Windows-NSIS安装包执行记录.md` 与 R2-A/R2-B/R2-C 执行记录。未签名/无自动更新限制延续。
- [x] A7 后续更新（2026-12-23）：最新 `release/Mondo-Setup-0.1.0.exe` **118.1 MB / 123,856,321 bytes**；`node scripts/check-installer-lifecycle.mjs` 通过（隔离安装→覆盖升级→安装版 smoke→静默卸载；安装目录移除、独立用户数据目录标记保留；`nsis.deleteAppDataOnUninstall=false`）；安装版 smoke 含诊断/多序列/批量导出。

## B. 启动、菜单、窗口与可发现性（人工为主）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| B1 | 启动主窗口不白屏、标题正确 | 启动生产/开发应用；窗口出现、标题含 Mondo、点击菜单无报错；E2E-1 自动覆盖基础 | 自动+人工 | [x] E2E-1；视觉待人工 |
| B2 | 10 个顶层菜单项可展开，长菜单不截断 | 逐个点击文件/编辑/多轨/片段/效果/收藏/视图/助手/窗口/帮助；面板在视口内可滚动；禁用项有原因/不假入口 | 人工 | [ ] 自动 E2E-1 验证主菜单/视图菜单来自 CapabilityRegistry（含视图切换项）与禁用原因 tooltip；E2E-2 验证右键菜单操作项来自 CommandSummary；主菜单/视图/右键/工具栏提示已统一，效果菜单 reverbBus 入口与整菜单人工走查待补 |
| B3 | 菜单展开后悬停其他一级自动切换 | 点“效果”→悬停“视图/帮助”自动切换内容；移出菜单栏+面板关闭；未展开时悬停不打开 | 自动+人工 | [x] E2E-1 自动；人工待体验 |
| B4 | 弹窗/浮层焦点、Esc、外部点击、z-index 一致 | 首选项/关于/快捷键/右键菜单/旋钮弹层：Esc/外部点击关闭、不被轨道/面板裁剪、位置在视口内 | 人工（部分自动） | [ ] E2E-2 覆盖旋钮弹层；E2E-10 验证应用内确认弹窗初始焦点/Tab 焦点陷阱/Esc 取消与焦点归还；全部 20 个 `modal-backdrop` 弹窗接入 `useModalFocus`（合同测试兜底）；`modalEscapeContract` 扫描所有 modal-backdrop 具备 Esc 并禁止阻塞 alert/confirm；人工视觉走查待补 |
| B5 | 命令面板/搜索长尾命令 | 无鼠标全键盘可搜索中文/英文/分类并执行；禁用项显示原因；Ctrl+Shift+P 打开、Esc 关闭 | 自动+人工 | [ ] 自动 E2E-3 已覆盖核心（搜索/禁用原因/执行/Esc/重复上次动态标签）；人工体验/长列表视觉待走查 |
| B6 | 重复上次命令 | 执行可重复编辑/效果/视图命令后 `edit:repeatLast`（`Ctrl+R`）显示“重复 <中文标签>”并再次执行；无目标/目标禁用显示原因且不执行；非可重复命令不覆盖目标 | 自动+人工 | [x] 自动 repeatLast 单元 3 项 + E2E-3（`新增音频轨` 重复新增第二轨）；人工快捷键体验待走查 |
| B7 | 操作记录 / Provenance 审计视图、导出与恢复 | 命令面板/编辑菜单打开只读操作记录；显示来源（手动/处理/Agent/系统）、状态（已接受/已拒绝/已过期）、时间、diff 摘要与参数；可导出 JSON；跨重启恢复最近记录；Esc/背景/关闭按钮关闭；不修改工程 | 自动+人工 | [x] 自动 TransactionHistoryDialog SSR 2 项 + transactionExport 2 项 + transactionLogPersistence 2 项 + E2E-4（`manual/accepted` 工程设置条目、导出 `transaction-history.json` 内容断言、Esc）+ E2E-14（应用级 localStorage 跨重启恢复最近 100 条、损坏存储容错）；不写入工程 schema |
| B8 | 统一通知 / 错误反馈 | 警告/错误/成功以非阻塞 toast 显示，含消息/detail/关闭按钮，自动消失或可手动关闭；不再使用阻塞式 `window.alert`；命令派发异常有可见错误通知 | 自动+人工 | [x] 自动 notificationStore 4 项 + NotificationHost 1 项 + E2E-4（空工程导出 warning toast、原生 dialog 数为 0、关闭消失）；`src` 内 `window.alert` 0 处；人工视觉体验待后续 |
| B9 | 统一确认弹窗与焦点归还 | 未保存新建/关闭/恢复与删除文件等确认改为应用内 `alertdialog`；取消/确认/Esc/背景行为正确；打开时聚焦取消、Tab 焦点陷阱、关闭后焦点归还原元素；不触发 Electron 原生 dialog | 自动+人工 | [x] 自动 confirmStore 2 项 + ConfirmDialog 2 项 + E2E-10（脏工程 Ctrl+N 取消保留/焦点归还/确认新建、原生 dialog=0）；`src` 内 `window.confirm` 0 处；全部 20 个 `modal-backdrop` 弹窗接入 `useModalFocus`，`modalEscapeContract` 强制焦点与 Esc 合同 |
| B10 | ErrorBoundary 兜底 | React 未捕获错误不白屏；显示可读错误信息、堆栈与 Reload / Copy error 恢复按钮；记录 console 崩溃日志；无错误时正常渲染 | 自动+人工 | [x] 自动 ErrorBoundary 3 项（派生错误状态、`[mondo] renderer crash:` 日志、兜底界面与按钮、正常渲染 children）；真实触发白屏恢复人工体验待后续 |

## C. 工程、媒体、保存与导出（R1 重点）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| C1 | 新增空音频轨/MIDI 轨（工具栏/菜单/右键） | 空白多轨区域或左侧空白右键可新增音频/MIDI 轨；空工程右键可用；不导入占位素材；轨道右键可复制/删除目标轨道 | 自动+人工 | [x] E2E-2（空白右键新增 + 轨道右键复制命令真实执行）+ contextCommands 2 项单测；工具栏路径复用命令但待补点击验收 |
| C2 | 保存→新建→打开往返 | 有音轨/输入设备/速度的工程保存后 `project.json` schema 正确，重新打开轨道/设置还原 | 自动+人工 | [x] E2E-3 核心往返 |
| C3 | 自动保存/崩溃恢复/脏状态确认 | 开启恢复启动工程；修改未保存关闭有确认；异常退出后恢复提示可用 | 人工 | [ ] R1-C 首切片已补：`userData/recovery` 恢复快照自动写入（脏工程变更 1.2s 防抖；媒体+SF2+snapshot.json 原子落盘；正常退出清理）；启动 `RecoveryDialog`（恢复/丢弃/Esc/焦点合同）；恢复置未保存工程并清理快照；E2E-28 app.exit(1) 异常退出→同 userData 重启→恢复→Bounce 440Hz/3.5s；自动恢复偏好开关/间隔 `state.json` + 首选项启动页控件；最近工程完整列表（名称/路径/时间/目录缺失标记/打开/移除/清空）；E2E-29 覆盖偏好关/开与间隔 500ms 对快照写入影响 + 最近工程移除；E2E-30 Esc/丢弃按钮清快照及重启不误弹；E2E-31 正常退出 before-quit 清理快照与重启不误弹；E2E-32 Save As 原目录不变/冲突覆盖确认/Revert 脏确认/Esc 保留/撤销栈重置 |
| C4 | 缺失媒体可见并可重新链接 | 删除/移动工程 media 后打开工程：列出缺失媒体、可定位/重链/保留占位，不静默丢片段 | 自动+人工 | [ ] R1-A 首切片已补：打开工程按 mediaId 聚合缺失音频媒体并保留 clip 占位 warning；`file:relinkMissingMedia` + `MissingMediaDialog` 列出缺失条目/引用片段数，选择替换 WAV 后 all 引用 clip 附着缓冲（保留 offset/钳制时长），Bounce 恢复并可保存写回媒体；`mediaModel.test.ts` 7 项 + E2E-27 真实删 media→warning→Esc→重链 440Hz→保存→重开无缺失；缺失媒体定位/单个 clip 差异替换/批量重链/自动恢复待后续 |
| C5 | 导入音频/MIDI/MusicXML/SF2 全格式冒烟 | WAV/MP3、MIDI、MusicXML、SF2 导入后媒体/轨道/MIDI/乐谱/音源正确，错误文件有可读提示 | 人工 | [ ] E2E-7/8 自动覆盖 WAV/MIDI 导入（均走事务）；MusicXML/SF2/MP3/错误文件与真实流程待 R1/R6 验收 |
| C6 | 导出混音/分轨/选区 WAV/MP3/MIDI/MusicXML | 导出文件可被独立播放器/解析器读取，与实时播放电平/时长一致；取消/进度/覆盖提示正确 | 自动+人工 | [ ] E2E-7/8/11 已自动断言整曲 WAV 导出（音频 clip、MIDI 内置合成器、效果链反相双 Bounce 波形反相关）48k/16bit/立体声/时长/440Hz±4/peak/rms；E2E-12 断言 MIDI 片段渲染音频轨落盘媒体 WAV（440Hz/双声道/约 2.5s/peak/rms）；E2E-13 断言编辑器波形选区导出 WAV（16bit/单声道/约 1.2s/440Hz）；R1-D E2E-32/33/34：`ExportAudioDialog` 预览范围/格式/时长/大小估算与错误，导出 WAV 16/24bit 44.1/48k、MP3 192/320kbps、整曲/选区/所选片段/所选轨（2.5s 过滤验证）、整曲分轨 WAV/MP3 命名与目录选择（同会话长度对齐）、MIDI SMF 与 MusicXML 产物解析校验；独立播放器/人工听感一致性仍待抽检 |
| C7 | 采样率口径 | 工程采样率/引擎/录音/Bounce/导出/项目设置显示一致 | 自动+人工 | [x] R0-AJ 已修：`DEFAULT_SAMPLE_RATE=48000` 贯穿 createProject/AudioEngine/Bounce/Recorder/导出回退与设置弹窗初始值；trim 过零点窗口按实际采样率换算；`clip.test.ts` 4 项 + E2E smoke 保存断言 `project.json` `sampleRate=48000`；旧 44.1k fixture 仍兼容；硬件原生采样率/延迟显示待 BUG-001 人工 |
| C8 | 工程设置单事务 | 修改名称/速度/拍号/调性后确定生效；一次 Ctrl+Z 同时回退；`project.json` 保存正确 | 自动+人工 | [x] 自动 E2E-4 + transactionService 单元测试；保存路径由 E2E-5 覆盖 |
| C8b | AI/导入/渲染单事务 | AI 多动作工具、导入音频/MIDI/MusicXML 与 MIDI 渲染音频轨折叠为单个撤销步骤；`{ok:false}`/异常回滚不残留；来源日志记录 agent/manual | 自动+人工 | [x] 自动 projectTransaction 5 + toolsTransaction 2 + E2E-8 导入单步撤销重做 + E2E-12 MIDI 渲染单步撤销重做；AI 真实面板对话流程待 R7 人工验收 |
| C9 | SourceMedia 模型与 schema v11 | 媒体元数据可查/共享引用；相同内容查重复用；撤销重做/保存引用稳定；未引用媒体识别清理；v1–v10 迁移与 v11 往返 | 自动+人工 | [x] R1-B：`SourceMedia` 运行时 `Project.media` + 持久化 v11（id/name/file/duration/sampleRate/channels/bitDepth/checksum）、`migrateV10ToV11` 补全旧 media 表、v1–v11 fixture 迁移矩阵 `schemaHistory.test.ts` 12 项、`mediaModel.test.ts` 7 项（checksum/WAV 元数据解析/ID 分配/查重/未引用清理）；相同内容导入复用已有 mediaId 并通知；保存仅持久化被引用 media（磁盘旧文件不删除、缺失媒体占位元数据保留）；`AudioEngine.clearBuffers` 防旧缓存掩盖缺失；E2E-35 真实产物/撤销重做/清理；历史 v10 fixture 由 E2E-18/19/性能等继续回归 |

## D. 首选项与音频硬件（R2 重点）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| D1 | 首选项完整分类 | 常规/外观/音频硬件/声道映射/播放录制/自动保存/设备/多轨编辑/效果/媒体缓存/标记元数据/时间显示/AI/快捷键等页签可打开、可重置、保存后重启保留 | 人工 | [ ] 待 R2.1（当前支持启动/音频硬件/配置与元信息/MIDI 输入/AI 助手，R0-AK 新增音频硬件页；其余分页与重置持久化待补） |
| D2 | 设备检测/启用禁用/默认配置 | 音频硬件页列出输入输出设备（名称+稳定 id+通道/采样率能力）；启用/禁用/默认输入输出/时钟/采样率/延迟/声道映射；热插拔刷新；测试音/电平/回环诊断有结果；不伪造 MME/ASIO | 人工 | [ ] R0-AK 已实现输入/输出设备清单/引擎诊断（状态/采样率/基础与输出延迟/输出声道）/440Hz 测试音/刷新/输出 setSinkId 切换（E2E-1 自动覆盖 48000Hz 诊断与刷新）；R0-AL 默认输入/输出偏好持久化 `~/.mondo/state.json`、启动应用输出偏好、录音未指定轨道输入时使用全局默认输入、热插拔刷新与不可用已保存输出回显；R0-AM 设备启用/禁用复选框与 `disabledAudioInputIds/disabledAudioOutputIds` 持久化、禁用当前默认清空偏好、TrackHeader 过滤禁用输入并显示“已禁用设备”、TransportBar 拒绝已禁用轨道输入（E2E-1 禁用回环重开仍禁用/重新启用）；R0-AN 诊断自检（设备枚举/输入输出设备/引擎采样率/延迟/输出路由/已保存偏好/禁用设备/时钟源逐项 ok/warn/error）+ 左右声道 StereoPanner 测试音（E2E-1 运行自检断言 48000Hz/clock/media-devices 与左右声道消息）；R0-BK 延迟模式（interactive/playback，写入 `state.json` 并经 latencyHint 应用，`setLatencyMode` 播放/录音中拒绝、非播放时重建 AudioContext）与引擎报告延迟标定（基础/输出/合计 ms + 估算输出缓冲帧数，非声学往返测量）、输入声道映射 auto/swap/left-both/right-both（Recorder 停录组装 AudioBuffer，单声道设备处理）、时钟源明确固定 Web Audio 主时钟；E2E-1 自动验证标定/延迟模式/声道映射偏好与重开持久化；剩余声学往返标定、真实多声道/USB 麦人工验收待 R2.2（BUG-001/BUG-008） |
| D3 | 轨道输入引用已配置设备 | 首选项禁用某设备后随轨迹选择器不再可选；默认/断开状态明确；已保存设备断开保留值并提示 | 自动+人工 | [ ] 当前轨道头枚举真实设备；R0-AL 全局默认输入在轨道未指定输入源时生效；R0-AM 首选项禁用设备后轨道选择器过滤并保留“已禁用设备：<label>”（录音入口拦截并报错）；设备断开保留值/热插拔状态提示与设备配置持久化完整联动待 R2.3 人工验收 |
| D4 | 真实麦克风录音 | 选择 Realtek 内置麦 → R 预备 → 录音（预备拍/计数）→ 停止生成片段、保存重载播放有声音 | 硬件人工 | [ ] 待真实麦克风人工验收（BUG-008） |
| D5 | Stereo Mix / USB 麦克风 | Windows 启用立体声混音并确认出现在设备列表；USB 麦接入后出现并可录；分别保存重载 | 硬件人工 | [ ] 待设备可用时人工验收（BUG-008） |
| D6 | 回环虚拟输入 | 选择“系统声音回环 (Windows WASAPI)”可录入系统输出；录音时红轨/每 250ms 录音块刷新增长波形与推进屏幕滚动（R0-BI）/计时，停止成“录音”片段，WAV 非静音；R0-BJ 两条音频轨可同时 R 预备、回环同时采集、一次撤销/保存两 WAV，输入监听开关含防啸叫提示 | 自动+人工 | [x] E2E-6 单轨（含分块预览 1–4 块/1.75s 增加 4–10 块断言）与 E2E-21 双轨同时录音/监听提示/单事务撤销/双 WAV 自动通过；多物理输入与监听听感待人工确认（BUG-008） |

## E. 波形编辑、工具、选区、标记、对齐（R3/R4）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| E1 | 波形详情选区/播放选区/播完停止 | 选择范围、播放仅选区、播完自动停；点击定位、通道显示切换/颜色 | 人工 | [ ] 待 R3.4 完善 |
| E2 | 工具切换与编辑 | 工具条切换移动/剃刀/滑动/时间选区/框选；光标与叠加层同步；状态机测试 | 自动+人工 | [ ] 待 R3.2 实现 |
| E3 | 剪贴板/编辑动作 | 复制/粘贴/粘贴到新文件/混合粘贴/交叉淡化粘贴/删除/波纹删除；多剪贴板槽 1–5（如实现） | 自动+人工 | [ ] 待 R3.3 |
| E4 | 标记与对齐/过零 | 添加/移动/重命名/颜色/删除标记、上下一标记跳转；对齐标尺/标记/剪辑/循环；过零调整/吸附 | 自动+人工 | [ ] 待 R3.5/R3.6 |
| E5 | 时间显示与状态栏 | 切换十进制/SMPTE/采样/小节拍/自定义；状态栏字段显隐并持久化 | 人工 | [ ] 待 R3.7 |

## F. 多轨编排、剪辑、混音、工作区（R4 重点）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| F1 | 触摸板手势 | 多轨区双指滑动=平移（不缩放）；Ctrl+捏合/Ctrl+滚轮=以指针为锚缩放；左面板上下滑=调整轨高 | 自动+人工 | [x] `arrangeNavigation.test` + E2E-2 轨高；真机触摸板待人工 |
| F2 | 轨道头自适应与弹层 | S/M/L 各高度无重叠/横向溢出；音量弹层不被裁剪；声像弹层横向 L100—C—R100 拖值生效 | 自动+人工 | [x] E2E-2；其他状态（超窄窗口等）后续回归 |
| F3 | 剪辑分段/移动/循环/分组/锁定/唯一拷贝等 | 复选框拆分/合并/分组挂起/取消组/锁定/循环/编辑源文件/链接媒体/置顶置底；保存重载一致、撤销正确 | 人工 | [ ] 待 R4.3 逐项验收（部分命令已存在，状态待审） |
| F4 | 淡入淡出/交叉淡变/关键帧包络/自动化 | 预设/手柄编辑、自动交叉淡化、剪辑增益/声像/效果关键帧、轨道自动化曲线；实时与 Bounce 一致 | 自动+人工 | [ ] E2E-9 已自动验证轨道音量/声像自动化真实编辑器取点、单事务接受/撤销重做与离线 Bounce 包络一致；淡入淡出/交叉淡变/关键帧/实时回放一致性待补 |
| F5 | 混音器/总线/路由/电平表 | 每轨通道条、发送、总线/主输出；电平表范围/峰值保持/重设；输入输出路由与轨道头同步；无爆音/断链 | 人工 | [ ] 待 R4.1/R4.5（现有效果链基础需验收） |
| F6 | 工作区/视图/窗口 | 工作区预设保存/重置；面板显隐/布局恢复；缩放/时间显示/波形通道/状态栏/测量表；切换视图不丢状态 | 自动+人工 | [ ] 待 R4.6（当前部分存在） |
| F7 | 节拍器 | 启用/静音/音量/模式编辑/多种声音/预备拍与录音同步/输出路由 | 人工 | [ ] 待 R4.8 验收（部分存在） |

## G. 效果、收藏、批处理与分析（R5 重点）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| G1 | 现有基础效果链与混音分析 | 添加 EQ/压缩/增益/声像/反相，实时听感与 Bounce 一致；旁路/移除/参数更新不打断播放；保存重载保留 | 自动+人工 | [ ] 既有能力待当前版本人工验收（部分单测） |
| G2 | EffectRegistry 与离线处理事务 | 实时效果与 Process 分离；处理可预览/应用/取消/撤销；作用域 clip/track/bus/master；参数曲线/预设 | 自动+人工 | [ ] R0-BR 首切片已补：`EffectRegistry` 17 实时 + 3 离线 Process、片段处理对话框预览/应用/取消/Esc/单步撤销、`clip:processAudio` 命令+右键菜单、批处理共用内核；E2E-24 真实 Bounce 增益/撤销/峰值标准化/取消。R0-BS 已补：5 个新离线算法（DC 偏移/淡入淡出/反转/声道转换/RMS 标准化，共 8 个）；`processChain` 多步链（规范化/顺序执行/时长估算/4 内置模板）+ `processTemplateStore` 应用级 localStorage 用户模板（保存/重载/删除 ConfirmDialog/上限/容错）；`AudioProcessDialog` 多步链/模板 UI（保持单步兼容）；`EffectRack` 全部面板滑块消费 registry 参数元数据；`BatchProcessDialog` 模板复用链内核；E2E-25 真实 Bounce 多步链顺序/模板往返/批量模板/取消不写工程。R0-BT 已补：`applyProcessChainAsync` 步骤级进度/取消（步骤边界让出事件循环/检查取消，取消不写工程）；`AudioProcessDialog` 进度条/取消处理按钮/取消状态；模板库 JSON（`mondo.process-templates` v1）导出/合并导入/替换导入（预览模板数/步骤数 + ConfirmDialog，仅用户模板，parse 容错）；Store `exportLibraryJson/importLibrary`；E2E-25 扩展真实导出模板 JSON → 删除 → 打开文件合并导入恢复。R0-BU 已补：Process 作用域（当前片段/所选音频片段/当前轨全部音频片段，`resolveProcessTargetClipIds` 纯函数）；Store `applyClipsProcessChain` 多片段顺序异步/片段+步骤进度/取消/单事务更新；8 个内置收藏宏（normalizeMinus1/3、gainMinus6、rmsMinus18 等）+ `AudioProcessDialog` 收藏宏 chips/作用域 select/目标摘要/多片段进度；`processScope.test.ts` 2 项；E2E-26 真实拆分/全选/所选 2 片段 -6dB/单步撤销恢复/作用域目标数/Esc；真实听感/选区局部/轨道总线会话作用域/样本级中断/参数曲线与更多算法待 R5.1 后续 |
| G3 | 分类效果逐波验收 | 生成/振幅动态/延迟回声/滤波均衡/调制/降噪恢复/混响/立体声/时间变调各效果有 fixture 指标、参数说明与听感验收 | 自动+人工 | [ ] 待 R5.2–R5.8 分波次 |
| G4 | 收藏夹宏 | 内置宏（标准化/电话语音/限幅/升降调/降噪/淡入淡出等）+ 用户录制/编辑/排序/删除/导入导出/应用范围 | 自动+人工 | [ ] 待 R5.9 |
| G5 | 批处理 | 队列、处理链、输出格式/命名、进度/取消/失败报告、结果可打开 | 自动+人工 | [ ] 待 R5.10 |
| G6 | VST/插件边界 | 菜单/帮助不存在可点击假插件；明确内置效果替代说明 | 人工 | [ ] 待 R5.11 文档/帮助同步 |

## H. MIDI、演奏台、乐谱桥、采样器/SF2（R6 重点）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| H1 | 采样器全链路 | 从片段/文件创建→编辑器打开→改 root/键区/ADSR/cutoff/gain→试听不同键→钢琴卷帘/演奏台播放→实时与 Bounce 非静音且音高关系正确→保存重载源媒体恢复→换源/缺失源/撤销错误路径 | 自动+人工 | [ ] 自动化 R0-U/R0-X 已收口：换源 440→880Hz、Root note 60→72、Bounce 880→1760→880Hz、保存重载、键区门控（`triggerSampleNote`+LiveInstrumentRuntime）、缺源/越界 alert 反馈、换源释放旧 voice 用新 buffer、越界 Bounce 静音（sampler 3 + liveInstrumentRuntime 11 + golden E2E-18/20）；真实 MIDI 键盘/硬件监听与人工演奏台/钢琴卷帘听感待 BUG-008 人工矩阵 |
| H2 | SF2 与内置合成器/GM 鼓组 | 加载用户 SF2/Program/Bank/卸载/缺失提示；内置合成预设与鼓组在轨道/演奏台/Bounce 一致；真实 USB MIDI 人工验收 | 硬件人工 | [ ] R0-W/AE/AF/AG/AH/BH/BL/BM/BQ 已补：真实 SF2 RIFF/pdta 解析、多 zone keyRange/velRange/overridingRootKey、stereo linked sample、实时多层 zone 叠加、igen 48 initialAttenuation 与 igen 17 pan 静态增益/声像、显式 pmod/imod 调制器（Velocity/Key 源、concave/convex 曲线 → attenuation/pan/coarse/fine tune/filterFc/filterQ；含 instrument 全局 zone 与实时 pitchOffset）、igen 8/9 initialFilterFc/Q 低通 Biquad 滤波与 Note-On 默认调制器（velocity→attenuation 960cB concave、velocity→filterFc -2400c linear；默认 cutoff≥13400 且 Q=0 bypass）、R0-BQ ModEnv/ModLFO/VibLFO 包络/LFO（igen 5/6/7/10/11/21–30 timecents/absolute cents 解析、ModEnv delay/attack/hold/decay/sustain/release 曲线与实时 ADSR、ModLFO/VibLFO→detune/filter detune、释放/停止/清理）与默认调制器 CC1/通道压力→vibLfoToPitch 50c、CC7/CC11→attenuation 960cB、CC10→pan 500（实时 `setController`/`setChannelPressure` 经 InputRouter/MidiInput 注入；弯音沿用实时 ±2 半音路径；离线 MidiNote 无 CC）、工程内 `media/instruments` 持久化/重开重新绑定/缺失 warning、真实音色选择器载入 golden.sf2 → Golden A 440 / Golden B 880 / Golden Split 低键区 440 / Golden Stereo 左右 440+880 逐声道 / Golden Panned 右声道 440Hz 且 -6dB 衰减 / Golden Modulated 右偏+额外衰减 / Golden Filtered 低通衰减 / Golden ModEnv early RMS>late×3 包络关闭低通 → Bounce 保存/重启重开 Bounce 880Hz 与 8 preset 恢复 → 删 SF2 后缺失 warning；剩余链接调制器、CC91/CC93 发送、其他目标 generator、preset 级 generator 叠加/交叉淡变、Biquad Q 精确映射与真实 USB MIDI 硬件待 R6.3/R6.5 |
| H3 | 演奏台 Take/叠录/Punch/Step/多 Take/自动化 | 录制/预览/接受/拒绝/撤销、循环边界、按层静音恢复、Step 和弦、外接 MIDI/Clock/MPE/控制器真实设备验收 | 自动+人工 | [ ] 单测较多；真实 UI/硬件待 R6.5 人工验收（BUG-008） |
| H4 | 钢琴卷帘编辑 | 绘制/选择/移动/缩放/力度/量化/移调/音阶高亮/吸附/复制粘贴/撤销与保存重载 | 人工 | [ ] 待 R6.4 验收 |
| H5 | 乐谱桥 | MusicXML 多 part 往返、五线谱/简谱、抓谱草稿/修正、速度拍号和弦分析、练习建议、音频跟随；真实音频样本限制说明 | 自动+人工 | [ ] 自动合成样本有过记录；真实样本/边界待 R6.6 |
| H6 | 单声部音频转 MIDI | 选区/整段转写、置信度展示、预览/接受/拒绝、生成 MIDI clip、撤销；真实人声样本验证 | 人工 | [ ] 待 R6.6 验收 |

## I. AI 助手与 Agent 原生（R7 重点）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| I1 | 手工控件 vs AI 双入口一致 | 同一能力手工操作与 Agent 调用结果一致；Agent 不绕过事务/预览；无隐藏写入 | 自动+人工 | [ ] R0-Q 已实现写工具试运行预览卡 + 接受/拒绝/停止自动拒绝 + 接受单事务/agent Provenance 单测；仍未统一到 CapabilityRegistry，需真实模型/Eval 与人工流程验收（BUG-006） |
| I2 | 分析/提案/预览/接受/拒绝/撤销 | Agent 分析后输出带证据（时间码/置信度）的提案；可试听/对比/接受/拒绝；拒绝不改变工程；接受可撤销可追溯 | 自动+人工 | [ ] 自动 toolPreview 2 + assistantToolPreview 3 + AssistantToolPreviewCard 1 验证写工具 diff 预览、接受后单次撤销+Provenance、拒绝/停止不改工程；试听/对比/置信度证据与真实模型流程待 R7.2–R7.4 |
| I3 | 技能/工作流与隐私 | 录音整理/修复/混音/扒谱/批处理技能可查看编辑；每个技能有手工路径；API Key 安全；不自动上传音频/工程 | 人工 | [ ] 待 R7.5–R7.7 |

## J. 帮助、文档与发布（R8 重点）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| J1 | 帮助菜单与快捷键/关于/日志 | 快捷键表可查看；关于显示版本/Electron/Node/构建；日志目录可打开；反馈信息可复制 | 人工 | [ ] 占位弹窗存在；反馈/日志流程待 R8.3 |
| J2 | 帮助文档站点与应用内帮助 | F1/搜索/上下文帮助/命令锚点/示例工程教程/离线可用；命令↔帮助页覆盖测试 | 自动+人工 | [ ] 待 R8.1/R8.2 |
| J3 | 验收与发布质量门 | `pnpm verify`（typecheck+unit+E2E+build）全绿；人工验收清单逐项记录证据；已知问题/版本说明发布 | 自动+人工 | [ ] R0-A 已建立 `pnpm verify` 与 E2E smoke；后续里程碑持续补 |

## K. R2-A 传统视频剪辑底座（2026-12-23）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| K1 | R2-A 自动回归 | `pnpm typecheck`、`pnpm test`（当前 149 文件/677 项）、`pnpm build`、`pnpm audit:capabilities`（198 命令/15 分类/227 运行期能力/0 未注册）、`pnpm test:coverage`（48.53/74.75/70.22/48.53）、真实 Electron E2E（video 19 + media 2 + perf 2 + smoke 9 + golden 25，总计 57 项）通过；可选 `pnpm test:stress` 通过 | 自动 | [x] R2-A 自动证据保留；后续传统切片新增后全量通过；R2-A 人工项（K2–K4）仍 pending，不因后续块开工关闭 |
| K2 | 工作区布局与交互走查 | 在 1920×1080 与较小窗口检查视频工作区四面板、时间线缩略图/拖动裁剪、检查器、预览画布、首选项视频页不溢出/遮挡；鼠标/键盘符合现有习惯 | 人工 | [ ] 待真人走查；自动 E2E 已覆盖核心 DOM 可见性与操作 |
| K3 | 真实手机/相机素材矩阵 | 真实 H.264/AAC 1080p 手机/相机 MP4 导入、预览、抽帧代理、裁剪、导出可播放；4K/长素材代理与限制说明 | 人工 | [ ] 待真实素材与设备记录；当前自动夹具为合成 MP4/PNG |
| K4 | 新用户手动闭环 | 新用户无需教程完成导入视频/图片 → 时间线剪辑 → 基础画面调整 → 预览 → 提取音频/DAW → 导出 MP4；能从画面/命令面板/帮助找到入口 | 人工 | [ ] 待真实用户走查；入口/帮助视频指南/命令面板与确认焦点合同已自动覆盖 |
| K5 | 安装版完整视频闭环 smoke | 在隔离安装目录用安装版真实完成工具链/许可校验→导入视频→加时间线→预览→导出→卸载 | 自动（+人工可选） | [x] `node scripts/smoke-installed.mjs <安装目录/Mondo.exe>` 通过：`source=resources`、`LICENSE-NOTICE.txt` 1706 + `COPYING-GPL-3.0.txt` 35149 bytes、WebGL2 红帧、导出 h264/yuv420p/640×360/30 帧/AAC 48k stereo MP4、无 console/pageerror，静默卸载目录移除；人工升级保数据抽检可选 |
| K6 | 性能基准与无假入口 | 代理/导出/预览性能基准归档；无假入口/不可用按钮均显示原因 | 自动+人工 | [x] R2-0 ADR、`MONDO_PERF`、E2E-17/全量运行（最新：coldStart 745ms / Bounce 899ms / 125.9fps / 内存 704→743MB）与 `video.e2e.mjs` 已归档；UI 视觉走查并入 K2 |
| K7 | R2-B 自动验收（schema v13） | 类型检查、全量单测（137/634）、coverage（49.09/76.84/68.2/49.09）、build、audit（193/15/29/222/0 未注册）、真实 Electron E2E 45/45、schema v1–v13 fixture/往返、安装包与安装版 smoke | 自动 | [x] `docs/specs/261223-r2-block2-editing-toolkit/` 自动项勾选；E2E-44/45 覆盖视觉高级效果（WebGL 基础调色/关键帧曲线拖动/蒙版/色度键/MP4 导出像素）与音频桥增强（曲线变速/倒放映射/响度/ducking/节拍检测/导出预设）；后续增强保持音调/速度曲线 SVG/关键帧复制粘贴已并入 R2-C 最终全量回归；人工体验/真实素材留统一人工验收 |
| K8 | R2-C 自动验收（schema v14） | 类型检查、全量单测（143/659，含 r2cSubtitles 8、speechWorkflow 2、speechService 4）、coverage（49.14/75.24/69.61/49.14）、build、audit（198/15/29/227/0 未注册）、真实 Electron E2E 50/50、schema v1–v14 fixture/往返、安装包与安装版 smoke | 自动 | [x] `docs/specs/261223-r2-block3-subtitles-speech/`；E2E-46/47/50 覆盖 R2-C1 字幕核心、语音全链路（含动态音色刷新）、文本动画/双语/字体提示/关键词高亮/模板包/无烧录 sidecar/本地规则 CutPlan 波纹联动；腾讯异步任务轮询/取消/重试与本地 HTTP 合同测试；真实云 opt-in、自动翻译 provider、阿里异步文件转写、动态音色克隆仍待后续 |
| K9 | R2-D 自动验收（schema v14） | 类型检查、全量单测（149/677，含 colorGrading 3、r2dEditing 6、precomp 5、sequences 3、localTemplatePack 2、transcriptSearch 2、localFonts 2、projectDiagnostics 2、transcriptEdit 3）、coverage（48.53/74.75/70.22/48.53）、build、audit（198/15/29/227/0）、真实 Electron E2E 57/57、schema v1–v14 fixture/往返、安装包与安装版 smoke | 自动 | [x] `docs/specs/261223-r2-block4-pro-color-editing/` 与 `docs/specs/261223-r2-block5-traditional-advanced-r2g/`；E2E-48–57 覆盖调色/示波器 RGB Parade/矢量、复合片段、批量、多序列（视觉+音频/MIDI）、搜索时间范围、本地字体库、多蒙版/多机位等；跟踪/稳定评估暂缓且无假入口；人工体验待统一验收 |
| K10 | R2-G 长素材/性能/发布自动验收（schema v14） | 类型检查、149/677 单测、coverage 48.53/74.75/70.22/48.53、audit 198/15/29/227/0、真实 Electron E2E 57/57、`pnpm test:stress`（MONDO_STRESS：600s/1080p 自动代理 7.3s、4K 30fps 自动代理 1.7s、多轨视觉采样通过、内存 646→603MB）、长素材阈值首选项、`pnpm verify:release` 预检通过、安装包 118.1 MB/123,856,321 bytes、安装版 smoke（诊断/多序列含音频/批量导出）、`check:installer-lifecycle`（安装/覆盖升级/卸载/用户数据保留）与发布说明/检查单 | 自动 | [x] E2E-55/56/57 与执行记录 §10/§11；真实 10 分钟+/4K 30fps 设备压力、GPU 硬件矩阵、真实手机相机素材与 R2-A–D 人工体验验收保持 pending |

## L. R2-C 字幕与语音服务人工/真实云验收（2026-12-23）

| ID | 验收项 | 操作/预期 | 类型 | 状态/证据 |
|---|---|---|---|---|
| L1 | 真实云 ASR/TTS opt-in | 使用用户自有腾讯云/阿里云百炼账号配置凭证，测试连接并完成一次短音频识别与一次短文本合成；记录区域/模型/时间/费用/限制，不提交真实密钥/音频 | 人工（需账号/网络） | [ ] 未执行；adapter 合同已由本地 HTTP 测试覆盖，不伪造真实云结果 |
| L2 | 语音工作流体验走查 | 真人检查语音服务首选项表单/滚动/掩码、ASR 结果校对可读性、TTS 试听与入轨、错误/取消/无服务提示 | 人工 | [ ] 待真人走查；自动 E2E 已覆盖核心 DOM 与完整链路 |

---

## 维护约定

1. 新增/修改能力时：更新 `feature-matrix.md`、`command-inventory.md`（`pnpm audit:capabilities`）、帮助锚点、本清单条目与缺陷库。
2. 每项自动验收必须能由仓库内命令重复运行；不把 `tmp/` 临时脚本/旧文件作为证据。
3. 人工项由真人实际操作后改 `[x]` 并写日期/环境/证据；硬件项记录设备型号与系统配置。
4. 旧版历史清单仅作存档，不再作为当前验收依据。
