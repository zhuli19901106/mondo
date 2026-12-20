# 首次全流程 AI 作曲实操：Funk-Jazz 练习曲

> 日期：2026-12-19
> 性质：实操验证 / 工具缺口修补 / 作品记录
> 执行方式：由 coding agent 清场并驱动 **Mondo 内置 AI 助手**（界面聊天 + 真实工具调用）完成从 4–5 音动机到 48 小节整曲、配器、混音与试听的完整流程；过程中发现并修补助手工具链与渲染缺口。

---

## 1. 任务与结果概览

- 初始动作：通过界面删除 `tmp/test-proj` 工程里原有的 **19 条杂乱轨道**（删除可撤销、不动磁盘媒体），保留空工程。
- 最终作品：**「Mondo Funk-Jazz 练习曲」**
  - 104 BPM，4/4，48 小节，约 **110.77s（1:51）**；调号标注 C 大调，旋律实际围绕 **D 多利亚**（D–E–F–G–B 核心五音动机）。
  - 4 条 MIDI 轨：
    1. `主旋律 Lead`：6 个片段、共 129 个音符，锯齿主音 sawtooth，gain 0.85、pan 0、reverbSend 0.22。
    2. `风格Funk（全曲） · 和弦伴奏`：432 音，三角主音 triangle，gain 0.45、pan -0.3、reverbSend 0.15。
    3. `风格Funk（全曲） · 贝斯`：288 音，正弦主音 sine，gain 0.7、pan 0、reverbSend 0。
    4. `风格Funk（全曲） · 鼓 / 打击乐`：960 音，GM 鼓组 `drumKit: true`，gain 0.55、pan +0.15、reverbSend 0.05。
  - 和弦轨：48 个七和弦事件（`harmony: sevenths`，自动按主旋律逐小节推导）。
  - 节拍器：已关闭并静音。
- 保存位置：`D:\code\mondo\tmp\test-proj`（助手 `project_save` 调用结果；`project.json` + `media/` + `renders/`）。
- 整曲试听：
  - 助手 `render_audio_preview` 生成：`tmp/test-proj/renders/preview-mxu4cfb7.mp3`（0–112s，约 1:52）。
  - 另复制一份易读文件名：`tmp/test-proj/renders/mondo-funk-jazz-practice.mp3`。
  - 也可在 Mondo 编排视图直接播放整曲。

---

## 2. 曲式与助手创作过程

### 2.1 阶段步骤

| 步骤 | 助手实际动作 | 结果 |
|---|---|---|
| 1. 工程与动机 | `project_update`、`track_add`、`midi_create_clip`、`project_get_snapshot` | 工程更名、104 BPM、4/4；新建 `主旋律 Lead`，第 1 小节写 8 小节动机 A（30 音，五音 D–E–F–G–B 核心） |
| 2. A 段编配初试 | 先 `project_get_snapshot`，再 `style_adapt`（funk，auto，A段），`track_update` 配器 | 第一次完成 8 小节 A 段和弦伴奏/贝斯/鼓与 8 个和弦；验证了新增 `style_adapt` 工具与音色/鼓组设置链路（后续整曲编配前删除这组临时轨） |
| 3. A2 变奏 | `midi_create_clip`（startBar 9, bars 8）、`metronome_update`、`project_update` | 第 9–16 小节 21 音变奏，含上行模进与切分回答；关闭节拍器并设 C 大调标注 |
| 4. B 间奏 | `midi_create_clip`（startBar 17, bars 8） | 第 17–24 小节 16 音，留白问答式间奏，加入 D5/A4 色彩 |
| 5. A' 主题回归 | `clip_duplicate` + `project_get_snapshot` | 把 A 段片段复制到第 25 小节，30 音原样回归 |
| 6. C 桥段 | `midi_create_clip`（startBar 33, bars 8） | 第 33–40 小节 20 音，更碎的 16 分 Funk 呼应句，结尾悬在 A4 |
| 7. Coda 尾声 | `midi_create_clip`（startBar 41, bars 8） | 第 41–48 小节 12 音，下行回归并停在 D4 长音，末尾留白 |
| 8A. 清理临时轨 | `track_delete` ×3 | 删除早期 8 小节 A 段伴奏轨，只留主旋律 Lead |
| 8B. 整曲编配 | `style_adapt`（sourceTrackId=Lead，funk，sevenths，auto，全曲），`track_update` ×3，`project_get_snapshot` | 生成覆盖 1–48 小节的 3 条伴奏轨（432/288/960 音）与 48 个七和弦；配器 triangle/sine/GM 鼓组 |
| 9. 混音与试听 | `analyze_mix`、`analyze_track` ×4、`track_update` 调 gain/pan/reverbSend、复核 `analyze_mix`、`render_audio_preview` | 从削波 +2.79 dB 调到 -0.98 dB、0 削波；生成整曲 MP3 |
| 10. 收尾 | `project_save`、`project_get_snapshot` | 保存到 `tmp/test-proj` 并确认最终 4 轨/9 片段/48 和弦 |

### 2.2 和弦进行（自动推导，七和弦）

- A 段：`Em7 – Bm7b5 – Em7 – Am7 – Dm7 – G7 – Cmaj7 – Bm7b5`
- A2 段：`Em7 – Am7 – G7 – Cmaj7 – Em7 – Am7 – Dm7 – G7`
- B 间奏：`Cmaj7 – Fmaj7 – Dm7 – Bm7b5 – Em7 – Am7 – Dm7 – G7`（以工具返回 48 项为准）
- A' 回归：`Cmaj7 – Bm7b5 – Em7 – Am7 – Dm7 – G7 – Bm7b5 – Em7`
- C 桥段：`Dm7 – G7 – Cmaj7 – Fmaj7 – Am7 – Dm7 – G7 – Cmaj7`
- Coda：`Fmaj7 – Bm7b5 – Em7 – Am7 – Dm7 – Em7 – Am7 – Dm7`

### 2.3 混音实测（助手工具结果）

调整前：

- 整曲 peak +2.79 dB（0.1.3785）、RMS -13.61 dB、Crest 16.4 dB、立体声相关 1.0、**削波样本 866**。
- 单轨 RMS：主旋律 -21.99 dB、和弦伴奏 -19.23 dB、贝斯 -17.54 dB、鼓组 -24.05 dB；四轨全部居中。

调整后：

- 整曲 peak **-0.98 dB**（0.8928）、RMS **-17.47 dB**、Crest 16.49 dB、立体声相关 **0.985**、**削波样本 0**。
- 分轨设置见第 1 节；和弦伴奏降增益并偏左，主旋律居中带少量混响，贝斯居中，鼓略偏右并保留 headroom。

---

## 3. 实操中发现的缺口与修补

> 原则不变：助手所有工程修改走可撤销的 store action / 单次提交；不删除磁盘媒体；不新增风格引擎功能（风格改编 MVP 仍冻结）。

### 3.1 助手工具链缺口

| 发现的问题 | 修补 |
|---|---|
| 助手无法给轨道设置音色或开启 GM 鼓组；`track_update` 只有名称/增益/声像/静音/独奏，鼓轨和旋律轨只能全用默认三角波 | 扩展 `track_update`：增加 `instrument`（sine/square/sawtooth/triangle/none）与 `drumKit`；新增 store `setDrumKit`；修复 `setInstrument` 原先不进入撤销历史的问题（改为 `updateProject` 提交） |
| 助手看不到轨道音色/鼓组/发送与工程和弦轨，`project_get_snapshot` 无法自检配器 | 快照补充 `project.key`、轨道 `instrument` / `drumKit` / `sends` / `sampler`、`chords` 列表 |
| 助手不能修改已有 MIDI 片段音符，只能不断新建片段；重复段落也只能重新生成音符 | 新增 `midi_set_notes`（整片段替换音符，支持 bars 设定时长）与 store `replaceMidiClipNotes`（单次提交 + 引擎更新）；新增 `clip_duplicate` 与 store `duplicateClipAt` |
| 助手不能删除轨道/片段，早期 8 小节伴奏清理只能靠用户手动 | 新增 `track_delete` / `clip_delete` 与 store `removeClip`（可撤销，不删除磁盘媒体）；同步更新助手系统提示 |
| 助手不能设置混响发送，且 `setTrackSend` 原先不进入撤销历史 | `track_update` 增加 `reverbSend`（0~1）；`setTrackSend` 改为 `updateProject('setTrackSend')` 并保留引擎同步 |
| 助手看不到/用不了已有的风格改编引擎（StyleDrawer 只能手动点） | 新增 `style_adapt` 工具，直接调用现有冻结的 `buildStyleAdaptation` + `acceptStyleAdaptation`：支持 `sourceClipId` 或 `sourceTrackId`、风格/和弦来源/密度/mute/段落名；保留源旋律并生成和弦轨 + 伴奏轨 + 贝斯 + GM 鼓组，单次可撤销；未新增任何风格或编曲参数 |
| 助手不能修改工程调号，也不能保存工程 | `project_update` 增加 `keyRoot` / `keyMode`；新增 `project_save` 工具 |
| 复杂提示下模型曾返回空响应，界面只显示一个空白助手气泡（无错误说明） | `assistantStore` 在 `done` 时检测空响应（无 content 且无 toolCalls），显示 `finish_reason` 与“调高最大输出 / 拆小任务”提示；工具循环上限 8→12；实操中改用分步提示后全部成功 |

### 3.2 界面 / 渲染缺口

- 助手在回答里用 Markdown 音频链接时，`AudioCard` / `MediaShell` 使用了 `<div>`，被包在 Markdown 的 `<p>` 内触发 React `validateDOMNesting` 警告（`<div> cannot appear as descendant of <p>`）。已把媒体卡、图片卡、文件卡改为 `span` 结构并用 CSS `display:block` 保持布局；补充组件测试确保段落内不再出现 block 元素。

---

## 4. 验证

- 自动测试：`pnpm test` 18 个测试文件、**84 项通过**（新增/更新：撤销历史覆盖音色/鼓组/混响发送/片段替换复制删除、Markdown 内联媒体卡 DOM 嵌套）。
- `pnpm typecheck` 通过；`pnpm build` 通过。
- 实测：Electron/CDP 驱动助手界面完成 10 个阶段，全部工具调用成功；工程保存后最终 4 轨、9 个片段、48 个和弦、节拍器关闭、混音参数与预览文件落盘。
- 试听文件：`tmp/test-proj/renders/preview-mxu4cfb7.mp3`（以及易读副本 `mondo-funk-jazz-practice.mp3`）。

---

## 5. 仍未补齐 / 后续建议

- `style_adapt` 目前直接落入工程（单次可撤销），还没有“先生成预览方案，再由用户接受/拒绝”的提案式交互；未来可加 `apply=false` 的预览返回。
- 整曲 48 小节的伴奏由风格引擎统一铺满：鼓/贝斯/comping 的逐小节变化只有基准 pattern，没有自动加花或段落强弱自动化；若要做更细的“风格打磨”，需要给伴奏层增加段落变化/自动静音或进一步手工改写片段。
- 助手工具仍不包含：加载 SF2、轨道效果器/EQ/压缩参数、公式化母带、导出 WAV/MIDI/MusicXML（目前仅 `render_audio_preview` MP3 与 `project_save`；导出仍走界面/菜单）。
- 没有 tempo map / 拍号变化 / 速度渐变工具。
- 助手复杂长任务的输出 token 上限仍受模型配置影响；实操建议分步提交（本次每段 8 小节一次生成稳定）。
