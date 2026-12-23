# R2 第 2 大块：R2-B 传统剪辑工具箱 + 视频→音频桥（schema v13）任务拆解

> 日期：2026-12-23。状态：**自动验收通过（待人工体验统一验收）**。需求/设计见 [requirements.md](requirements.md) / [design.md](design.md)。
> 纪律：每切片实现 + 单测 + 真实 Electron E2E + 文档同步；R2-A 人工验收保留，不阻塞本块，但 R2-A 仍未关闭。

## 0. 工作包依赖
```text
B2-0 文档/模型冻结 → B2-1 schema v13 与纯函数模型（editingModel/animation/timelineOps）
   ├─ B2-2 渲染管线（evaluate/Canvas2D/WebGL2/Preview/frameExport）
   ├─ B2-3 R2-B3 音频桥增强（三模式/映射/ducking/loudness/beat）
   ├─ B2-4 Inspector/时间线 UI 与命令
   └─ B2-5 导出/验证/回归/文档/打包
```

## 1. 切片任务

- [x] **B2-0 需求/设计/任务文档冻结**：独立成块文档（本目录）。
- [x] **B2-1 schema v13 与模型纯函数**
  - [x] `editingModel.ts`：BlendMode/Filters/Transition/Mask/ChromaKey/Ducking 归一化/默认值/预设（7 个滤镜预设）
  - [x] `animation.ts`：Keyframe/AnimationTrack、linear/hold/easeIn/easeOut/easeInOut/bezier、属性解析 `resolveVisualClipAtTime`
  - [x] `VisualClip` 扩展（可选字段）+ `PROJECT_SCHEMA_VERSION=13` + `migrateV12ToV13` + 旧 v1–v12 迁移/往返（新增 `r2bEditing.test.ts`）；schema v13 另持久化可选 `AudioClip.playbackRate/reverse` 与 `Project.beatMarkers`
  - [x] `timelineOps` 新增操作（filters/preset/blend/speed+reverse+freeze/transition/mask/chroma/audioDucking/keyframes upsert/remove/clear）与单测；`split/trim` 修正 reverse 源入点映射
  - [x] 提取音频模式/速度映射/链接组扩展与单测：`split-independent`/`linked-copy`/`audio-only`、`linkedAudioGroupId`；提取按视频 speed/reverse 写入 `AudioClip.playbackRate/reverse`，定格片段静音基础并返回 warning；`linkedAudio.ts` 提供提取映射、trim/变速同步与 split 拆分纯函数
- [x] **B2-2 统一求值/预览/导出渲染**
  - [x] `evaluate.ts` 接入关键帧/速度/定格/倒放/转场（dissolve/wipe/zoom/slide/rotate）/滤镜/蒙版/色度键/混合模式/scaleX·scaleY
  - [x] `canvasCompositor.ts` 滤镜/蒙版/色度键/擦除转场/混合模式（CPU 像素处理；离屏临时画布；预览/导出同源）
  - [x] WebGL2 接入基础调色片元着色器（brightness/contrast/saturation/temperature/tint；`u_filter`/`u_filter2` 每层设置与重置）；`compositingPolicy.ts` 在存在 blur/vignette/grain、蒙版、色度键、擦除转场/非普通混合模式或这些滤镜关键帧时自动切换 Canvas2D（预览/导出同源），WebGL2 继续承担基础变换/透明度/基础调色/关键帧/变速/非擦除转场；更高级 GPU 效果留后续（设计已同步）
  - [x] `previewRuntime`/`PreviewCanvas`/`frameExport` 兼容；高级特性切换 Canvas2D 时重建画布保持同源
  - [x] 单测：`r2bEditing.test.ts` 5 项（模型/动画/转场/蒙版/色度键/schema v13/Canvas2D 策略）
- [x] **B2-3 R2-B3 音频桥与 R2-B4 音频增强**
  - [x] 提取三模式：Store/UI 已接入 split-independent/linked-copy/audio-only 与目标轨；速度/定格/倒放映射
  - [x] 视频源 trim/split/变速时联动提取音频基础（Store 同事务/可撤销；split 自动拆分 AudioClip 并回填右片段链接，trim/变速/倒放同步窗口/offset/playbackRate）
  - [x] 响度分析（`analysis.ts` `analyzeAudioLoudness`/`summarizeProjectLoudness`：RMS/峰值/近似 LUFS，明确非认证）+ 检查器提取音频后展示与导出对话框提示
  - [x] 手动/基础节拍点模型/Store/UI/吸附/保存与导出预设基础（`beatMarkers.ts`、检查器添加/删除/清空、时间线标线、吸附候选、工程 JSON `beatMarkers` 持久化）
  - [x] ducking：`ducking.ts` 纯函数包络合并/自动化合并/调度；提取自动应用与检查器「应用闪避到提取音频」单事务可撤销；Bounce/PreviewAudio 内嵌音频与导出同源；命令 `video:toggleDucking`/`video:applyDucking`
- [x] **B2-4 UI/命令/帮助/审计**
  - [x] `VisualInspector` + `VisualAdvancedInspector`：非等比缩放/混合模式/变速/倒放/定格、滤镜滑杆+预设、转场、蒙版、色度键、关键帧列表/添加/删除/插值、提取模式、响度、ducking 参数与应用、节拍点
  - [x] 新命令注册（`video:addKeyframe/removeKeyframe/toggleDucking/applyDucking/addBeatMarker`）+ 帮助指南/能力目录/审计更新（193 命令 / 15 分类 / 29 AI 工具 / 222 运行期能力 / 0 未注册）
- [x] **B2-5 导出/验证/发布**
  - [x] 导出预设（对话框选择并写回 `videoExportHeight/Fps/Crf` 偏好）与基础批量接口（`exportBatch.ts` `buildBatchExportPlans/batchPlanFileNameHints` + 单测）
  - [x] 真实 Electron E2E：R2-B 视觉编辑（滤镜/色度键/蒙版/混合模式/关键帧 + MP4 导出 ffprobe/抽帧像素）与 R2-B3/B4 音频桥增强（变速倒放映射/响度/ducking 自动化/节拍点/保存 v13/导出预设）；schema v13 版本断言更新
  - [x] schema v1–v13 fixture/往返（v1–v11 迁移矩阵 + v12→v13 + v13 音频扩展/beatMarkers 往返）、全量旧回归、coverage/audit/安装包完整 smoke（137 文件/634 单测；45/45 E2E；audit 193 命令/15 分类/29 AI 工具/222 运行期能力/0 未注册；安装包 118.0 MB，安装版 smoke 通过）
  - [x] 文档总账/README/E2E README/执行记录/ADR 同步；R2-A 文档保持开放状态
- [x] **B2-6 后续增强收尾（2026-12-23 续切片）**
  - [x] GPU 基础调色 shader：`webglCompositor.ts` 片元着色器支持 brightness/contrast/saturation/temperature/tint，WebGL2 每层设置/重置 `u_filter`/`u_filter2`；`compositingPolicy` 基础调色走 WebGL2，blur/vignette/grain/mask/chroma/wipe/非 normal blend 自动 Canvas2D；单测 + E2E 像素断言
  - [x] 曲线变速基础：`VisualClip.speedCurve`（0.25..4× 速度关键帧）、`speedCurve.ts` 速度积分/源时间映射/平均速度/裁剪拆分，`timebase.sourceTimeAt`/`split/trim`/提取音频平均映射 warning 一致；检查器速度曲线启用/移除/关键帧列表编辑/播放头加点；单测 + E2E
  - [x] 关键帧曲线编辑器：SVG 曲线实时采样、播放头线、关键帧圆点拖动（合并撤销）、双击空白添加、帧吸附、时间/数值输入、邻居时间约束、属性固定/自适应范围（`keyframeEditor.ts` 纯函数）；单测 + E2E 拖拽
  - [x] 本地节拍检测：`beatDetection.ts` 能量通量峰值 + 最小间隔 + 中位间隔 BPM 估算；提取音频映射（offset/speed/reverse）→时间线节拍点；检查器「本地检测节拍点」按钮；`addBeatMarkers` 单事务可撤销；单测 + E2E 触发
  - [x] 视频预览项目音频片段：`PreviewAudioController` 除内嵌视频音频外调度项目提取/独立 AudioClip（变速/倒放/淡变/增益/静音 solo/轨道 gain·pan·automation），与导出 Bounce 同源；stop 清理辅助节点；单测
  - [x] 保持音调：`VisualClip/AudioClip.preservePitch`，`playback.ts` `timeStretchChannels`/`prepareAudioPlayback` WSOLA 预生成缓存（rate≠1），AudioEngine/Bounce/PreviewAudio 共用、视频提取音频继承；单测频率保持测试 + E2E 勾选保存断言
  - [x] 速度曲线 SVG 拖拽：`VisualAdvancedInspector` SVG 速度曲线编辑器（拖动节点/双击添加/播放头线/圆点、播放头加点）；`speedCurve.sampleSpeedCurve` 采样；E2E 拖动速度点并保存断言 `speedCurve` 首点时间 > 0
  - [x] 关键帧复制粘贴/多选拖拽/批量替换：`keyframeEditor.ts` 稳定 id/`collectKeyframeClipboard`/`pasteKeyframesAt`/`dragKeyframes`；`timelineOps.setVisualAnimationKeyframes` 整轨替换；Inspector 多选（Shift/Ctrl）整体拖动、双击添加、复制/粘贴到播放头、删除所选、快捷键；单测 + E2E 数值修改/拖动/复制粘贴/三行删除
  - [x] 最终回归（2026-12-23 R2-C 收尾）：并入 R2-C 全量基线 **143 文件/659 单测、50/50 真实 Electron E2E（279.4s）**、安装包 118.1 MB + 安装版 smoke；R2-A/R2-B 人工体验保持 pending

## 2. 验收与状态记录
- [x] R2-B 自动验收全通过；R2-A 人工项继续保留；R2-B 人工体验后续统一验收
- [ ] R2-B 人工体验走查（多轨/关键帧/蒙版/转场/滤镜/音频桥真实素材与安装版完整闭环；保留待后续统一人工验收）
- 记录见执行记录 §6 及本目录后续日志。
