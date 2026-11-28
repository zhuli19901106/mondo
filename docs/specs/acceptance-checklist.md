# 功能验收清单

> 全 **0 打钩**。本文件用于人工验收，所有未经精细测试的功能项都未勾选。
> 每次新功能上线时，**追加**新章节并保持新章节全 0；勾掉则代表「人工走过、确认通过」。

---

## M1 — 手工可用（2026-11，当前）

> 规划：[20261128-AI原生重构规划](../discuss/20261128-AI原生重构规划.md)
> 执行记录：[20261128-M1执行记录](../discuss/20261128-M1执行记录.md)

- [ ] M1.1 导入 WAV / MP3，自动建轨，位置正确
- [ ] M1.2 Arm audio 轨，从第 2 小节录音，有 1 小节预备拍，起点对齐
- [ ] M1.3 MIDI 轨画贝斯 / 和弦，量化 1/8，改力度，播放中改音符能听到
- [ ] M1.4 贝斯加 EQ + 压缩，人声加 reverb send，调 Master，声音正确
- [ ] M1.5 循环 4 小节，边界无爆音，无累积漂移
- [ ] M1.6 Solo / Mute 在播放中正确生效
- [ ] M1.7 保存 → 关闭 → 重开，clip / 音符 / 效果 / 音量 / 淡入淡出都在
- [ ] M1.8 Bounce 到 WAV，与播放听感一致
- [ ] M1.9 撤销 20 步再重做 20 步，不崩
- [ ] M1.10 缺失媒体有可见提示

---

## L1 — 基础架子（FastAPI + Vite）

> spec: [260621-project-bootstrap](260621-project-bootstrap/)

- [ ] 1.1 `pnpm install`（旧 web 时代）/ 后端 `uv sync` 无错误
- [ ] 1.2 后端 `GET /api/v1/hello` 返回 `message` 字段
- [ ] 1.3 后端 `GET /api/v1/health` 返回 `status: ok`
- [ ] 1.4 后端 routes 用 router 拆分（`backend/api/routes/`）
- [ ] 1.5 Pydantic schema 显式声明请求 / 响应
- [ ] 1.6 前端 `tsc -b` 无错误
- [ ] 1.7 前端 `pnpm build` 产出 `web/dist/`
- [ ] 1.8 入口能渲染「Hello from mondo」
- [ ] 1.9 目录布局与 ontology `web/` / `backend/api/` 一致
- [ ] 1.10 `start-backend.{sh,ps1}` 可拉起服务

> **备注：** L1 已被 L2 重构废弃。验收仅作为「曾经跑通过」的存档。

---

## L2 — Electron + Arrange / Detail

> spec: [260622-electron-arrange-detail](260622-electron-arrange-detail/)

### L2.A Electron 主体 + IPC

- [ ] L2.A.1 `pnpm dev` 启动 Electron 窗口 + Vite dev server
- [ ] L2.A.2 `dialog:openWav` IPC 工作正常
- [ ] L2.A.3 `fs:readFile` IPC 工作正常
- [ ] L2.A.4 preload 只白名单暴露 API，不暴露 ipcRenderer
- [ ] L2.A.5 `contextIsolation: true` + `nodeIntegration: false`

### L2.B Arrange View

- [ ] L2.B.1 Track header 显示轨道名
- [ ] L2.B.2 Track header 显示音量推子、Mute、Solo、删除按钮
- [ ] L2.B.3 Clip block 显示文件名 + 波形缩略图
- [ ] L2.B.4 时间标尺按 px/second 标秒数
- [ ] L2.B.5 滚轮 / 滑块改变 zoom，标尺同步更新
- [ ] L2.B.6 播放头红色竖线，rAF 同步
- [ ] L2.B.7 双击 clip → 在该时间切分为两段

### L2.C Detail View（wavesurfer.js 时代）

- [ ] L2.C.1 双击 Arrange 的 clip → Detail View 显示
- [ ] L2.C.2 Detail View 渲染高分辨率波形
- [ ] L2.C.3 Detail 视图与 Arrange 视图播放头同步
- [ ] L2.C.4 点击波形 → 跳到该 timecode

### L2.D Audio 播放引擎

- [ ] L2.D.1 AudioContext 在第一次用户交互时创建
- [ ] L2.D.2 每个 clip 用 `AudioBufferSourceNode` 精确调度
- [ ] L2.D.3 LevelMeter 实时显示主电平
- [ ] L2.D.4 Pause / Resume 暂停 / 续播
- [ ] L2.D.5 Jump to End 跳到最后一个 clip 的结尾

### L2.E MediaBrowser

- [ ] L2.E.1 TransportBar 的 Open WAV 弹原生对话框
- [ ] L2.E.2 选 wav → 读 ArrayBuffer → decodeAudioData 解码
- [ ] L2.E.3 解码后的 AudioBuffer 自动建 track + clip
- [ ] L2.E.4 MediaBrowser 列出已加载 wav
- [ ] L2.E.5 双击 wav → 新建 track + clip
- [ ] L2.E.6 拖到 lane 复制 clip

### L2.F TransportBar

- [ ] L2.F.1 Play 按钮
- [ ] L2.F.2 Pause 按钮
- [ ] L2.F.3 Stop 按钮
- [ ] L2.F.4 Rewind 按钮
- [ ] L2.F.5 Jump to End 按钮
- [ ] L2.F.6 Split 按钮（在播放头处切 clip）

---

## L3 — 持久化 + Undo + 媒体浏览器

> spec: [260623-persistence-undo-media](260623-persistence-undo-media/)

### L3.A 目录型工程格式

- [ ] L3.A.1 Save 弹目录选择对话框
- [ ] L3.A.2 写入 `.mondo-project/project.json`
- [ ] L3.A.3 所有 AudioBuffer 落 `.mondo-project/media/<id>.wav`
- [ ] L3.A.4 Load 选目录后反序列化回内存
- [ ] L3.A.5 `project.json` 是 UTF-8 JSON + 缩进 2
- [ ] L3.A.6 写入用「`.tmp` → rename」原子替换
- [ ] L3.A.7 字段缺失 / 类型不对报错（不静默）

### L3.B Undo / Redo

- [ ] L3.B.1 Cmd+Z 撤销
- [ ] L3.B.2 Cmd+Shift+Z 重做
- [ ] L3.B.3 历史栈 ≤ 100 条
- [ ] L3.B.4 同类操作 800ms 内合并
- [ ] L3.B.5 Undo 后 AudioEngine 实时同步
- [ ] L3.B.6 新操作清空 future 栈

### L3.C 实时 Gain / Pan / Mute / Solo

- [ ] L3.C.1 拖动推子时声音立刻变化
- [ ] L3.C.2 Pan 拖动时声音立刻变化
- [ ] L3.C.3 Mute 立即生效
- [ ] L3.C.4 Solo 把非 solo 的 track 静音

### L3.D 自动保存 + 脏状态

- [ ] L3.D.1 每 30s 静默保存（若脏）
- [ ] L3.D.2 窗口标题加 `*` 表示脏
- [ ] L3.D.3 `beforeunload` 有脏数据弹原生确认框

### L3.E TitleBar + Recent

- [ ] L3.E.1 TitleBar 显示工程名
- [ ] L3.E.2 New / Open / Save / Save As 按钮
- [ ] L3.E.3 Recent Projects 列表
- [ ] L3.E.4 Recent 持久化在 localStorage
- [ ] L3.E.5 Recent ≤ 10 条
- [ ] L3.E.6 Undo / Redo 按钮
- [ ] L3.E.7 应用菜单与 TitleBar 双向触发

### L3.F 媒体浏览器：浏览文件夹

- [ ] L3.F.1 Browse Folder 按钮
- [ ] L3.F.2 列出 `.wav` 文件 + size + duration
- [ ] L3.F.3 双击 wav → 新建 track + clip
- [ ] L3.F.4 拖到 track lane → 新建 track + clip

---

## L4 — 单文件波形编辑器

> spec: [260624-single-file-editor](260624-single-file-editor/)

### L4.A 依赖清理 + 编码抽取

- [ ] L4.A.1 `package.json` 移除 wavesurfer.js
- [ ] L4.A.2 `src/audio/wavEncoder.ts` 已删除
- [ ] L4.A.3 WAV 编码抽到独立工具供 L5 复用

### L4.B 高分辨率 Canvas 波形

- [ ] L4.B.1 左右声道分占半屏，中间 1px 分隔线
- [ ] L4.B.2 0 dBFS 在上、-inf 在中分界线
- [ ] L4.B.3 横向 dB 网格 -6 / -12 / -24 / -48
- [ ] L4.B.4 缩放后能看清波形细节

### L4.C MiniMap

- [ ] L4.C.1 MiniMap 高度 60~80px + 全长波形
- [ ] L4.C.2 当前 viewport 半透明矩形高亮
- [ ] L4.C.3 拖中段 → 主视图滚动跟随
- [ ] L4.C.4 拖两边 → 改变 viewport 起止时间
- [ ] L4.C.5 选区在 MiniMap 上画细线 / 阴影

### L4.D 工具栏 + 工具切换

- [ ] L4.D.1 Select：拖 → 画时间选区
- [ ] L4.D.2 Razor：点 → 在该位置切分 clip
- [ ] L4.D.3 Zoom：拖 → 选区后 zoom in；空白处点 → zoom out
- [ ] L4.D.4 快捷键 `S / R / Z` 切换工具
- [ ] L4.D.5 快捷键 `Esc` 清空选区

### L4.E 时间选区 + 编辑动作

- [ ] L4.E.1 Delete：删除选区，前后衔接
- [ ] L4.E.2 Trim：保留选区，删除选区外
- [ ] L4.E.3 Copy：选区拷贝到内存剪贴板
- [ ] L4.E.4 Paste：播放头处插入剪贴板内容
- [ ] L4.E.5 Split：选区边界切两刀
- [ ] L4.E.6 Zoom To Selection：viewport 收缩到选区
- [ ] L4.E.7 所有动作走 L3 undo 栈

### L4.F 播放选区预览

- [ ] L4.F.1 有选区时 Play 只播 `[sel.start, sel.end]`
- [ ] L4.F.2 无选区时行为不变（从播放头开始）
- [ ] L4.F.3 播完自动暂停

### L4.G InfoPanel

- [ ] L4.G.1 显示 clip.name / duration / sampleRate / numChannels
- [ ] L4.G.2 选区时显示 sel.start / sel.end / sel.duration
- [ ] L4.G.3 时长换算采样数
- [ ] L4.G.4 BPM > 0 时换算 bar:beat:tick（480 ticks/beat）

### L4.H 选区可视化同步到 Arrange

- [ ] L4.H.1 TrackLane ClipBlock 画两条竖线 + 半透明色块
- [ ] L4.H.2 非 active clip 不画

### L4.I 撤销集成

- [ ] L4.I.1 每个动作最终调 `commit(label)`
- [ ] L4.I.2 Undo 后 AudioEngine 重调度活源
- [ ] L4.I.3 同 label 800ms 内合并

---

## L5 — MIDI + MusicXML + 录音 + 导出

> spec: [260625-midi-mxml-record-export](260625-midi-mxml-record-export/)
> **状态：已实现**。所有条目初始为 0 勾选，等人工验收。

### L5.A 数据模型 + Schema

- [ ] L5.A.1 `AudioTrack.kind: 'audio' | 'midi'` 字段
- [ ] L5.A.2 `MidiClip` / `MidiNote` 类型存在
- [ ] L5.A.3 `AnyClip` 联合 + `isAudioClip` / `isMidiClip` guard
- [ ] L5.A.4 `Project.clips: AnyClip[]`
- [ ] L5.A.5 `PersistedTrack` 持久化 `kind`
- [ ] L5.A.6 `PersistedProject.midiClips` 独立段
- [ ] L5.A.7 `PROJECT_SCHEMA_VERSION = 2`
- [ ] L5.A.8 v1 → v2 自动迁移（缺 kind → audio、midiClips 空）
- [ ] L5.A.9 保存 v2 工程 + 重新加载 → 字段不丢

### L5.B SMF / MusicXML

- [ ] L5.B.1 `parseMidi` / `dumpMidi` 字节级往返
- [ ] L5.B.2 `toMidiNotes` 提取 note on/off 配对
- [ ] L5.B.3 `fromMidiNotes` 写出可被第三方 DAW 识别的 SMF
- [ ] L5.B.4 `parseMusicXml` 读 partwise 提取 notes / tempo / time sig
- [ ] L5.B.5 `buildMusicXml` 输出可被 MuseScore / Finale 重新打开
- [ ] L5.B.6 `importMidiClip(trackId, name, notes, duration)` 落工程

### L5.C SynthEngine

- [ ] L5.C.1 `midiNoteToFreq` A4=440Hz 准确
- [ ] L5.C.2 `triggerNote` 调度单个 note，ADSR 包络生效
- [ ] L5.C.3 `triggerDrumHit` 鼓点白噪声 + 短包络
- [ ] L5.C.4 4 voice 抢声（steal oldest）
- [ ] L5.C.5 `panic()` 立即停所有 voice
- [ ] L5.C.6 SynthEngine 可被 OfflineAudioContext 复用

### L5.D AudioEngine dispatch

- [ ] L5.D.1 `AudioEngine.play` 按 `clip.kind` 分流
- [ ] L5.D.2 audio clip 走老 `createBufferSource` 路径不破坏
- [ ] L5.D.3 midi clip 走 `SynthEngine.triggerNote` 听得见
- [ ] L5.D.4 mute / solo 对 midi clip 同样生效
- [ ] L5.D.5 live / offline 调度走同一套路径

### L5.E 录音

- [ ] L5.E.1 TransportBar `● Rec` 按钮触发录音
- [ ] L5.E.2 首次需授权麦克风（getUserMedia）
- [ ] L5.E.3 录音期间 `■ Rec Xs` 实时显示 elapsed
- [ ] L5.E.4 Stop 后 `AudioBuffer` 落到第一个 audio track 末尾
- [ ] L5.E.5 没有 audio track 时自动新建
- [ ] L5.E.6 录音自动 commit 到 undo 栈

### L5.F Bounce / 导出

- [ ] L5.F.1 TitleBar `Bounce` 按钮
- [ ] L5.F.2 弹 `saveWavDialog` 选目标
- [ ] L5.F.3 渲染过程中 `Bouncing…` 状态显示
- [ ] L5.F.4 输出 .wav 落盘，文件可播放
- [ ] L5.F.5 Bounce 范围默认 `[0, lastClipEnd]`
- [ ] L5.F.6 支持选 sample rate / channels（默认 48000 / 2）

### L5.G UI：Arrange 头 / Clip 块

- [ ] L5.G.1 `TrackHeader` 按 kind 显示 A / M 徽章
- [ ] L5.G.2 `MidiClipBlock` 在 TrackLane 上画 piano roll
- [ ] L5.G.3 midi clip 可拖动（move）
- [ ] L5.G.4 midi clip 双击 → 选中（DetailView 占位）
- [ ] L5.G.5 midi clip 选中后 Arrange 显示激活色

### L5.H IPC

- [ ] L5.H.1 `saveWavDialog` 主进程注册
- [ ] L5.H.2 `openMusicXmlDialog` 主进程注册
- [ ] L5.H.3 `saveMusicXmlDialog` 主进程注册
- [ ] L5.H.4 `writeFile` / `readFileBytes` 主进程注册
- [ ] L5.H.5 preload 暴露 + `MondoApi` 类型补齐
- [ ] L5.H.6 .mxl 文件弹错并提示

### L5.I 验证

- [ ] L5.I.1 `pnpm typecheck` 通过
- [ ] L5.I.2 `pnpm build` 通过
- [ ] L5.I.3 `pnpm lint` 通过
- [ ] L5.I.4 dev 启动主窗口不白屏
- [ ] L5.I.5 创建 MIDI track + bounce 包含该 midi 听得到声音
- [ ] L5.I.6 录音一次 + 保存工程 + 重新加载 + 播放 audio clip 正常

---

## 维护约定

1. 每次新 milestone 落地后，**追加**新章节
2. 章节内条目初始全部未勾选
3. 人工测试通过 → 改成 `[x]`
4. 失效 / 删功能 → 删除对应条目（不要留着误导）
5. 大改 / 重写 → 整章节重建（保留版本号在标题里，比如「L4（旧 wavesurfer）」）

---

## L6 — 菜单与轨道头重做

> spec: [260624-menu-and-track-header-redo](260624-menu-and-track-header-redo/README.md)
> **状态：阶段 1 + 阶段 2 已实现**。所有条目初始为 0 勾选，等人工验收。

### L6.0 全局

- [ ] L6.0.1 commandBus 单例可注册 / dispatch / 订阅 enable 变化
- [ ] L6.0.2 命令 id / label / shortcut / enabled / submenu / run 接口齐
- [ ] L6.0.3 顶栏 9 个按钮（File / Edit / Multitrack / Clip / Effects / Favorites / View / Window / Help）位于 TitleBar 下方独立一行
- [ ] L6.0.4 outside-click / Esc 关闭菜单
- [ ] L6.0.5 菜单项 enable 状态随 store 状态变化自动刷新
- [ ] L6.0.6 快捷键统一 Win Ctrl 风格，不区分 Cmd
- [ ] L6.0.7 焦点在 input / textarea 时快捷键不抢
- [ ] L6.0.8 ESC 单一按键 → Deselect

### L6.1 File 菜单

> spec: [phase-1-menu-skeleton-and-file](260624-menu-and-track-header-redo/phase-1-menu-skeleton-and-file/README.md)

- [ ] L6.1.1 New（Ctrl+N）清空工程，dirty 时弹确认
- [ ] L6.1.2 Open...（Ctrl+O）弹目录选择
- [ ] L6.1.3 Open Recent 子菜单列出 recentProjects，点击加载
- [ ] L6.1.4 Open Recent 底部"清空最近"可用
- [ ] L6.1.5 Close 等同 New 但走 close 语义
- [ ] L6.1.6 Save（Ctrl+S）走 saveProject
- [ ] L6.1.7 Save As...（Ctrl+Shift+S）强制弹目录
- [ ] L6.1.8 Revert：没有 projectPath 时 disabled；dirty 提示后 loadProject(path)
- [ ] L6.1.9 Import Audio File... 走 openWav 流程
- [ ] L6.1.10 Import MIDI... 弹 .mid 选择 → parseMidi → importMidiClip
- [ ] L6.1.11 Import MusicXML... 走 openMusicXmlDialog → parseMusicXml → importMidiClip
- [ ] L6.1.12 Import 缺 MIDI track 时自动 addMidiTrack
- [ ] L6.1.13 Export Selection as WAV... 没有 DetailView 选区时 disabled
- [ ] L6.1.14 Bounce to WAV...（Ctrl+Shift+M）弹 saveWavDialog → 写 WAV
- [ ] L6.1.15 Export MIDI as SMF... 没有 midi clip 时 disabled
- [ ] L6.1.16 Export as MusicXML... 没有 midi clip 时 disabled
- [ ] L6.1.17 Project Settings... 弹窗可改 name / sampleRate / tempo / loop
- [ ] L6.1.18 Exit 调 window.close

### L6.2 Edit 菜单

> spec: [phase-2-edit-and-multitrack](260624-menu-and-track-header-redo/phase-2-edit-and-multitrack/README.md)

- [ ] L6.2.1 Undo（Ctrl+Z）走 store.undo
- [ ] L6.2.2 Undo label 动态显示最后一次提交标签
- [ ] L6.2.3 Redo（Ctrl+Shift+Z）走 store.redo
- [ ] L6.2.4 Cut（Ctrl+X）= Copy + Delete
- [ ] L6.2.5 Copy（Ctrl+C）走 copySelection
- [ ] L6.2.6 Paste（Ctrl+V）走 pasteAtPlayhead
- [ ] L6.2.7 Delete（Delete 键）走 deleteSelection
- [ ] L6.2.8 Duplicate（Ctrl+D）走 duplicateSelection（创建 buffer 副本）
- [ ] L6.2.9 Select All（Ctrl+A）选中第一个 clip（多选未实装）
- [ ] L6.2.10 Deselect（Esc）清 selection + currentClipId
- [ ] L6.2.11 Preferences... 占位弹窗
- [ ] L6.2.12 全部命令 enabled 状态实时跟随 store

### L6.3 Multitrack 菜单

- [ ] L6.3.1 Add Audio Track 创建空 audio track（无 clip）
- [ ] L6.3.2 Add MIDI Track 走 addMidiTrack
- [ ] L6.3.3 Delete Track 至少保留 1 条时 disabled
- [ ] L6.3.4 Rename Track... 弹输入框 → 改名
- [ ] L6.3.5 Track Color... 调 setTrackColor
- [ ] L6.3.6 Mute All Tracks / Unmute All
- [ ] L6.3.7 Unsolo All
- [ ] L6.3.8 Solo All disabled（互斥机制下不支持）
- [ ] L6.3.9 Arm for Recording 切换 armed 标志
- [ ] L6.3.10 Track Mixer... 占位

### L6.4 Solo 互斥

- [ ] L6.4.1 任意 track solo → 其他 track 自动 unsolo
- [ ] L6.4.2 取消 solo 后所有 track 都非 solo
- [ ] L6.4.3 Solo 期间播放只走 solo 那条（已有 AudioEngine 逻辑不破坏）

### L6.99 验证

- [ ] L6.99.1 `pnpm typecheck` 通过
- [ ] L6.99.2 `pnpm build` 通过
- [ ] L6.99.3 dev 启动主窗口不白屏
- [ ] L6.99.4 File / Edit / Multitrack / Clip / Effects 菜单全部下拉可见
- [ ] L6.99.5 File 各命令在 UI 与快捷键均能 dispatch

---

### L6.5 Clip 菜单 + Track Header 重做

> spec: [phase-3-clip-and-track-header](260624-menu-and-track-header-redo/phase-3-clip-and-track-header/README.md)

#### Clip 菜单

- [ ] L6.5.1 Rename Clip... 弹输入框 → 改名
- [ ] L6.5.2 Clip Color... 弹 8 色 + hex 选择器
- [ ] L6.5.3 Clip Gain... 弹 dB 输入 → 转线性 gain
- [ ] L6.5.4 Clip Properties... 综合 Rename/Color/Gain 入口
- [ ] L6.5.5 Split at Playhead 单选时切一刀
- [ ] L6.5.6 Split at Selection Edges 走 splitSelection（DetailView 选区）
- [ ] L6.5.7 Group Clips ≥2 个选中时可建组
- [ ] L6.5.8 Ungroup Clips 选中组内 clip 可拆组
- [ ] L6.5.9 Lock Clip 锁定后拖动 / resize 失效
- [ ] L6.5.10 Unlock Clip 解锁
- [ ] L6.5.11 Snap to Zero Crossings 边界就近对齐过零点
- [ ] L6.5.12 Clip 全部命令 enabled 实时跟随 selection / currentClipId

#### 多选

- [ ] L6.5.13 单击 clip = 单选
- [ ] L6.5.14 Ctrl+Click = toggle 该 clip
- [ ] L6.5.15 Shift+Click = 范围选
- [ ] L6.5.16 空白点击 = 清选
- [ ] L6.5.17 Esc = 清选 + 清 currentClipId

#### Track Header v2

- [ ] L6.5.18 头部竖条颜色显示
- [ ] L6.5.19 Kind 徽章 A / M
- [ ] L6.5.20 M / S / R 三按钮（M/S 全 track 可见，R 仅 audio）
- [ ] L6.5.21 R 高亮（armed=true）显示紫色激活
- [ ] L6.5.22 Gain 显示 dB 文字，双击弹出 dB 输入
- [ ] L6.5.23 Pan 显示 C / L100 / R100 文字
- [ ] L6.5.24 右键 track 区域弹 context menu（含 Rename / Delete Track）
- [ ] L6.5.25 Lock icon 在选中 clip 锁定时显示

#### 数据模型 / Group

- [ ] L6.5.26 AnyClip 新增 color / locked 字段
- [ ] L6.5.27 Project.groups: ClipGroup[]
- [ ] L6.5.28 schema v3 + v2→v3 migration
- [ ] L6.5.29 Group 内 clip 同色边框显示
- [ ] L6.5.30 Group 内任一 clip 移动 → 整组平移

---

### L6.6 Effects 占位架构

> spec: [phase-4-effects-placeholder](260624-menu-and-track-header-redo/phase-4-effects-placeholder/README.md)

#### 数据模型

- [ ] L6.6.1 AudioTrack.effects?: EffectInstance[]
- [ ] L6.6.2 EffectInstance 字段 id / type / enabled / params
- [ ] L6.6.3 三种 type: gain / pan / invertPhase
- [ ] L6.6.4 schema 兼容（旧工程 effects: [] 默认）

#### 节点工厂

- [ ] L6.6.5 `buildEffectChain(ctx, instances)` 串接成 { input, output }
- [ ] L6.6.6 bypass 时跳过该节点
- [ ] L6.6.7 Effect dispose 释放节点

#### AudioEngine 串接

- [ ] L6.6.8 调度 audio clip → effectInput → effect chain → track.gain
- [ ] L6.6.9 调度 midi notes → effectInput → effect chain → track.gain
- [ ] L6.6.10 `applyLiveTrackChanges` 同步 param 变化
- [ ] L6.6.11 `rebuildAllEffects` 重建 chain（增删 / enabled 时）
- [ ] L6.6.12 Bounce 走同一套 path（Bounce.ts 串接）

#### 命令

- [ ] L6.6.13 EFFECTS_ADD_GAIN / PAN / INVERT_PHASE 可用
- [ ] L6.6.14 EFFECTS_BYPASS_ALL 一键全 bypass
- [ ] L6.6.15 EFFECTS_REMOVE_ALL 一键全删
- [ ] L6.6.16 EFFECTS_TOGGLE_RACK 开关面板

#### Effect Rack UI

- [ ] L6.6.17 右侧抽屉面板 toggle 显示
- [ ] L6.6.18 列出当前 track effects，每行 enabled + Remove
- [ ] L6.6.19 Gain 类型行显示 0..2 滑块
- [ ] L6.6.20 Pan 类型行显示 -1..1 滑块
- [ ] L6.6.21 Invert Phase 类型行只显示 "-1 (反相)"
- [ ] L6.6.22 底部 + Add Effect 下拉
- [ ] L6.6.23 顶部 close 按钮关抽屉

#### 验证

- [ ] L6.6.24 Add Gain Effect → 播放听得到音量变化
- [ ] L6.6.25 调节 Gain param 实时生效（不打断播放）
- [ ] L6.6.26 Bypass All → 立即恢复原音
- [ ] L6.6.27 Remove → 节点消失，音量复原
- [ ] L6.6.28 保存工程 + 重载 → effect 列表不丢

### L6.7 Favorites + View（阶段 5）

> spec: [phase-5-favorites-and-view](260624-menu-and-track-header-redo/phase-5-favorites-and-view/README.md)

#### 数据模型 / 命令

- [ ] L6.7.1 `useProjectStore.ui` 含 5 个 show* 开关 + trackHeight
- [ ] L6.7.2 `useProjectStore.snapping` 含 grid / clipEdges / playhead
- [ ] L6.7.3 `useProjectStore.favorites: string[]`
- [ ] L6.7.4 toggleUi / setTrackHeight / toggleSnapping / addFavorite / removeFavorite 5 个 action
- [ ] L6.7.5 `src/commands/ids.ts` 加 15 个 View 命令 id
- [ ] L6.7.6 `registerViewCommands` 注册全部 Zoom / Snapping / Show-Hide / TrackHeight

#### View — Zoom

- [ ] L6.7.7 Zoom In（Ctrl+=）/ Out（Ctrl+-） 横向缩放
- [ ] L6.7.8 Zoom to Fit（Ctrl+0）按工程长度自适应
- [ ] L6.7.9 Zoom to Selection（Ctrl+Shift+0）按选区缩放；无选 disabled

#### View — Snapping

- [ ] L6.7.10 Snap to Grid（Shift+G）拖拽吸附到 1/4 拍
- [ ] L6.7.11 Snap to Clip Edges（Shift+E）吸附到其它 clip 端点
- [ ] L6.7.12 Snap to Playhead（Shift+P）吸附到播放头
- [ ] L6.7.13 全部关闭 → 拖拽位置完全自由

#### View — Show / Hide

- [ ] L6.7.14 Time Ruler toggle 隐藏/恢复顶部 ruler
- [ ] L6.7.15 Mini-map toggle 隐藏/恢复 DetailView 顶部缩略
- [ ] L6.7.16 Track Header Details toggle 折叠第二行
- [ ] L6.7.17 Media Browser toggle 隐藏/恢复左栏
- [ ] L6.7.18 Level Meters toggle 隐藏/恢复底部电平

#### View — Track Height

- [ ] L6.7.19 Small（40px）/ Medium（72px）/ Large（120px）三选一
- [ ] L6.7.20 行高切换立即可见
- [ ] L6.7.21 trackHeight 持久化（schema v5）

#### Favorites

- [ ] L6.7.22 空 favorites 显示 "(Empty) Add via right-click"
- [ ] L6.7.23 添加 view:* 命令 → Favorites 菜单出现该命令
- [ ] L6.7.24 子菜单 "Remove from Favorites" 移除
- [ ] L6.7.25 TrackLane / TrackHeader 右键有 "Add to Favorites" 子菜单
- [ ] L6.7.26 favorites 持久化（schema v5 → 重启工程仍在）

#### 主进程菜单

- [ ] L6.7.27 View 菜单 native：Zoom ×4 / Snapping 子菜单 / Show-Hide 子菜单 / TrackHeight 子菜单
- [ ] L6.7.28 Snapping / Show-Hide / TrackHeight native 显示 ✓ 标记
- [ ] L6.7.29 Favorites 菜单 native：动态列出 favorites + Run / Remove 子项
- [ ] L6.7.30 enable 快照覆盖 View id + favorites 同步

#### 验证

- [ ] L6.7.31 pnpm typecheck 通过
- [ ] L6.7.32 pnpm build 通过
- [ ] L6.7.33 dev 启动 → 顶栏 9 个菜单全部显示
- [ ] L6.7.34 Zoom In / Out 视觉可见；快捷键可用
- [ ] L6.7.35 关 Snap to Grid → 拖拽 clip 不再吸附到 grid
- [ ] L6.7.36 关 Show Time Ruler → 顶部 ruler 立即消失
- [ ] L6.7.37 切 Track Height S/M/L 行高明显变化；刷新后保留
- [ ] L6.7.38 右键 → Add to Favorites → Favorites 菜单出现新项
- [ ] L6.7.39 Save + Close + Open → favorites 仍存在

### L6.8 Window + Help + 端到端贯通（阶段 6）

> spec: [phase-6-window-help-and-e2e](260624-menu-and-track-header-redo/phase-6-window-help-and-e2e/README.md)
> 端到端流文档: [e2e-flows.md](260624-menu-and-track-header-redo/phase-6-window-help-and-e2e/e2e-flows.md)

#### Window 菜单

- [ ] L6.8.1 `Window → New Project Window` 打开新窗口（独立进程内多窗口）
- [ ] L6.8.2 `Ctrl+Shift+N` 快捷键触发新窗口
- [ ] L6.8.3 多窗口时 `Window → Close Window` 项 enabled；只有一个窗口时 disabled
- [ ] L6.8.4 `Ctrl+W` 关闭当前窗口
- [ ] L6.8.5 `Window → Toggle Full Screen` 切换 F11
- [ ] L6.8.6 dev 模式显示 `Window → Toggle DevTools` 切换 DevTools
- [ ] L6.8.7 dev 模式 `Ctrl+Shift+I` 快捷键有效
- [ ] L6.8.8 关闭最后一个窗口不退出 app（macOS 标准行为在 Windows 上退出）

#### Help 菜单

- [ ] L6.8.9 `Help → Documentation` 弹出 Documentation 弹窗
- [ ] L6.8.10 Documentation 含 Quick Start / Key Concepts / Project Storage / Get Help 4 节
- [ ] L6.8.11 `Help → Shortcuts` 弹出 Shortcuts 弹窗
- [ ] L6.8.12 Shortcuts 弹窗至少分 6 组：Transport / File / Edit / Multitrack / View / Window
- [ ] L6.8.13 `Help → About Mondo` 弹出 About 弹窗
- [ ] L6.8.14 About 弹窗通过 `getVersions` 显示 App / Electron / Node.js / Build 4 行
- [ ] L6.8.15 `Help → Open Logs Folder` 弹出 userData/logs 文件夹
- [ ] L6.8.16 任意 Help 弹窗按 `Esc` 关闭
- [ ] L6.8.17 任意 Help 弹窗点击 backdrop 关闭
- [ ] L6.8.18 Help 弹窗不阻塞主窗口（仍可操作菜单/快捷键）

#### 端到端流 1 — 新建→录音→Bounce→关闭→重开→还原

- [ ] L6.8.19 File → New 清空工程
- [ ] L6.8.20 TransportBar ● Rec 录 5 秒
- [ ] L6.8.21 File → Bounce to WAV 成功导出可播放文件
- [ ] L6.8.22 File → Save Project 写盘
- [ ] L6.8.23 File → Close Project 回到空
- [ ] L6.8.24 File → Open Project 还原所有 Track / Clip / fader 值
- [ ] L6.8.25 Save + Open 流程下 trackHeight / snapping / favorites 全部还原

#### 端到端流 2 — 导入 SMF→MIDI Track→播放→Bounce

- [ ] L6.8.26 Multitrack → Add MIDI Track
- [ ] L6.8.27 File → Import → MIDI File 选 .mid 成功导入
- [ ] L6.8.28 选中 MIDI clip → Space 听到合成器
- [ ] L6.8.29 File → Bounce to WAV 包含 MIDI 渲染

#### 端到端流 3 — 导入 MusicXML→编辑→导出回环

- [ ] L6.8.30 File → Import → MusicXML 选 .musicxml
- [ ] L6.8.31 DetailView 打开 piano-roll
- [ ] L6.8.32 改一个音符 pitch → store 变更
- [ ] L6.8.33 File → Export → Export as MusicXML 导出
- [ ] L6.8.34 导出与原文件文本 diff（除改动的 pitch）一致

#### 端到端流 4 — 多选 clip→批量 Mute/Split→Undo/Redo

- [ ] L6.8.35 ArrangeView Ctrl+Click 多选 3 个 clip 高亮
- [ ] L6.8.36 Clip → Split at Playhead 切成 6 段
- [ ] L6.8.37 Undo 一次恢复为 3 段
- [ ] L6.8.38 Redo 一次恢复为 6 段
- [ ] L6.8.39 多选 2 个 clip → Clip → Properties → gain=0 静音

#### 端到端流 5 — 快捷键 ↔ 菜单 ↔ 按钮状态同步

- [ ] L6.8.40 `Ctrl+S` 触发 Save + File → Save 项 enabled 同步
- [ ] L6.8.41 `Ctrl+Z` / `Ctrl+Shift+Z` Undo / Redo
- [ ] L6.8.42 `Ctrl+A` 在 ArrangeView 选中所有 clip
- [ ] L6.8.43 `Esc` 取消选择
- [ ] L6.8.44 View → Snap to Grid 菜单 ✓ 状态可切换
- [ ] L6.8.45 TrackHeader 折叠 → View → Track Header Details 同步 ✓
- [ ] L6.8.46 F9 切换 Effect Rack → Multitrack → Toggle Effect Rack 同步
- [ ] L6.8.47 File → New Project Window 开启后 Window → Close Window enabled
- [ ] L6.8.48 native menu checkbox 实时反映 View 状态

#### 自动化与质量门

- [ ] L6.8.49 `pnpm typecheck` 通过
- [ ] L6.8.50 `pnpm build` 通过
- [ ] L6.8.51 dev 启动 → 9 个顶栏菜单（File / Edit / Multitrack / Clip / Effects / Favorites / View / Window / Help）全部可点
- [ ] L6.8.52 5 条端到端流全部跑通 + 截图存档
- [ ] L6.8.53 README 总览章节 12 全部 [x]

## L7 — Mixer 调音台 + 配器库 + Loop 库

> 父总览：[260627-mixer-and-instruments](260627-mixer-and-instruments/README.md)
> 阶段 1 — SoundFont 加载器 + 音色绑定（spec：[260627-mixer-and-instruments](260627-mixer-and-instruments/README.md)）

### L7.1 SoundFont 加载器 + 音色绑定（阶段 1）

#### 数据模型

- [ ] L7.1.1 `AudioTrack.instrument` 是可选字段，旧工程无此字段时不报错
- [ ] L7.1.2 `PROJECT_SCHEMA_VERSION = 6`
- [ ] L7.1.3 `migrateV5ToV6` 不破坏旧字段（默认 instrument = undefined）
- [ ] L7.1.4 `fromPersisted` 把 `instrument` 还原到 track

#### SoundFont 加载器

- [ ] L7.1.5 `loadSf2(ctx, bytes)` 接受 ArrayBuffer 返回 SoundFont
- [ ] L7.1.6 `SoundFont.findByProgram(0)` 返回第一个 preset
- [ ] L7.1.7 `SoundFontPlayer.triggerNote` 调度一个 AudioBufferSourceNode
- [ ] L7.1.8 `builtInInstruments` 包含 4 个 SynthEngine 波形作为 v1 占位
- [ ] L7.1.9 `resolveBuiltInSynthParams('built-in:sine')` 返回 sine SynthParams

#### AudioEngine 集成

- [ ] L7.1.10 MIDI Track 有 instrument 时调度走对应路径
- [ ] L7.1.11 MIDI Track 无 instrument 时走 SynthEngine fallback（不报错）
- [ ] L7.1.12 `loadInstrumentFile(sourcePath)` 把 SF2 文件缓存到 `sfCache`
- [ ] L7.1.13 `setInstrument(sourceKey, sf)` 手动注入已加载 SF

#### IPC

- [ ] L7.1.14 `instruments:openSf2` 在 main 注册
- [ ] L7.1.15 `instruments:readSf2` 在 main 注册
- [ ] L7.1.16 `window.mondo.openInstrumentFile()` 在 renderer 可调用
- [ ] L7.1.17 `window.mondo.readInstrumentFile(absPath)` 返回 ArrayBuffer
- [ ] L7.1.18 取消文件选择返回 `null`（不抛错）

#### UI

- [ ] L7.1.19 MIDI Track 显示"音色"按钮（带图标/文字）
- [ ] L7.1.20 Audio Track 不显示"音色"按钮
- [ ] L7.1.21 InstrumentPicker 列出内置 4 个 + "Load .sf2..."
- [ ] L7.1.22 选中内置音色 → TrackHeader 显示音色名
- [ ] L7.1.23 ESC / backdrop 关闭 InstrumentPicker
- [ ] L7.1.24 加载用户 SF2 成功后，新音色出现在列表

#### 持久化

- [ ] L7.1.25 Save + Close + Open 后 MIDI Track 音色选择保留
- [ ] L7.1.26 schema v5 工程 → v6 自动迁移，音色字段为 undefined 不报错

#### 自动化 / 质量门

- [ ] L7.1.27 `pnpm typecheck` 通过
- [ ] L7.1.28 `pnpm build` 通过
- [ ] L7.1.29 全部新增命令通过 `commandBus.register` 注册
- [ ] L7.1.30 `InstrumentPickerHost` 在 App.tsx 挂载

### L7.2 EQ + Compressor（阶段 2）

#### EQ 工厂

- [ ] L7.2.1 `eq` 工厂返回 `{ input: BiquadFilter, output: BiquadFilter }`（low 输入，high 输出）
- [ ] L7.2.2 low/mid/high 三段已串接
- [ ] L7.2.3 `update()` 同步 low/mid/high 全部 7 个参数（频率/增益/Q）

#### Compressor 工厂

- [ ] L7.2.4 `compressor` 工厂返回 DynamicsCompressorNode
- [ ] L7.2.5 默认参数：threshold=-24 / knee=30 / ratio=4 / attack=0.003 / release=0.25
- [ ] L7.2.6 `update()` 同步 5 个参数

#### 命令注册

- [ ] L7.2.7 `effects:addEq` 命令注册
- [ ] L7.2.8 `effects:addCompressor` 命令注册
- [ ] L7.2.9 选中 Track 后命令 enabled

#### Knob 组件

- [ ] L7.2.10 `<Knob>` 接受 value/min/max/step/onChange
- [ ] L7.2.11 拖动改变 value（垂直拖动，up = 增加）
- [ ] L7.2.12 双击重置 defaultValue
- [ ] L7.2.13 显示当前数值（按 format 渲染）

#### Effect Rack UI

- [ ] L7.2.14 EQ 类型 Effect Rack 显示 7 个 Knob
- [ ] L7.2.15 Compressor 类型 Effect Rack 显示 5 个 Knob
- [ ] L7.2.16 Bypass checkbox 工作
- [ ] L7.2.17 Remove 按钮工作
- [ ] L7.2.18 数值改动后立即同步到 AudioEngine

#### 持久化

- [ ] L7.2.19 EQ / Compressor 写入 project.json
- [ ] L7.2.20 Save + Close + Open 后 EQ / Comp 配置还原

#### 自动化 / 质量门

- [ ] L7.2.21 `pnpm typecheck` 通过
- [ ] L7.2.22 `pnpm build` 通过

### L7.3 Loop 库（阶段 3）

#### 数据模型 + 内置库

- [ ] L7.3.1 `Loop` 接口包含 id/source/kind/name/category/trackName/bars
- [ ] L7.3.2 `BUILT_IN_LOOPS` 包含 16 条（drums / bass / chords / ambient 各 4）
- [ ] L7.3.3 `getBuiltinNotes(loopId, tempoBpm)` runtime 生成对应 MIDI notes

#### IPC

- [ ] L7.3.4 `loops:importAudio` IPC 注册，复制文件到工程目录 `media/loops/`
- [ ] L7.3.5 `loops:importMidi` IPC 注册
- [ ] L7.3.6 `window.mondo.importLoopAudio()` 返回 `{ path, name, kind } | null`
- [ ] L7.3.7 `window.mondo.importLoopMidi()` 返回 `{ path, name, kind } | null`

#### Store

- [ ] L7.3.8 `useProjectStore.userLoops: Loop[]` 字段
- [ ] L7.3.9 `addUserLoop(loop)` action
- [ ] L7.3.10 `addLoopToArrange(loopId, targetTrackId, startSec)` action

#### 命令注册

- [ ] L7.3.11 `loops:importAudio` 命令注册
- [ ] L7.3.12 `loops:importMidi` 命令注册
- [ ] L7.3.13 `loops:dropToArrange` 命令注册

#### UI

- [ ] L7.3.14 MediaBrowser 加 "Loops" 标签（与 Media 并列）
- [ ] L7.3.15 Loops 标签列出 16 个内置（4 类按颜色区分）
- [ ] L7.3.16 导入 Loop 后新 Loop 出现在列表
- [ ] L7.3.17 Loop 项 draggable（`application/x-mondo-loop`）
- [ ] L7.3.18 drop 到 Arrange 空区域 → 新建 Track + Clip
- [ ] L7.3.19 drop 到 Track → 在该 Track 创建 Clip
- [ ] L7.3.20 Lanes drop handler 接受 loop MIME

#### 自动化 / 质量门

- [ ] L7.3.21 `pnpm typecheck` 通过
- [ ] L7.3.22 `pnpm build` 通过
- [ ] L7.3.23 现有 Media 标签不受影响

### L7.4 Mixer 调音台视图 + Reverb Bus（阶段 4）

#### 数据模型

- [ ] L7.4.1 `UiState.view` 是 'arrange' | 'detail' | 'mixer'
- [ ] L7.4.2 `UiState.reverbBusEnabled / reverbBusLevel` 默认 true / 0.5
- [ ] L7.4.3 `AudioTrack.sends?: { reverb?: number }` 字段
- [ ] L7.4.4 `setView / setReverbBusEnabled / setReverbBusLevel / setTrackSend / setTrackMute / setTrackSolo` actions

#### Reverb Bus 引擎

- [ ] L7.4.5 `initReverbBus()` 创建 ConvolverNode + 合成 IR
- [ ] L7.4.6 IR 用指数衰减（约 1 秒）
- [ ] L7.4.7 每轨 Send GainNode 连接到 Reverb Bus
- [ ] L7.4.8 `setTrackSend(trackId, 0)` 时 Send mute
- [ ] L7.4.9 `setReverbBusEnabled(false)` 整体断开

#### MixerView

- [ ] L7.4.10 MixerView 横向滚动 + 每轨一列
- [ ] L7.4.11 Master 列显示
- [ ] L7.4.12 Vol 推子 → track.gain
- [ ] L7.4.13 Pan 旋钮 → track.pan
- [ ] L7.4.14 M / S / R 按钮工作
- [ ] L7.4.15 Insert 链列出 effects
- [ ] L7.4.16 Send Rev 旋钮工作

#### 视图切换

- [ ] L7.4.17 View → View Mode → Mixer 切换视图
- [ ] L7.4.18 切换不丢 store 状态
- [ ] L7.4.19 View 菜单 View Mode 子菜单存在
- [ ] L7.4.20 TransportBar 视图切换按钮（Arrange / Detail / Mixer）

#### 命令注册

- [ ] L7.4.21 `view:switchArrange / Detail / Mixer` 命令
- [ ] L7.4.22 `reverbBus:toggle` 命令
- [ ] L7.4.23 `registerViewSwitchCommands()` 接入 `registerAllCommands()`

#### 持久化

- [ ] L7.4.24 view 字段写入 project.json
- [ ] L7.4.25 reverbBusEnabled / reverbBusLevel 写入
- [ ] L7.4.26 sends.perTrack 写入
- [ ] L7.4.27 Save + Close + Open 后所有状态还原

#### 自动化 / 质量门

- [ ] L7.4.28 `pnpm typecheck` 通过
- [ ] L7.4.29 `pnpm build` 通过
- [ ] L7.4.30 切换视图不重建 TrackLane / DetailView

### L7.6 端到端流（7 条）

> 详细：[260627-mixer-and-instruments/e2e-flows.md](260627-mixer-and-instruments/e2e-flows.md)

- [ ] L7.6.1 **E1** MIDI 选音色 → 播放（Add MIDI Track → InstrumentPicker 选 Saw Lead → piano-roll 录 4 音符 → Play 听到锯齿波）
- [ ] L7.6.2 **E2** EQ 切频段（Audio Track + Effects → Add EQ → Low dB +12 → 高频 -12 → 听到低频增 / 高频减）
- [ ] L7.6.3 **E3** Compressor 压动态（Add Compressor → Thresh -20 / Ratio 8 → 听到动态范围压平）
- [ ] L7.6.4 **E4** Loop 拖入 Arrange（MediaBrowser → Loops → 拖 Kick-Snare-Hat → 自动建 Drums Track + MidiClip → 听到鼓点）
- [ ] L7.6.5 **E5** Mixer 视图三选一（TransportBar → Mixer → 每轨一列 vol/pan/M/S/R/Insert/Send → 切回 Arrange 状态保留）
- [ ] L7.6.6 **E6** Reverb Bus Send（Mixer → Vocal Track Send Rev = 50% → 听到 vocal 有混响空间感；其他轨 Send=0 → Toggle Reverb Bus 整体断开）
- [ ] L7.6.7 **E7** Save + Open → 还原（Save → Close → Open → 音色/EQ/Comp/Loops/Mixer 视图/Reverb 全部还原）
