# 设计文档：演奏台与 MIDI 输入（performance-deck）

> 状态：B0/B1/B2/B3 已完成（2026-12-19）；B4 已拆 [performance-deck-b4](../261220-performance-deck-b4/design.md) 详细规划，B4-1 全部首切片（循环叠录、Punch、Step 输入、多 Take 保留）、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-2b 自动化曲线编辑与平滑/量化首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 自动化草稿撤销/重做与清除轨自动化首切片、B4-3 外部 MIDI Clock 同步/基础 MPE/外接控制器映射首切片与 B4-4 音源评估调研已完成（2026-12-20；真实硬件人工验收后补）
> 总体设计：[20261219-乐谱桥与演奏台总体设计](../../discuss/20261219-乐谱桥与演奏台总体设计.md)
> 需求：[requirements.md](requirements.md)

## 1. 架构总览

```text
触屏/鼠标 pointer ─┐
电脑键盘 keydown/up ─┼─▶ InputRouter ─▶ LiveInstrumentRuntime ─▶ AudioEngine 监听总线/轨道链
外接 MIDI (Web MIDI) ┘        │                    │
                              ▼                    ▼
                      PerformanceTake         InstrumentPreset
                              │
                              ▼
                 事件→MidiNote 转换/输入量化/移调/力度曲线
                              │
                              ▼（用户接受，单次提交）
                     普通 MIDI 轨 + MidiClip（可撤销）
```

关键原则：

- 所有输入都进 `PerformanceEvent`；所有输入源共享路由/移调/八度/力度曲线/踏板状态；
- Live Runtime 管实时发声与释放；Take 管录制与转换；UI 只负责输入捕获和反馈；
- 调试模式不写工程；录制只在用户接受 Take 时写工程；
- 同一 `InstrumentPreset` 定义实时和离线音色来源，Bounce 与实时尽量一致；
- 复用现有音频图/master/轨道效果/音量/声像/发送；不另起一套独立混音系统。

## 2. 领域模型

建议文件：`src/performance/events.ts`、`take.ts`、`presets.ts`；也可共享 `src/score/time.ts`（若已存在）。

```ts
export interface PerformanceEvent {
  id: string
  tSec: number                // 相对 Take/录制起点（秒）
  source: 'touch' | 'keyboard' | 'midi' | 'step'
  kind: 'noteOn' | 'noteOff' | 'cc' | 'pitchBend' | 'aftertouch' | 'sustain'
  pitch?: number
  velocity?: number
  channel?: number
  controller?: number
  value?: number
  pointerId?: string
}

export interface InstrumentPreset {
  id: string
  name: string
  kind: 'synth' | 'sf2' | 'sampler' | 'drumKit'
  trackId?: string
  surface: 'keys' | 'pads' | 'strings'
  source: string              // built-in:* / file:*.sf2 / sample key
  program?: number
  params?: Record<string, number | string>
}

export interface PerformanceTake {
  id: string
  targetTrackId: string
  preset: InstrumentPreset
  events: PerformanceEvent[]
  tempo: number
  timeSig: TimeSignature
  createdAtSec: number
  durationSec: number
}
```

- `tSec` 录制以 Take 起点为 0；接受写入 clip 时按目标轨 clip 起点/工程时间换算为 `MidiNote.startSec`；
- 输入量化在“Take → MidiNote”阶段执行，不破坏原始 `events`（便于对比原始/量化试听）；
- `PerformanceTake` 首版只存在内存（草稿）；接受后写入普通 MIDI clip，不持久化原始事件（后续 B4 评估是否存 takes/）；
- 事件编号/ID 用 `genId` 风格，时间戳用 `performance.now()` 或音频上下文时钟换算，统一由录制器归一。

## 3. 实时演奏底座（B0）

### 3.1 `LiveInstrumentRuntime`

建议文件：`src/audio/LiveInstrumentRuntime.ts`，并可扩展 `SynthEngine.ts` / `SoundFontLoader.ts` / `Sampler.ts`。

- 统一接口：

```ts
interface LivePresetRuntime {
  prepare(ctx: BaseAudioContext, preset: InstrumentPreset): void
  noteOn(ctx: BaseAudioContext, dest: AudioNode, pitch: number, velocity: number, when: number): void
  noteOff(pitch: number, when: number): void
  allNotesOff(when: number): void
  setSustain?(down: boolean): void
  dispose(): void
}
```

- 音源映射：
  - `synth`：复用 `SynthEngine` 的波形/ADSR 参数，扩展按 pitch 的 live voice Map；`noteOff` 时进入 release；复用抢声策略（最多 N voice，偷最早/最旧释放）；支持正弦/方波/锯齿/三角波；
  - `drumKit`：`DrumSynth.triggerDrumNote` 一次性触发，noteOff 忽略（自然衰减），支持力度；
  - `sampler`：用 `AudioBufferSourceNode` + `playbackRate` 按根音/音高变调，结合采样器 ADSR 简化为 attack/release/gain 包络，记录每个 voice 的 source/gain 用于 noteOff 释放；
  - `sf2`：扩展 `SoundFontPlayer` 为 live 模式或新增 live 播放器：按 program 查 preset/sample，noteOn 启 buffer source + 包络，noteOff 释放；找不到 preset 时静默/回退提示；
- 与现 `previewMidiNotes` 的整段调度区分：Live Runtime 不依赖整段 note 列表，实时事件驱动；
- 低延迟：AudioEngine 的 AudioContext 使用 `latencyHint: 'interactive'`（若创建时已设置则保持），live 事件直接基于 `ctx.currentTime + small lookahead` 调度；UI 事件只做轻量路由，不在主线程做繁重计算；
- 目标/总线路由：Live Runtime 输出接到目标轨对应的 gain/pan/effects/sends 节点，或临时预设的预览链（接 master）；切换目标轨时先 `allNotesOff` 再切路由；
- 清理：`visibilitychange`/页面卸载/窗口失焦/切换目标轨/停止演奏时 `allNotesOff`，防止悬空音；不写工程状态。

### 3.2 `InputRouter`

建议文件：`src/performance/inputRouter.ts`

职责：

- 接收各来源的原始事件 → 归一化为 `PerformanceEvent`；
- 根据当前目标轨/预设解析 `InstrumentPreset`；
- 应用：八度、移调、力度曲线（如 `vel' = clamp(round(127 * pow(vel/127, gamma)))`，默认线性）、通道过滤（外接 MIDI）、延音状态；
- 将 noteOn/noteOff/cc 发给 Live Runtime，并广播 UI 反馈（按压的 pitch/pad id 供高亮）；
- 提供监听开关/音量控制（调试/录制通用）；可统一做输入量化仅在 Take 转换时，不影响实时监听手感；
- 事件源适配器：
  - KeysSurface/PadsSurface/StringsSurface → `touch` / `keyboard` 事件；
  - `midiInput.ts`（B2）→ `midi` 事件；
  - 电脑键盘映射（保留现有 RiffDrawer 键位如 A/W/S/E/D…，支持八度切换，避免输入框冲突）。

### 3.3 目标轨/预设解析

- 目标 = 现有 MIDI 轨时：读取 `track.instrument` / `track.sampler` / `track.drumKit`，默认音色逻辑与现有 AudioEngine 一致（无 instrument 时默认三角波）；使用轨道的 gain/pan/effects/sends 节点监听与导出；
- 目标 = 临时预设时：预设为内置合成器波形/GM 鼓组/采样器/SF2 组合，输出走 master 的预览总线；录制时若没有目标轨，可要求用户新建/选择目标 MIDI 轨（或接受时自动建轨，设计为单次 commit）；
- 预设列表：内置 4 波形（正弦/方波/锯齿/三角）、GM 鼓组、用户已加载 SF2 预设（保留 SF2 加载后记录）、采样器（按工程已有采样或源切换）；
- 面板变化（音量/声像/发送/波形）在切换预设或接受时按明确字段持久化，不隐藏改 schema。

## 4. 乐器面组件（B0/B3）

建议目录：`src/components/performance/`

### 4.1 KeysSurface

- 2–3 个八度白键黑键布局；支持多指同时按（`pointerId` 映射到 pitch）；`setPointerCapture` 或 pointer tracking 避免滑出卡键；滑过键位时 glissando（可选开关/默认支持）；
- 垂直位置/压力（`e.pressure` 若设备支持）映射力度；面板显示当前力度曲线/固定力度可调；
- 八度切换按钮/快捷键；电脑键盘映射与虚拟键盘一致并复用；
- 视觉按下高亮；外部 MIDI 事件到来时同 pitch 高亮（反馈）；
- 音型简单限制：黑/白键按 pitch class 绘制，起始八度可调。

### 4.2 PadsSurface

- 8 或 16 pad 网格；GM 鼓组 pitch 映射（36 Kick、38 Snare、42 Closed Hat、46 Open Hat、39 Clap、41/43/45/47/48 Toms、49 Crash、51 Ride 等，按 Bank 配置）；
- 支持点击/触摸触发，按住抑制重复触发；Roll（连击）可选简单实现或标为 B3；Latch 保持；
- 外部 MIDI 鼓音符命中对应 pad 时高亮。

### 4.3 StringsSurface（B3）

- 先实现简化版：2–4 弦布局 + 品格/把位/智能弦条；点击弦/品触发对应 pitch，按触点力度控制 velocity；支持滑过弦位滑音（连续 touchmove 切换 pitch 时 noteOff 旧音 + noteOn 新音，受限实现即可）；
- 音色用 Pluck 合成器预设或采样器/SF2 吉他贝斯预设；不做物理建模；
- 可选智能和弦条：按 1–4 级和弦按钮一次触发多个 pitch。

## 5. Take 录制与接受（B1）

建议文件：`src/performance/take.ts`、`src/components/performance/TakePreviewCard.tsx`、store action（单次 commit）。

### 5.1 录制流程

1. 选择目标 MIDI 轨（可用现有轨道或新建）；设置输入量化网格/强度、移调、预备拍、节拍器、循环区间（首版可选）；
2. 按录制按钮：记录 `startTime`/`PerformanceTake` 开始；事件时间归一化为相对 Take 起点；拍摄预设计入 `PerformanceTake.preset`；
3. 停止：结束录制、`allNotesOff`、生成 Take 预览；录制期间不写工程（可只更新瞬时 UI 状态）；
4. 预览：可试听原始事件/量化后结果；显示音符数/时长/目标轨/量化网格/警告；
5. 接受：
   - `takeToMidiNotes(take, opts)`：按需合并 sustain（若踏板期间有 noteOn/noteOff，转换时处理时长）、应用移调/量化/力度映射；只保留 pitch 0-127、startSec>=0、duration 合理；
   - 写入目标轨 MIDI clip：复用现有 `acceptTranscription` 模式/新 store action，单次 `updateProject` + `commit`，可撤销；若目标轨不存在可建轨；
   - 选中/打开新片段，方便在钢琴卷帘继续编辑；
6. 拒绝：丢弃 Take，恢复调试模式；不写工程；
7. 可选“存为 Seed”：调用 `addSeed`（单次提交），不隐藏字段。

### 5.2 循环/重录

- B1 首版先支持单次 Take；循环区间可支持反复录制并替换 Take 或保留多个 Take 选择（若首版时间紧可标为后续任务，但 UI 不误导）。任务中需明确首版是否含 loop overdub（建议 B1 至少实现循环录制单 take 或重复覆盖，不承诺多轨叠录）。
- 录制预备拍使用现有节拍器（`metronomeEnabled`/`Metronome`）并可设置小节数；录制期间播放其他轨可选（监听开关）。

### 5.3 撤销/持久化

- 接受 Take 是普通工程修改：一次 commit，撤销可恢复；删除/覆盖注意不删磁盘媒体；
- 仅在调参数（改目标轨增益等）时按已有规则写 `isDirty`；
- 预设若持久化需要显式 schema 迁移；Take 原始事件默认不写入工程文件（避免隐藏数据爆炸），后续需要再设计 `takes/` 或 schema。

## 6. Web MIDI 外接输入（B2）

建议文件：`src/performance/midiInput.ts` + Electron 权限/设置桥（`electron/main/index.ts`、`src/api/mondoApi.ts`、preload）。

- 权限流程：
  - 主进程 `session.setPermissionRequestHandler` 对 `midi` / `midiSysex` 做明确策略：默认允许非 SysEx MIDI（或首次弹设置确认后允许，最终以产品决定为准，需在设置里可关闭）；不请求 SysEx（`requestMIDIAccess({ sysex: false })`）；
  - 用户设置偏好记录在 `~/.mondo` 既有设置中；若关闭则 UI 明确提示不可用；
  - 权限 API 需经 preload IPC 暴露（当前无 MIDI IPC）。
- 设备管理：
  - 请求 `MIDIAccess`，列举 inputs（name/manufacturer/id）；监听 `onstatechange` 热插拔；允许选择单个设备或“全部输入”；通道过滤（0-15 或 all）；
  - 连接失败/无设备时 UI 友好提示，不影响其他来源。
- 消息解析：
  - `0x90` noteOn（velocity 0 → noteOff）、`0x80` noteOff；
  - `0xB0` CC：CC64 sustain → router sustain；CC1 mod → 暂存/显示（不强行映射音色参数，或预设支持时可选）；其他 CC 忽略/计数；
  - `0xE0` pitch bend（14-bit → -1..+1）；可先记录/显示并预留 runtime 接口，若 runtime 音高弯音实现复杂可先只显示不生效并写清楚（B2 需求希望 support；至少鼓组/Synth 频率可调处理）；
  - `0xD0` aftertouch 可显示/忽略；
  - 统一转成 `PerformanceEvent{ source:'midi' }` 交 `InputRouter`；
- 屏幕反馈：Router 广播当前 active pitches/pads（keyboard source 与 midi source 合并高亮）；
- 录制：外接 MIDI 事件与触屏一样进入 Take；延音踏板在 Take 转换时合并为延长音符时长；
- 兼容：无 MIDI 设备/权限关闭/热拔插/窗口失焦时 `allNotesOff`。

## 7. 界面与交互

### 7.1 演奏工作区

- `src/views/PerformanceView.tsx` 或组件 `PerformanceWorkspace.tsx`，主视图切换加入「演奏」；
- 顶栏：目标轨/预设下拉（显示当前轨道名+音色名，如 "主旋律 Lead · 锯齿主音" / "鼓组 · GM 鼓组" / 临时预设）；模式徽标（调试/录制）；八度/移调/力度曲线/监听音量；MIDI 设备连接状态（B2）；
- 主区域：surface 标签（键盘 / 鼓垫 / 弦乐），当前 surface 大尺寸可操作；底部提示当前操作与复音数；
- 底栏：录制按钮、暂停/停止、预备拍/节拍器/循环区间、Take 信息；可沿用现有 transport 状态显示；
- Take 预览卡：浮层/侧栏卡片（不要新增 Mixer 视图），包含试听、量化选项、接受/拒绝/重录。

### 7.2 电脑键盘映射

- 沿用 RiffDrawer 已使用的 A/W/S/E/D/F/T/G/Y/H/U/J/K/O/L/P/;/' 等键位（可支持八度切换）；
- 防冲突：焦点在 input/textarea/select 或助手上不抢键；Esc 关闭弹层/停止录音需谨慎不与全局冲突；参考现有 `isTextInput` 做法。

### 7.3 与现有页面关系

- 主视图切换：编排 / 编辑器（详情）/ 乐谱（A 线）/ 演奏（B 线）；
- 演奏台可“从轨道进入”：点击轨道或从编排选择目标轨后进入演奏；离开页面/切轨/失焦 → allNotesOff；
- 草稿台虚拟键盘（Seed capture）保留，后续可复用 `InputRouter`/`take.ts` 共享逻辑，但首版不强拆现有功能。

## 8. 性能与错误处理

- 实时事件处理不阻塞：路由/包络/UI 状态更新轻量；高频率 pointermove 只在滑奏时处理并节流；
- 复音上限与偷声：每个 runtime 明确最大 voice；超限按最旧/已释放优先偷声并快速淡出避免爆音；
- 音频上下文未解锁：Electron 中首次用户手势后 `ensureContext`/resume；无手势不自动启动 AudioContext；
- 预设/音源缺失（SF2 未加载/采样器缺 buffer）：UI 提示并降级为默认三角波或静音，不抛未捕获异常；
- Web MIDI 权限拒绝/设备断开：提示并清理 active notes；
- 录制/接受异常：Take 保留在预览状态不写半截工程；重复接受防抖。

## 9. 测试计划

- `events/take` 纯函数测试：事件归一、移调/量化/力度曲线、sustain 合并、Take duration/notes 边界、空 Take。
- `inputRouter`：多来源路由、目标切换 allNotesOff、八度/移调、通道过滤、踏板状态。
- `midiInput`：模拟 MIDI 消息解析（noteOn vel0、CC64、pitch bend、running status 可选）、设备列表/热插拔桩、无设备降级。
- `presets`：预设解析到内置波形/GM/sampler/sf2；Bounce 与实时参数一致性基础测试。
- 组件/交互：Keys 多指 pointerId 映射、键盘映射与输入框避让、Pads/Latch、TakePreview 接受/拒绝按钮禁用逻辑；Jsdom render smoke + Electron/CDP 实测。
- 音频手动验证：复音和弦、释放尾音、鼓垫连击、延音踏板、切换目标轨、录制/接受/撤销/保存重载；延迟与爆音记录；真实 USB MIDI 键盘记录环境。
- 阶段闸门同总体设计：typecheck/test/build + Electron 实测 + 文档回写。

## 10. 模块清单与实施顺序

1. B0：`src/performance/events.ts`、`inputRouter.ts`、`presets.ts`；`src/audio/LiveInstrumentRuntime.ts` + 现有音源 live 扩展；`KeysSurface`/`PadsSurface`；`PerformanceWorkspace` 最小页面 + 主视图入口；调试模式（不录制）。
2. B1：`src/performance/take.ts`、TakePreviewCard、录制流程、store 接受 action、撤销/持久化测试、UI 实测。
3. B2：`src/performance/midiInput.ts`、Electron 权限/偏好、设备面板、屏幕反馈、外接 MIDI 录制与测试桩。
4. B3：`StringsSurface`、和弦/音阶辅助、预设管理与 Bounce 一致性验证。
5. B4 已拆 [performance-deck-b4](../261220-performance-deck-b4/design.md)（loop overdub 首切片、punch/step/多 Take、CC 自动化、MIDI Clock/MPE/控制器映射、音源评估）；B4-1 全部首切片（循环叠录、Punch、Step 输入、多 Take 保留）、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-3 外部 MIDI Clock 同步/基础 MPE/外接控制器映射首切片与 B4-4 音源评估调研已完成（2026-12-20），详见 [B4-1 执行记录](../../discuss/20261220-演奏台B4-1循环叠录执行记录.md)、[B4-1b Punch 执行记录](../../discuss/20261220-演奏台B4-1b-Punch区间替换执行记录.md)、[B4-1b2 Step 输入执行记录](../../discuss/20261220-演奏台B4-1b-Step输入执行记录.md)、[B4-1b3 多 Take 保留执行记录](../../discuss/20261220-演奏台B4-1b3-多Take保留执行记录.md)、[B4-2 CC 自动化执行记录](../../discuss/20261220-演奏台B4-2-CC自动化执行记录.md)、[B4-2b 自动化曲线编辑与平滑量化执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)、[B4-2c 音频轨自动化编辑器执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)、[B4-2d 自动化撤销重做与清除执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)、[B4-3 MIDI 同步与 MPE 与控制器映射执行记录](../../discuss/20261220-演奏台B4-3-MIDI同步与MPE与控制器映射执行记录.md) 与 [B4-4 音源评估](../../discuss/20261220-演奏台B4-4-音源评估.md)。

## 11. 与现有代码关系

- `src/audio/SynthEngine.ts` / `SoundFontLoader.ts` / `Sampler.ts` / `DrumSynth.ts`：保留现有 offline/整段接口，新增 live 接口或独立 `LiveInstrumentRuntime` 复用参数；
- `src/audio/AudioEngine.ts`：提供交互式 AudioContext 与轨道监听/总线路由；注意与现有 play/seek/stop 互斥或明确监听状态，避免播放工程时重复调度；
- `src/audio/Bounce.ts`：与实时预设共享参数，保证离线导出结果一致；
- `src/state/projectStore.ts`：新增 Take 接受动作（普通 MIDI clip、单次 commit/撤销）；不改现有 seed/草稿/风格流程；
- `src/views/DetailView.tsx`/`ArrangeView`/`App.tsx`：主视图新增「演奏」；键盘快捷键避让；不改详情页布局；
- `electron/main/index.ts` + `src/api/mondoApi.ts` + preload：Web MIDI 权限与偏好设置（B2）；
- `src/ai/tools.ts`：演奏台手动入口稳定后再按需暴露读取 Take/生成伴奏等工具，保持提案/可撤销原则。
