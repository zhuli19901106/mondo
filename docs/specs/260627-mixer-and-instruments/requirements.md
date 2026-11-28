# L7 — Mixer 调音台 + 配器库 + Loop 库 — Requirements

> 日期：2026-06-25
> 父目录索引：[../../../specs/README.md](../../../specs/README.md)
> 前置：L1~L6 全部完成（基础 DAW + 菜单与轨道头）
> 本文档是 L7 全部阶段的需求，按阶段 1~4 整合到下面。

---

## 阶段 1：SoundFont 加载器 + 音色绑定（MIDI Track）

### 1.1 范围

#### 1.1.1 必须做

| 能力 | 说明 |
|---|---|
| SF2 文件解析 | 解析 SoundFont 2.04 规范的 RIFF + pdta + sdta 段；得到 128 预设 + 样本表 |
| SoundFontPlayer | 用 `AudioBufferSourceNode` 替代 OscillatorNode 触发样本回放（线性插值） |
| MIDI Track 音色绑定 | `AudioTrack.instrument: { source, program, name }` 字段 |
| 内置音色库 | 工程内置 1 个轻量级 GM SoundFont（v1 占位：内置 1 轨 Osc 复用，等真实 SF2 文件就位后无缝切换） |
| 用户加载 SF2 | IPC `instruments:openSf2` 让用户选 `.sf2` 文件，加载后列在 InstrumentPicker 中 |
| InstrumentPicker UI | TrackHeader 上 MIDI Track 显示"音色"按钮，弹出选择面板 |
| AudioEngine 集成 | MIDI 调度时根据 `track.instrument` 选 SynthEngine 或 SoundFontPlayer |
| 持久化 | `instrument` 字段写入 `project.json`（schema v6） |

#### 1.1.2 不做

- 完整 SF2 规范实现（modulators、coefs、articulators）—— v1 只支持基础样本回放
- Wasm 合成器（音色更好但二进制大，本阶段不引入）
- 音色试听 / 搜索 / 收藏
- SF3 / DLS 格式（仅 SF2）

### 1.2 用户故事

#### US-1：MIDI Track 选钢琴音色
> 作为一个编曲者，我希望给 MIDI Track 选择钢琴音色，让它听起来像真钢琴而不是电子方波。

**验收步骤**：
1. Multitrack → Add MIDI Track
2. TrackHeader 上点 "🎹 No Instrument"
3. InstrumentPicker 弹出，列出内置音色
4. 选 "Piano"（或对应中文名）
5. 在 DetailView piano-roll 录入 4 个音符
6. Space 播放 → 听到钢琴音色（不再是方波）

#### US-2：加载用户 SF2 文件
> 作为一个有自己音色库的用户，我希望从本地加载 SF2 文件，作为 MIDI Track 的音色源。

**验收步骤**：
1. InstrumentPicker → "Load .sf2..."
2. 弹出文件选择对话框 → 选 `~/Downloads/UserLib.sf2`
3. 加载完成，新音色出现在面板中
4. 选中应用到 MIDI Track → 播放 → 听到用户音色

#### US-3：保存音色选择
> 作为一个长期项目用户，我希望音色选择被保存，下次打开工程还在。

**验收步骤**：
1. 选好音色（US-1 或 US-2）
2. File → Save Project
3. File → Close Project
4. File → Open Project
5. TrackHeader 上仍显示已选音色 → 播放音色一致

### 1.3 验收标准
> 完整 L7.1 AC 已在 `acceptance-checklist.md` L7.1 段（L7.1.1 ~ L7.1.30）。

### 1.4 风险与降级

| 风险 | 降级策略 |
|---|---|
| SF2 完整规范实现工作量大 | v1 只解析 pdta + 第一个可用 sample + 线性插值回放 |
| 50MB 内置音色体积 | **M7.1 占位**：不内嵌真实 SF2 文件，先用现有 SynthEngine 4 音色当作"内置"；预留接口，等真实 SF2 文件就位后无缝切换 |
| SF2 解析失败 | toast 错误提示，用户可继续用 SynthEngine fallback |
| 用户选 .sf2 但文件损坏 | 解析 try/catch，提示重新选择 |

---

## 阶段 2：4 段 EQ + Compressor 效果器

### 2.1 范围

#### 2.1.1 必须做

| 能力 | 说明 |
|---|---|
| 4 段 EQ 效果器 | Low Shelf + Mid Peaking + High Shelf 三段（BiquadFilter 串接） |
| Compressor 效果器 | Web Audio `DynamicsCompressorNode` 直接用 |
| Effect Rack UI 扩展 | 每种类型显示对应参数旋钮/数值输入 |
| `EffectInstance.type` 扩展 | 已含 `eq` / `compressor`（M7.1 预留） |
| `defaultParams` 默认参数 | 已含（M7.1 预留） |
| 命令注册 | `effects:addEq` / `effects:addCompressor` |
| AudioEngine 串接 | BiquadFilter / DynamicsCompressor 已占位，需把工厂返回真实节点 |

#### 2.1.2 不做

- 图形曲线 EQ（M9+）
- 多频段 EQ（仅 4 段）
- 侧链压缩
- Compressor 的可视化（GR meter）

### 2.2 用户故事

#### US-1：EQ 切频段
> 作为一个混音者，我希望给 Audio Track 加 EQ，把低频切掉或增强，听到频段变化。

**步骤**：
1. 选中 Audio Track
2. Effects → Add EQ（或 TrackHeader 上按钮）
3. Effect Rack 出现 EQ 项，显示 7 个参数（Low Hz/dB、Mid Hz/dB/Q、High Hz/dB）
4. 调 lowGain=+12 dB → 听到低频明显增强
5. 调 highGain=-12 dB → 听到高频明显衰减

#### US-2：Compressor 压动态
> 作为一个混音者，我希望给 vocal 加 compressor，让音量大的部分压下来、整体更平。

**步骤**：
1. 选中 Audio Track
2. Effects → Add Compressor
3. 调 threshold=-20 dB / ratio=4 → 听到动态被压
4. attack=0.01 / release=0.1 → 反应更紧

### 2.3 验收标准
> 完整 L7.2 AC 已在 `acceptance-checklist.md` L7.2 段（L7.2.1 ~ L7.2.22）。

---

## 阶段 3：Loop 库（内置 16 + 外部导入 + 拖入 Arrange）

### 3.1 范围

#### 3.1.1 必须做

| 能力 | 说明 |
|---|---|
| Loop 数据模型 | `id / source / kind / name / category / trackName / bars` |
| 内置 16 个 MIDI Loop | drums / bass / chords / ambient 各 4 个 |
| 外部 Loop 导入 | WAV / MIDI 文件导入到工程目录 `media/loops/` |
| MediaBrowser 加 Loops 标签 | 列出 builtin + user |
| 拖入 Arrange | 自动创建 Track + Clip / 在已有 Track 上创建 Clip |
| 命令注册 | `loops:importAudio` / `loops:importMidi` / `loops:dropToArrange` |

#### 3.1.2 不做

- Splice API / 在线 Loop 平台
- Loop BPM 自动适配（按工程 BPM 用）
- Loop 试听 / 搜索 / 收藏
- 音频 Loop 实时拉伸

### 3.2 用户故事

#### US-1：拖内置鼓 Loop 到 Arrange
> 作为一个编曲者，我希望从 MediaBrowser 拖一个鼓 Loop 到 Arrange，自动创建鼓 Track + 鼓 Clip。

**步骤**：
1. 打开 MediaBrowser（View → Media Browser）
2. 切到 Loops 标签
3. 拖 "kick-snare-hat-90" 到 Arrange
4. 自动新建 "Drums" Track + MidiClip
5. Play 听到鼓点

#### US-2：拖 Loop 到现有 Track
> 作为一个编曲者，我希望把 Loop 拖到已有 Track 上。

**步骤**：
1. 已有 "Bass" Track
2. 拖 bass Loop 到 Bass Track 上
3. 在该位置创建 MidiClip

#### US-3：导入用户 WAV Loop
> 作为一个用户，我希望导入自己的 WAV 文件作为 Loop。

**步骤**：
1. MediaBrowser → Loops → Import Audio
2. 选 `~/Downloads/my-loop.wav`
3. 复制到工程 media/loops/
4. 出现在 user 列表
5. 拖入 Arrange → Audio Clip

### 3.3 验收标准
> 完整 L7.3 AC 已在 `acceptance-checklist.md` L7.3 段（L7.3.1 ~ L7.3.23）。

---

## 阶段 4：Mixer 调音台视图 + Reverb Bus

### 4.1 范围

#### 4.1.1 必须做

| 能力 | 说明 |
|---|---|
| 视图切换 | `Arrange` / `Detail` / `Mixer` 三选一（View 菜单 + 切换器） |
| Mixer 视图（Cubase 风格） | 每轨一列：vol / pan / M / S / R / insert 链 / send |
| Reverb Bus | 1 条公共 ConvolverNode 混响总线，每轨 Send GainNode 控制发送量 |
| 状态保留 | 视图切换不丢任何 store 状态 |
| View Mode 子菜单 | 顶部 View 菜单新增 View Mode（Arrange / Detail / Mixer） |
| 命令注册 | `view:switchArrange` / `view:switchDetail` / `view:switchMixer` / `reverbBus:toggle` |

#### 4.1.2 不做

- 三维控制台 / 节点图（Bitwig 风格）
- 多总线（Reverb + Delay + Chorus）
- Aux Pre-Post 切换（默认 Post-fader）
- Master Bus 处理器链

### 4.2 用户故事

#### US-1：切到 Mixer 视图
> 作为一个混音者，我希望切到 Mixer 视图看到所有轨道并排。

**步骤**：
1. View → View Mode → Mixer
2. 看到所有 Track 横向排开
3. Master 在最左
4. 切回 Arrange → TrackHeader 不变

#### US-2：调 Reverb Send
> 作为一个混音者，我希望给 vocal 加 reverb。

**步骤**：
1. 切到 Mixer 视图
2. Vocal Track Send Rev 旋钮调到 0.5
3. Play 听到 vocal 有混响空间感
4. 其他轨 Send=0 → 不受影响

#### US-3：Reverb Bus 总开关
> 作为一个混音者，我希望快速开关 Reverb Bus 做 A/B 对比。

**步骤**：
1. View → Reverb Bus Toggle（或 Mixer 视图 Master 列按钮）
2. Reverb Bus enabled → disabled → 所有 Reverb Send 失效（音频静音混响部分）
3. 再 toggle → 恢复

### 4.3 验收标准
> 完整 L7.4 AC 已在 `acceptance-checklist.md` L7.4 段（L7.4.1 ~ L7.4.30）。

### 4.4 端到端流（7 条）
> 详细 E1~E7 已在 `acceptance-checklist.md` L7.6 段（L7.6.1 ~ L7.6.7）。
