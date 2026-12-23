# specs — 需求 / 设计 / 验收

本目录按 `YYMMDD-主题` 划分子目录，每个子目录包含三件套：

- `requirements.md` — 需求清单 + 用户故事 + 验收标准
- `design.md` — 架构 / API / 扩展点 / 交叉引用
- `tasks.md` — 实施计划（勾选状态）

## 索引

| 主题 | 目录 | 状态 |
|---|---|---|
| 基础架子（FastAPI + Vite） | [260621-project-bootstrap](260621-project-bootstrap/) | 历史（已被 L2 重构） |
| Electron 主体 + Arrange / Detail 双视图 | [260622-electron-arrange-detail](260622-electron-arrange-detail/) | 已完成 |
| 工程持久化 + Undo + 媒体浏览器 | [260623-persistence-undo-media](260623-persistence-undo-media/) | 已完成 |
| 单文件波形编辑器 | [260624-single-file-editor](260624-single-file-editor/) | 已完成 |
| MIDI + MusicXML + 录音 + 导出 | [260625-midi-mxml-record-export](260625-midi-mxml-record-export/) | 已完成 |
| PianoRoll + 拍号 / 调号 / 节拍器 | [260625-pianoroll-and-tempo](260625-pianoroll-and-tempo/) | 已完成 |
| Mixer + 乐器 | [260627-mixer-and-instruments](260627-mixer-and-instruments/) | 已完成 |
| 乐谱桥（Score / MusicXML / 抓谱草稿） | [261219-score-bridge](261219-score-bridge/) | A0/A1/A2/A3 完成；A4 收口（A4-2 已完成，A4-1/A4-3 评估暂缓默认接入）；A5-2 与 A5-1 首切片完成（见 score-coach）；真实样本待补测 |
| 乐谱桥 A4：音频智能分析 | [261220-score-analysis](261220-score-analysis/) | A4 收口：A4-2a/A4-2b 完成；A4-1/A4-3 评估完成暂缓默认接入 |
| 乐谱桥 A5：读谱/练习建议与谱面跟随 | [261220-score-coach](261220-score-coach/) | A5-2 读谱/练习建议提案完成；A5-1 音频跟随对齐首切片完成并自动验收收口（真实样本/长曲/跳段后补） |
| 演奏台与 MIDI 输入（Performance Deck） | [261219-performance-deck](261219-performance-deck/) | B0/B1/B2/B3 完成；B4-1 全部首切片（循环叠录/Punch/Step 输入/多 Take 保留）、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-2b 曲线编辑/平滑/量化首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 自动化草稿撤销/重做与清除轨自动化首切片、B4-3 Clock/基础 MPE/控制器映射首切片与 B4-4 音源评估调研完成（B4 详见下方子 spec；真实硬件人工验收后补） |
| 演奏台 B4 进阶能力 | [261220-performance-deck-b4](261220-performance-deck-b4/) | B4-1 全部首切片、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-2b 曲线编辑首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 草稿撤销重做与清除轨自动化首切片、B4-3 首切片与 B4-4 调研均完成；真实硬件人工验收与 B4-2/3/4 后续增强待后补 |
| 演奏台 B4-2b 自动化曲线编辑 | [261220-automation-curve](261220-automation-curve/) | B4-2b 曲线编辑/平滑/量化首切片完成（仅内存草稿，不改 schema v9/调度/依赖） |
| 演奏台 B4-2c 音频轨自动化编辑器 | [261220-track-automation](261220-track-automation/) | B4-2c 音频轨自动化手动编辑器首切片完成（轨道头 AUTO/任意轨道曲线编辑/音频轨接受，沿用 schema v9/调度/依赖） |
| 演奏台 B4-2d 自动化撤销重做与清除 | [261220-automation-history](261220-automation-history/) | B4-2d 自动化草稿撤销/重做与清除轨自动化首切片完成（草稿 30 步历史/拖动合并、clearTrackAutomation 单次提交清除、轨道模式清除按钮，沿用 schema v9/调度/依赖） |
| 系统内录（Stereo Mix / Windows 回环） | [261220-system-audio-loopback](261220-system-audio-loopback/) | 首切片完成（Recorder source:'system'、Windows loopback/Stereo Mix 回退、TransportBar 输入源、“内录”clip、AudioWorklet Blob 修复）；**已被音频轨输入设备取代全局伪下拉** |
| 音频轨输入设备（每轨 deviceId） | [261220-track-input-devices](261220-track-input-devices/) | 每轨独立输入设备下拉：真实 audioinput 设备（Realtek/USB/Stereo Mix，真实 deviceId）+ Windows WASAPI 回环虚拟输入；移除全局“麦克风/系统内录”伪模式；schema v10；实测真实回环录音非静音 |
| **R2 第 1 大块：传统视频剪辑底座（R2-0 + R2-A）** | [261223-r2-block1-video-foundation](261223-r2-block1-video-foundation/) | **自动验收通过，待人工验收**：R2-0/B1-0、schema v12、媒体服务/协议/代理手动与自动策略/按 mtime LRU 上限/缓存与过期 staging 清理/工具链状态、独立视觉时间线纯函数/Store、预览求值/Canvas2D+WebGL2+PreviewRuntime+PreviewAudio、视频工作区 UI（媒体库/导入命令/拖拽文件导入/代理/移除媒体/预览/检查器/时间线缩放吸附多选右键菜单/滚轮平移/分割删除撤销）、视频→音频提取桥（检查器目标音频轨/右键入口/共享进度与取消）与统一离线音频、MP4 导出（frame-pipe/对话框/取消/校验）、保存/另存/重开/缺失视觉媒体重链/崩溃恢复、媒体缓存清理与视频首选项（含新工程默认画布宽高/帧率）、更多 `video:*` 命令与菜单/帮助锚点、FFmpeg/ffprobe 与 GPLv3 全文打包、安装版 smoke 均已完成；**134 文件/614 单测 + 43/43 E2E 通过**；剩余：人工布局走查与真实手机/相机素材矩阵验收 |
| **R2 第 2 大块：传统剪辑工具箱 + 视频→音频桥（R2-B / schema v13）** | [261223-r2-block2-editing-toolkit](261223-r2-block2-editing-toolkit/) | **自动验收通过，待人工体验统一验收**：schema v13（视觉扩展/曲线变速 + 可选 AudioClip playbackRate/reverse + beatMarkers；v12→v13 与 v1–v12 链式兼容）、editingModel/animation/keyframeEditor/speedCurve 纯函数、滤镜/调色/混合模式/非等比缩放/变速/曲线变速/倒放/定格/转场/蒙版/色度键/关键帧模型与 timelineOps、基础调色 WebGL2 片元 shader + 高级效果 Canvas2D 离屏像素自动回退、Inspector 高级面板（滤镜预设/滑杆、转场、蒙版、色度键、SVG 关键帧曲线拖动编辑器、提取三模式、ducking、响度/近似 LUFS、手动节拍点+本地节拍检测、速度曲线）、提取音频 speed/reverse/freeze/曲线平均映射与 linked trim/split 同事务同步、ducking 包络/自动化可撤销并接入 Bounce/PreviewAudio/导出、PreviewAudio 调度提取/项目音频片段、导出预设与批量计划接口、`video:addKeyframe/removeKeyframe/toggleDucking/applyDucking/addBeatMarker` 新命令、真实 Electron E2E 视觉高级效果/MP4 像素与音频桥增强；后续增强保持音调（WSOLA）/速度曲线 SVG 拖拽/关键帧复制粘贴与多选拖拽已并入 R2-C 最终回归（137 文件/634 项时为中间基线）；剩余：人工体验走查、真实素材/安装版手动闭环 |
| **R2 第 3 大块：文本/字幕 + 专用 ASR/TTS 服务（R2-C / schema v14）** | [261223-r2-block3-subtitles-speech](261223-r2-block3-subtitles-speech/) | **自动验收通过，人工/真实云验收待补**：schema v14（subtitle 轨/text 片段/文本样式/可选 transcripts；v1–v13 链式兼容）；R2-C1 文本/字幕轨、完整样式/预设/批量应用/合并/查找替换/按帧微调、SRT/VTT 导入导出与错误处理、Canvas2D 预览/导出同源文本渲染、文本动画预设/字体缺失提示/烧录·sidecar 开关；R2-C2 独立语音服务配置页（离线 mock / OpenAI 兼容 / 腾讯云 TC3 / 阿里云百炼，safeStorage 优先+明确降级、掩码、默认 ASR/TTS、测试连接、IPC/preload、腾讯异步任务轮询/取消/重试、动态音色列表）；R2-C3 ASR 从视频内嵌音频/音频片段准备 WAV、范围/费用提示、预览校对、接受写入字幕轨+转写文档（单事务撤销）、失败/取消可读；R2-C4 TTS 试听不写工程、接受生成音频轨片段与 `origin=generated`、导出 MP4 非静音验证；R2-C5 `TranscriptWorkspace` 字幕校对与本地规则 CutPlan 预览/波纹单事务联动、手动双语字幕、关键词高亮与样式模板包；自动验收 **143 文件/659 单测 + 50/50 真实 Electron E2E + coverage 49.14/75.24/69.61/49.14 + audit 198 命令/15 分类/227 运行期能力/0 未注册 + 安装包 118.1 MB 与安装版 smoke**；未完成：自动翻译 provider/多语言 TTS、阿里异步文件转写、真实云人工 opt-in、R2-A/R2-B/R2-C 人工验收保持 pending |
| **R2 第 4 大块：专业传统画面/调色/高级剪辑（R2-D / schema v14）** | [261223-r2-block4-pro-color-editing](261223-r2-block4-pro-color-editing/) | **自动验收通过，重评估项/人工验收开放**：完整调色（HSL/亮度/RGB 曲线/三向色轮/HSL/3D LUT `.cube` 导入/强度/重置）、工程级 colorLuts 持久化、调整层（Canvas2D 像素调色、WebGL 自动回退）、蒙版几何/羽化关键帧、多蒙版组合、钢笔路径关键帧、转场预设、源入点滑移、调色工作区/示波器、视频效果预设包导入导出、多机位基础手动切换、复合片段/预合成（内部编辑/嵌套持久化/缺失与循环安全）、字幕包装与本地 CutPlan；运动跟踪/平面跟踪/画面稳定评估暂缓且无假入口；自动基线见执行记录 §9 |
| **M1 手工可用（当前）** | [../discuss/20261128-AI原生重构规划.md](../discuss/20261128-AI原生重构规划.md) | **进行中** |
| **R2 第 5 大块：传统补全 + 多序列/批量/模板/搜索 + R2-G 首切片** | [261223-r2-block5-traditional-advanced-r2g](261223-r2-block5-traditional-advanced-r2g/) | **自动验收通过，人工/云/后续开放**：复合片段/预合成、多蒙版+钢笔路径关键帧、效果预置包、调色工作区/示波器、多机位基础手动、多视觉序列、批量导出、本地模板包、本地字幕/转写搜索、长素材代理策略/工程诊断/verify:release；单测 + 真实 Electron E2E + 安装版 smoke；R2-E +AI 助手与媒体生成未开工、真实云 opt-in 与人工体验 pending |
| **R2 传统音视频剪辑核心 + 专用媒体服务 +（+AI）助手（规划）** | [261222-r2-ai-video-studio-master-plan](261222-r2-ai-video-studio-master-plan/) | 总体规划与自动验收基线同步：R2-A/B/C/D 核心与传统补全已完成自动验收；R2-E +AI 助手、R2-F 媒体生成/分镜/Auto Reframe、R2-G 后续压力与真实云 opt-in、R2-A–D 人工验收保持开放 |

> L1~L8 是 2026-06 期间的功能堆叠；2026-11 起转为 **M1 手工可用** 的收口阶段。
> 验收清单只记录「人工走过」的项，未勾选不代表功能不存在。

## 全局验收

跨 milestone 的功能点验收清单见 [acceptance-checklist.md](acceptance-checklist.md)。

## 命名约定

- 日期目录：`YYMMDD-<kebab-case-主题>`
- 主题命名用英文短语（如 `electron-arrange-detail`），文件内容用中文
- 单个目录里 3 个固定文件：requirements / design / tasks
