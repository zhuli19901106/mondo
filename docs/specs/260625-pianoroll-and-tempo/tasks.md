# L8 实施计划

## 总览

4 个阶段，每个阶段交付可独立验收的产物。M8.1 → M8.4 顺序执行；任何阶段失败则停下修复。

## M8.1 — Transport + 节拍器 + Schema v7

### 任务清单

- [ ] **T1.1** 在 `src/audio/Clip.ts` 加 `TimeSignature / KeyRoot / KeyMode / ProjectKey` 类型；`Project` 加 `timeSignature / key / metronomeEnabled`；`createProject()` 给默认值
- [ ] **T1.2** 在 `src/state/projectStore.ts` 加 `setProjectTempo / setProjectTimeSignature / setProjectKey / toggleMetronome` 4 个 action；包含 commit + 调用 AudioEngine
- [ ] **T1.3** 在 `src/project/schema.ts` 升 `PROJECT_SCHEMA_VERSION = 7`；加 `PersistedProject.timeSignature / key / metronomeEnabled`；写 `migrateV6ToV7`；主 `migrateProject` 串起来
- [ ] **T1.4** 在 `src/audio/AudioEngine.ts` 加 `metronomeBus / setMetronomeEnabled / scheduleMetronomeClicks`；`play()` 调用节拍器排程
- [ ] **T1.5** 在 `src/commands/ids.ts` 加 4 个 Transport 命令 ID
- [ ] **T1.6** 在 `src/commands/registry.ts` 加 `registerTransportCommands()`：`setTempo / setTimeSig / setKey / toggleMetronome`
- [ ] **T1.7** 在 `electron/main/index.ts` 加 Transport 菜单（在 View 之前），含 Tempo / TimeSig / Key / Metronome
- [ ] **T1.8** 在 `src/App.tsx` 注册 `registerTransportCommands()`
- [ ] **T1.9** 在 `src/components/TransportBar.tsx` 加 tempo 输入框 + 拍号下拉 + 调号下拉 + Metronome toggle 按钮
- [ ] **T1.10** 在 `src/components/ProjectSettingsDialog.tsx` 去掉 tempo alert；加拍号 / 调号控件
- [ ] **T1.11** 在 `src/styles/index.css` 加 `.transport-controls / .tempo-input / .metro-on / .metro-off` 样式
- [ ] **T1.12** 写阶段 1 acceptance 文档 + typecheck + build

### 验收

[phase-1-acceptance.md](./phase-1-acceptance.md)

---

## M8.2 — PianoRoll 画布 + 三工具

### 任务清单

- [ ] **T2.1** 在 `src/state/projectStore.ts` 加 `pianoRollViewport / pianoRollSelection / pianoRollTool` 状态 + setter
- [ ] **T2.2** 在 `src/state/projectStore.ts` 加 6 个 note mutator：`addMidiNote / removeMidiNotes / moveMidiNotes / resizeMidiNotes / setMidiNoteVelocity / selectAllNotes`（含 commit + undo）
- [ ] **T2.3** 在 `src/audio/AudioEngine.ts` 加 `updateMidiClip(trackId, clipId, notes, duration)`：v1 简单杀掉重建 active source
- [ ] **T2.4** 在 `src/commands/ids.ts` 加 PianoRoll 命令 ID
- [ ] **T2.5** 在 `src/commands/registry.ts` 加 `registerPianoRollCommands()`：tool 切换 + selectAll + delete
- [ ] **T2.6** 新建 `src/components/PianoRoll.tsx`：canvas 画布 + 键位栏 + 时间标尺 + 三工具事件分发
- [ ] **T2.7** 新建 `src/components/PianoRollToolbar.tsx`：工具按钮
- [ ] **T2.8** 改 `src/views/DetailView.tsx`：MIDI 分支从占位改为 `<PianoRoll />`
- [ ] **T2.9** 加 `src/styles/index.css` 的 piano roll 样式
- [ ] **T2.10** 写阶段 2 acceptance 文档 + typecheck + build

### 验收

[phase-2-acceptance.md](./phase-2-acceptance.md)

---

## M8.3 — 多选 / 量化 / Scale Highlight

### 任务清单

- [ ] **T3.1** 在 `src/audio/Clip.ts` 加 `quantizeNotes / isNoteInScale` 工具函数
- [ ] **T3.2** 在 `src/state/projectStore.ts` 加 `quantizeMidiNotes(clipId, ids, grid)`
- [ ] **T3.3** 在 `src/components/PianoRoll.tsx` 加框选逻辑（按下拖拽拉框）
- [ ] **T3.4** 在 `src/components/PianoRoll.tsx` 加 Scale Highlight 渲染（依据 `isNoteInScale`）
- [ ] **T3.5** 在 `src/components/PianoRoll.tsx` 加 note 复制粘贴（Ctrl+C / Ctrl+V，偏移 +1 beat）
- [ ] **T3.6** 在 `src/commands/registry.ts` 加 4 个量化命令 + Scale Highlight toggle 命令
- [ ] **T3.7** 在 `electron/main/index.ts` Edit 菜单加 Quantize 子菜单 + Select All Notes
- [ ] **T3.8** 写阶段 3 acceptance 文档 + typecheck + build

### 验收

[phase-3-acceptance.md](./phase-3-acceptance.md)

---

## M8.4 — docs 收尾 + 端到端

### 任务清单

- [ ] **T4.1** 写 `phase-1-transport-metronome.md` / `phase-2-pianoroll.md` / `phase-3-pianoroll-advanced.md` / `phase-4-docs-e2e.md`（4 个阶段描述）
- [ ] **T4.2** 写 `phase-1-acceptance.md` / `phase-2-acceptance.md` / `phase-3-acceptance.md`（3 个阶段验收）
- [ ] **T4.3** 写 `e2e-flows.md`（6 个端到端流）
- [ ] **T4.4** 更新 `docs/specs/acceptance-checklist.md` 追加 L8 章节（约 60 项）
- [ ] **T4.5** 更新 `docs/specs/README.md` 索引加 L8 一行
- [ ] **T4.6** 更新 `docs/specs/260624-menu-and-track-header-redo/README.md` 加 L8 引用
- [ ] **T4.7** 端到端手动跑 6 个 flow

---

## 跨阶段约束

- 每个阶段结束必须 `pnpm typecheck && pnpm build` 通过
- 每个阶段的 acceptance 文档必须能勾完
- 代码改动必须含 commit（走 undo 链路）
- 不动 `src/audio/Recorder.ts` / `src/audio/smf.ts` / `src/audio/musicXml.ts` / `src/audio/SoundFontLoader.ts`