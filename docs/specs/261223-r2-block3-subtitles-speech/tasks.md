# R2-C 任务清单（文本/字幕与语音服务）

> 图例：`[x]` 已实现并通过自动验证；`[ ]` 未完成/后续/人工项。人工验收不因自动通过而勾选。

## R2-C1 文本/字幕传统核心
- [x] schema v14：subtitle 轨 / text 片段 / 样式 / 转写文档字段；v1–v13 链式迁移兼容
- [x] `textModel`：完整样式、默认值/规范化、5 个预设、批量应用
- [x] `timelineOps`：文本轨/字幕轨创建、SRT/VTT 导入（自动建轨）、文本内容/样式编辑、移动/裁剪/分割、合并同轨字幕、查找替换全部字幕、按帧微调
- [x] 同源渲染：Canvas2D 文本排版（换行/背景/描边/阴影/对齐/安全区/转场裁剪）复用预览与导出；文本层强制 Canvas2D、跳过媒体源
- [x] 文本检查器：内容/预设/字体/字号/字重/斜体/颜色/背景/描边/阴影/对齐/行距/字距/内边距/框宽/安全区/批量应用/查找替换/导出 SRT·VTT/生成配音入口
- [x] 字幕文件 IPC `dialog:openSubtitle`/`dialog:saveSubtitle` + `subtitleActions`
- [x] 单测 `r2cSubtitles.test.ts` + 真实 Electron E2E（红底图片+SRT 导入→文本片段→样式/批量应用→预览像素→导出 SRT/VTT→导出 MP4 文字像素→保存 v14）
- [x] 文本动画/关键帧专用预设（无/淡入/上滑淡入/弹性放大/打字机，预览/导出同源、可撤销、模板可导出）
- [x] 烧录 vs sidecar 导出开关（导出对话框可取消烧录并写 SRT/VTT sidecar；默认烧录）
- [x] 字体缺失提示（`fontAvailability.ts` 启发式检测 + 文本检查器回退警告；渲染仍按系统回退）

## R2-C2 语音服务框架与配置
- [x] `speechApi` 共享类型 + preload/API + IPC `speech:*`
- [x] `speechStore`：独立 `~/.mondo/speech.json`；safeStorage 优先/明确降级；密钥掩码不回传；默认 ASR/TTS；能力元数据；测试
- [x] `speechService`：mock 离线 + OpenAI 兼容 + 腾讯云 TC3-HMAC-SHA256（SentenceRecognition/TextToVoice）+ 阿里云 DashScope（Bearer/WorkspaceId）；超时/取消/错误映射/上限校验/脱敏
- [x] 首选项独立「语音服务」页：卡片/新增/编辑/删除/启用/默认/掩码/降级说明/测试连接/刷新
- [x] 本地 HTTP 合同测试：OpenAI 成功/401；腾讯签名校验/识别/TTS；阿里 Workspace 头/识别/TTS；密钥不落明文/不泄漏；mock 离线端到端
- [x] 异步任务轮询/取消/重试与 mock 合同（腾讯云 `CreateRecTask`/`DescribeTaskStatus` 轮询、AbortSignal 取消、瞬态 500 重试、本地 HTTP 合同测试；同步长音频分块与长文本 TTS 分段拼接 WAV 仍保留；阿里云异步文件转写未纳入当前 adapter）
- [x] 动态音色列表（OpenAI 兼容 `GET /audio/voices` 动态解析 + 未实现时内置常用音色回退；mock/腾讯/阿里静态常用列表；TTS 工作台 datalist 刷新与提示）
- [ ] 腾讯/阿里长文本异步 TTS（当前同步长文本分块已实现；异步任务/动态模型能力待后续）
- [ ] 真实腾讯云/阿里云账号人工 opt-in 验收（需要账号/网络；不伪造结果）

## R2-C3 ASR 字幕识别
- [x] `speechAudio`：PCM WAV 裁剪、视频内嵌音频（extractEmbeddedAudio 缓存）与音频片段（AudioBuffer）来源准备
- [x] 工作台 ASR：来源/服务/语言选择、发送范围/费用提示、开始/取消/失败可读
- [x] 结果预览校对：文本/起止时间/置信度或段级说明/删除行/重新识别/放弃不写工程
- [x] 接受：单事务写字幕轨 + `TranscriptDocument`（按来源起点偏移）；undo/redo 验证
- [x] 真实 Electron E2E：导入含音频视频→识别→校对→接受→保存转写文档→undo/redo
- [ ] 识别结果缓存/命中复用与音源变化失效（当前重新识别显式触发）
- [ ] 长音频异步文件转写/重试与低置信度批量筛选（同步长音频自动分块与偏移合并已实现并由腾讯合同单测覆盖）

## R2-C4 TTS 配音
- [x] 工作台 TTS：片段/自由文本、provider/音色/语言、发送范围/费用提示
- [x] 试听合成不写工程、再次播放、取消；无服务提示
- [x] 接受入轨：解码 WAV、受管音频媒体、生成来源 `origin.kind='generated'`、新建音频轨/片段、单事务撤销
- [x] 真实 Electron E2E：文本片段预选→试听→接受→保存 origin→导出 MP4 音频流非静音
- [ ] 逐句/批量合成队列与失败重试（长文本按上限分句/分段合成与 WAV 拼接已实现并由腾讯合同单测覆盖）
- [ ] 动态音色列表、克隆音色授权确认与费用条款（未提供克隆入口）
- [ ] 生成音频与字幕的显式链接字段（当前按起点/名称关联，来源记录在媒体 origin）

## R2-C5 转写编辑/翻译（可选后续）
- [x] 长停顿/重复/填充词本地规则候选检测 + CutPlan 预览 + 单事务波纹删减联动视觉/音频/字幕（`transcriptEdit.ts` + `acceptCutPlan` + `TranscriptWorkspace` 校对工作区；可撤销）
- [x] 手动双语字幕：`TextClipData.translation/showTranslation` 持久化、Canvas2D 双语副行渲染、SRT/VTT 导出与文本检查器编辑（不依赖翻译服务）
- [ ] 可选翻译 provider/自动双语（当前仅手动双语；翻译服务后续）
- [ ] 低置信度批量筛选/真实转写文档逐词编辑（当前字幕片段校对 + 本地规则）

## R2-C6 文档/验证/发布
- [x] 单测/类型检查/真实 Electron E2E 覆盖；`qualityContract`/`modalEscapeContract` 通过
- [x] 文档：本块 requirements/design/tasks、执行记录 §7、总账/Epic/验收清单/E2E README/README/specs 索引同步
- [x] `pnpm audit:capabilities` 重新生成能力清单（198 命令/15 分类/29 AI 工具/227 运行期能力/0 未注册）
- [x] 全量 `pnpm test`、`pnpm test:coverage`、全量真实 Electron E2E、`pnpm build:installer` + `node scripts/smoke-installed.mjs <安装目录/Mondo.exe>` 复跑并记录真实数字（最终 143 文件/659 单测、50/50 E2E、安装包 118.1 MB/123,831,097 bytes 与安装版 smoke 通过）
- [ ] 真实云人工验收模板落盘与一次 opt-in 记录（需用户提供账号后执行）
- [ ] R2-A/R2-B 人工验收统一关闭（仍开放）
