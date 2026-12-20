# 实施计划：演奏台 B4-2c 音频轨自动化手动编辑器首切片（track-automation）

> 状态：**已完成（2026-12-20）**
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每切片需 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI 需 Electron 实测并回写执行记录。

## 阶段 B4-2c - 音频轨自动化手动编辑器首切片（已完成 2026-12-20）

- [x] Store `acceptTrackAutomation` 扩展：接受任意已存在轨道（MIDI/音频），缺失/空/全无效仍拒绝不提交；单次 `updateProject('acceptTrackAutomation')` 深拷贝替换 automation、可撤销/重做、不改静态 gain/pan；schema 保持 v9。
- [x] `TrackAutomationHost.tsx` 手动编辑器宿主：监听 `mondo:openTrackAutomation`，构建两条可编辑 lane（volume/pan，已有保留/缺失空 lane）、合成 `startTime=0`/轨道 clip 与已有点覆盖时长/tempo/timeSig 的草稿元数据，打开 `AutomationDialog mode="track"`；接受单次提交成功后关闭，关闭/放弃不写工程；轨道删除自动清理。
- [x] `TrackHeader.tsx`/`App.tsx`/CSS：所有轨道头新增 `AUTO` 按钮 `data-track-automation-open[=trackId]`（selectTrack + 派发事件、已有 automation 时 active 高亮）；App 挂载 `TrackAutomationHost`；不新增 Mixer 视图。
- [x] `AutomationDialog mode="track"`：标题/摘要（轨道名·区间·有效点·原有）、始终显示空曲线 lane（0 点可点击曲线/＋点添加、空 lane 提示）、轨道空状态/底部提示、通用目标轨错误文案；保留 B4-2b 曲线/点/平滑/量化/忽略/试听（目标音频轨临时克隆可试听）/接受有效 lanes。
- [x] 自动测试：`automationState.test.ts` 2→3 项（新增音频轨接受/静态 gain·pan 不变/schema v9 往返/undo·redo）；`AutomationDialog.test.tsx` 2→3 项（轨道模式空 lanes SSR）；全量 `pnpm test` **64 文件 / 304 项通过**、`pnpm typecheck`、`pnpm build` 通过（仅既有 Bounce 动态导入警告）。
- [x] Electron 实测：全新工程导入 MusicXML（MIDI 轨 `Follow Lead`）+ WAV（音频轨 `a5-follow`）→ 两条轨道头均有 AUTO 按钮 → 点击音频轨 AUTO 打开对话框（标题/摘要 `a5-follow · 区间 0.00–4.00s · 有效点 0 · 原有 0`/2 空曲线/量化·平滑·接受禁用/无空状态）→ 点击音量曲线 25%/80% 与 75%/20% 添加 2 点、声像 50%/50% 添加 1 点（约 1s/0.2、3s/0.8、2s/0.5）→ 试听（停止试听/无错误）→ 停止试听 → 接受（3 点）对话框关闭且音频轨 AUTO active → 另存独立临时目录校验 `version=9` 音频轨 automation 2 lane/3 点/时间值正确 → 重开载入原有 3 点（有效点 3/原有 3）→ 点击曲线加草稿第 4 点（接受文案 4 点）→ 放弃后重开仍 3 点（未写工程）→ MIDI 轨 AUTO 同样打开手动编辑器（2 空 lane）→ 放弃关闭；无 console error/warning、无对话框、基准工程未触碰；结果 `tmp/walkthrough/b4-track-automation-result.json`（`ok:true`），截图 `watch-198..200`。
- [x] 文档回写：[B4-2c 音频轨自动化编辑器执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md) + 本 spec + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；沿用 schema v9/无 engine·Bounce 修改/无新依赖。

## 后续建议起点

1. 自动化后续：CC1/弯音/触后目标参数、曲线缩放/撤销栈、0 点清除轨道自动化操作；
2. 真实 USB MIDI/MPE/Clock 硬件人工验收与 A5-1 真实人声样本后补；
3. 音源质量后续（按 B4-4 评估前置条件另立 spec）。
