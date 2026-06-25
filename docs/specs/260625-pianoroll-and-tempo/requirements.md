# L8 需求

## 1. 用户故事

### 1.1 Tempo / 拍号 / 调号可编辑

- US-1.1 作为编曲人，我希望在 TransportBar 直接改 tempo（数字输入或微调按钮），改完立即生效。
- US-1.2 作为编曲人，我希望在 TransportBar 选择拍号（4/4 / 3/4 / 6/8 / 7/8），改变会反映在时间标尺和节拍器上。
- US-1.3 作为编曲人，我希望在 TransportBar 选择调号（根音 + 大/小调），改变会反映在钢琴卷帘的 Scale Highlight 上。
- US-1.4 作为编曲人，我希望在 File > Project Settings... 也可改 tempo / 拍号 / 调号（与 TransportBar 同步）。
- US-1.5 作为创作者，我希望 tempo / 拍号 / 调号在工程保存 / 加载后保留。
- US-1.6 **不做事**：tempo 改了之后已存在的 MIDI note 位置 / 时长不变（已知限制，下一阶段再做 stretch）。

### 1.2 节拍器

- US-2.1 作为录音者，我希望在播放时听到节拍器跟随 tempo 响，强弱拍区分清晰。
- US-2.2 作为编曲人，我希望节拍器独立于主输出静音开关（关闭节拍器不影响音频播放）。
- US-2.3 作为编曲人，我希望拍号 4/4 时是「咚-哒-哒-哒」；3/4 时是「咚-哒-哒」；6/8 时是「咚-哒-哒 咚-哒-哒」（按 8 分音符）。
- US-2.4 作为创作者，我希望节拍器默认关闭，按快捷键 `M` 或菜单 Toggle Metronome 打开。
- US-2.5 作为开发者，我希望节拍器通过 AudioBus 与主输出混合，可以静音，不导出文件。

### 1.3 Electron Transport 菜单

- US-3.1 作为用户，我希望在原生菜单看到 Transport 菜单项，包含 Tempo / 拍号 / 调号 / Toggle Metronome。
- US-3.2 作为用户，我希望菜单 Toggle Metronome 显示 checkbox 状态，与 UI 同步。
- US-3.3 作为用户，我希望菜单 Tempo 项可以快速调整 tempo（用 submenu 列出 +1/-1/+5/-5 等快捷选项；v1 简单方案是 submenu 列出 60/80/100/120/140/160 BPM）。
- US-3.4 作为用户，我希望菜单拍号 submenu 列出 4 个拍号，当前拍号显示 ✓。
- US-3.5 作为用户，我希望菜单调号 submenu 列出大调 + 小调，当前调号显示 ✓。

### 1.4 持久化

- US-4.1 旧 v6 工程加载时，tempo / 拍号 / 调号 / 节拍器开关全部使用默认值（4/4 / C major / off），不应丢失其他数据。
- US-4.2 修改后保存的 v7 工程重新加载时，所有新字段保留。

---

## 2. 验收标准

详见各阶段 acceptance 文档：

- [phase-1-acceptance.md](./phase-1-acceptance.md)
- [phase-2-acceptance.md](./phase-2-acceptance.md)
- [phase-3-acceptance.md](./phase-3-acceptance.md)

---

## 3. 端到端用户流

详见 [e2e-flows.md](./e2e-flows.md)。