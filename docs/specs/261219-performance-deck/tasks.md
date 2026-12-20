# 实施计划：演奏台与 MIDI 输入（performance-deck）

> 状态：B0/B1/B2/B3 已完成（2026-12-19）；B4 已拆 [performance-deck-b4](../261220-performance-deck-b4/tasks.md) 详细规划，B4-1 全部首切片（循环叠录、Punch、Step 输入、多 Take 保留）、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-2b 自动化曲线编辑与平滑/量化首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 自动化草稿撤销/重做与清除轨自动化首切片、B4-3 Clock/基础 MPE/控制器映射首切片与 B4-4 音源评估调研已完成（2026-12-20；真实硬件人工验收后补）
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每完成一个切片需跑 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI/实时音频需 Electron 实测并回写执行记录。

## 阶段 B0 - 实时演奏底座与最小乐器面（已完成 2026-12-19）

- [x] 定义 `PerformanceEvent` / `InstrumentPreset` 类型（`src/performance/events.ts`、`presets.ts`）
- [x] 实现 `LiveInstrumentRuntime`：统一 noteOn/noteOff/allNotesOff/sustain、voice 池/偷声/release
- [x] 扩展音源 live 能力：Synth 波形（4 种）、GM 鼓组、Sampler、SF2（保留现有 offline 接口）
- [x] 实现 `InputRouter`：touch/keyboard 事件归一、目标轨/临时预设解析、八度/移调/力度曲线、监听路由
- [x] 新建「演奏」主工作区页面与顶部工具栏（目标轨/预设、调试模式、八度/移调/力度、状态）
- [x] 实现 KeysSurface（多指、pointer capture、八度切换、滑奏、力度）
- [x] 实现 PadsSurface（GM 鼓垫 8/16、Bank、Latch/连击基础）
- [x] 电脑键盘映射与输入框避让；按键高亮/释放复位；切换目标轨/失焦/停用 allNotesOff
- [x] 测试：事件/路由/预设纯函数测试；组件 smoke；Electron 实测多指和弦、鼓垫、切换音色、无爆音/悬空音
- [x] 文档回写（执行记录 + 路线现状）

## 阶段 B1 - Take 录制闭环（已完成 2026-12-19）

> 首版循环区间为“单遍录制”：从循环起点开始、到循环终点自动停止；循环叠录 / 多 take 保留替换明确后置 B4-1。

- [x] 定义 `PerformanceTake` 与录制器：预备拍/节拍器/循环区间/事件时间归一化（`src/performance/events.ts`、`recorder.ts`）
- [x] 实现 `take.ts`：事件→MidiNote（可选移调、输入量化/强度、力度曲线、延音踏板合并）、时长/边界校验
- [x] 录制模式 UI（调试/预备拍/录制/预览明确区分、录制指示、循环单遍、停止生成 Take 预览）
- [x] TakePreviewCard：试听原始/量化、调整量化网格与强度、接受/拒绝/重录、可选存为 Seed
- [x] store 接受动作 `acceptPerformanceTake`：单次 commit 写入目标轨 MIDI clip；没有目标轨时新建轨+预设音色；可撤销
- [x] 可选：从 Take 生成 Seed（单次提交/撤销）
- [x] 测试：Take 转换/量化/踏板/边界单测、路由事件出口测试、store 接受与 schema roundtrip；Electron 实测录制-预览-试听-重录-接受-钢琴卷帘-撤销/重做-循环单遍-新建轨
- [x] 文档回写（`docs/discuss/20261219-演奏台B1执行记录.md` + 路线现状/README/specs）

## 阶段 B2 - Web MIDI 外接输入（已完成 2026-12-19）

> 说明：Electron 31 / Chromium 126 对 `requestMIDIAccess({sysex:false})` 仍以 permission=`midiSysex` 请求主进程授权；主进程按用户偏好 `midiInputEnabled` 显式门控 `midi`/`midiSysex`，渲染进程只调用 `{sysex:false}` 并校验 `access.sysexEnabled !== true`，不请求 SysEx。当前环境无真实 USB MIDI 设备（实测 `inputs=0`），真实设备人工验收待硬件，自动化桩 + Electron 模拟设备全流程已覆盖。

- [x] Electron 主进程 MIDI 权限策略与用户偏好开关（`electron/main/midiPermission.ts`、`index.ts`、`userStore.ts`、首选项「MIDI 输入」）；preload/IPC 暴露 `getMidiPermission` / `setMidiInputEnabled` / `onMidiPermissionChanged`
- [x] 实现 `src/performance/midiInput.ts`（+ `midiMessages.ts`）：`requestMIDIAccess({sysex:false})`、设备列表、全部/单设备选择、通道过滤、热插拔、权限关闭/不支持降级
- [x] 消息解析：NoteOn/Off（vel0→off）、CC64 sustain、CC1 mod、PitchBend（14-bit→-1..1）、Channel Aftertouch；未映射/非法消息安全忽略/计数显示
- [x] 外接事件接入 InputRouter/LiveInstrumentRuntime：移调/八度/力度曲线、延音、实时弯音（Synth/Sampler/SF2 ±2 半音）；屏幕 Keys/Pads 高亮反馈
- [x] 外接 MIDI 录制 Take、延音踏板转换（`source:'midi'` 进入 B1 录制器与 take 合并）、断开/热插拔/切设备/切通道/失焦/关闭/权限关闭 allNotesOff
- [x] 测试：MIDI 消息解析/服务路由/热插拔/权限/录制自动化桩（`midiInput.test.ts` 11）、主进程权限策略 2、userStore 1、实时弯音 1；Electron/CDP 实测真实 Web MIDI 桥接 0 设备降级、首选项开关、模拟设备高亮/踏板/通道/热插拔/弯音调制触后/连接中关闭权限/录制 Take+踏板合并/钢琴卷帘/撤销/重载恢复基线；真实 USB 设备待硬件人工验收（当前环境无设备）
- [x] 文档回写（`docs/discuss/20261219-演奏台B2执行记录.md` + 路线现状/README/specs）

## 阶段 B3 - 更多乐器面与预设（已完成 2026-12-19）

- [x] StringsSurface：吉他 6 弦 / 贝斯 4 弦简化品格布局（0–12 品、多指、pointer capture、位置/压力力度、横向滑动滑音、闷音简化短音）
- [x] 和弦/音阶辅助条与 Latch 模式（7 级自然三和弦按住/保持、音阶高亮 Keys/Strings、通用 Latch 音符保持与切换/失焦/停用清理）
- [x] 预设管理：统一目录 `presetCatalog.ts`（内置 4 波形 + 吉他/贝斯 + GM 鼓组 + 工程轨绑定的用户 SF2/采样器，含 surface/source/program/volume/pan）；预设/目标轨切换自动切面并按预设 surface 切换、清理悬空音；接受新轨应用默认音量/声像
- [x] 验证实时与离线 Bounce 的音色参数一致性：内置波形共用 `resolveBuiltInSynthParams`、GM 鼓组共用 `triggerDrumNote`、采样器共用 `Sampler.ts` 重采样/截止/峰值公式与轨道设置/AudioBuffer、SF2 共用 `AudioEngine.getInstrument`/program（`presetConsistency.test.ts` + 实时 runtime 测试）
- [x] 测试与 Electron 实测：37 测试文件 / 190 项通过；实测音阶高亮、7 和弦条非 Latch/Latch、再点关闭/切和弦/关闭 Latch/全部停音、键盘 Latch 单音切换、切面清音、吉他单击/多指/滑音/闷音、贝斯布局、弦乐预设自动布局与音量声像信息、键盘/鼓垫/弦乐三套 surface 均生成 Take 预览、弦乐预设接受新建轨→钢琴卷帘→撤销→重载恢复基线；文档回写
- [x] 文档回写（`docs/discuss/20261219-演奏台B3执行记录.md` + 路线现状/README/specs）

## 后续阶段（已拆 B4 详细 spec，见 performance-deck-b4）

- [x] B4-1a 循环叠录首切片（2026-12-20 完成：多遍循环录制 + 已录层监听 + 预览卡按层静音/恢复 + 合并接受写入 MIDI clip；见 [B4 spec](../261220-performance-deck-b4/tasks.md) 与 [B4-1 执行记录](../../discuss/20261220-演奏台B4-1循环叠录执行记录.md)）
- [x] B4-1b1 Punch 区间替换首切片（2026-12-20 完成：复用循环起止单遍录制、Punch 预览、接受只替换目标轨区间内旧音符/区间外保留/跨界裁剪拆分/单次 commit 可撤销；见 [B4 spec](../261220-performance-deck-b4/tasks.md) 与 [B4-1b Punch 执行记录](../../discuss/20261220-演奏台B4-1b-Punch区间替换执行记录.md)）
- [x] B4-1b2 Step 输入首切片（2026-12-20 完成：步长/时值/固定力度、按键单音/和弦逐音推进、休止跳过/回退/清除、生成 B1 兼容 Take 预览→单次 commit 接受；见 [B4 spec](../261220-performance-deck-b4/tasks.md) 与 [B4-1b2 Step 输入执行记录](../../discuss/20261220-演奏台B4-1b-Step输入执行记录.md)）
- [x] B4-1b3 多 Take 保留/选择/丢弃首切片（2026-12-20 完成：Take 列表保留待选、当前预览与列表交换/替换、单删/清空、最多 8 个仅内存、分别接受；见 [B4 spec](../261220-performance-deck-b4/tasks.md) 与 [B4-1b3 多 Take 保留执行记录](../../discuss/20261220-演奏台B4-1b3-多Take保留执行记录.md)）
- [x] B4-2 CC/调制自动化首切片（2026-12-20 完成：白名单 CC7 音量/CC10 声像草稿录制、20ms 点合并+线性插值、共享实时/Bounce 调度、对话框预览/逐点编辑/整 lane 忽略恢复/试听、`acceptTrackAutomation` 单次 commit 可撤销、schema v9 显式迁移/旧 v8 兼容、演奏台自动化条；CC1/弯音/触后安全忽略计数；见 [B4 spec](../261220-performance-deck-b4/tasks.md) 与 [B4-2 CC 自动化执行记录](../../discuss/20261220-演奏台B4-2-CC自动化执行记录.md)）
- [x] B4-2b 自动化曲线编辑与平滑/量化首切片（2026-12-20 完成：AutomationDialog 每 lane SVG 曲线/点击加点/拖动圆点/＋点、网格量化与邻点均值平滑、仅内存草稿不改 schema v9/调度；见 [automation-curve spec](../261220-automation-curve/tasks.md) 与 [B4-2b 执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)）
- [x] B4-2c 音频轨自动化手动编辑器首切片（2026-12-20 完成：轨道头 AUTO 打开手动编辑器、任意轨道含音频轨/MIDI 轨音量/声像曲线编辑/试听/接受、acceptTrackAutomation 接受音频轨单次提交可撤销、沿用 schema v9/调度；见 [track-automation spec](../261220-track-automation/tasks.md) 与 [B4-2c 执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)）
- [x] B4-2d 自动化草稿撤销/重做与清除轨自动化首切片（2026-12-20 完成：AutomationDialog 草稿点编辑 30 步撤销/重做含拖动合并、clearTrackAutomation 单次提交清除已有自动化、轨道模式清除按钮、沿用 schema v9/调度；见 [automation-history spec](../261220-automation-history/tasks.md) 与 [B4-2d 执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)）
- [x] B4-3 外部 MIDI Clock 同步/基础 MPE/外接控制器映射首切片（2026-12-20 完成：24 PPQN 实时消息追踪/BPM 估计/手动开关启停与显式可撤销应用 BPM；MPE Lower Zone 成员通道独立弯音±2/触后监控；CC→音量/声像可见映射/通道/启用/冲突提示仅会话内存；不改 schema v9；真实硬件人工验收后补；见 [B4 spec](../261220-performance-deck-b4/tasks.md) 与 [B4-3 执行记录](../../discuss/20261220-演奏台B4-3-MIDI同步与MPE与控制器映射执行记录.md)）
- [x] B4-4 采样层/物理建模音源评估（2026-12-20 完成：仅调研，决策不捆绑付费/第三方采样包/大型 SoundFont、不新增默认依赖/原生引擎；后续优先内置合成参数增强与单目标简化物理建模原型；见 [B4-4 音源评估](../../discuss/20261220-演奏台B4-4-音源评估.md)）

## 当前建议起点

1. B0 实时底座 + Keys/Pads 调试模式（已完成 2026-12-19）
2. B1 Take 录制与接受写入 MIDI clip（已完成 2026-12-19）
3. B2 外接 MIDI 输入（已完成 2026-12-19；真实 USB 设备待硬件补人工验收）
4. B3 弦乐面与更多预设（已完成 2026-12-19）
5. B4-1 全部首切片（循环叠录、Punch、Step 输入、多 Take 保留）、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-2b 曲线编辑/平滑/量化首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 自动化草稿撤销/重做与清除轨自动化首切片、B4-3 Clock/MPE/控制器映射首切片与 B4-4 音源评估调研已完成（2026-12-20）；后续按需推进 B4-2/B4-3/B4-4 后续增强（CC1/弯音/触后、曲线水平缩放/平移、Clock 相位锁定/动态变速、Upper Zone/±48/触后发声、映射持久化、音源原型另立 spec）与真实 USB/MPE 硬件人工验收
