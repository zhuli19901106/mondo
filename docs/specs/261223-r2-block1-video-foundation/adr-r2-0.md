# ADR R2-0：R2 第 1 大块工具链、导出、同步与 schema v12 选型冻结

> 日期：2026-12-23。状态：**已接受（R2-0 门禁原型通过；B1-0 证据归档）**。  
> 范围：R2-0 可行性/基准；对应设计冻结见 [design.md §3/§14/§15](design.md)。  
> 说明：本 ADR 的结论进入 B1-1～B1-7 实现；R2-0 门禁原型不直接作为正式 UI 交付。

## 1. 背景

Mondo 需要在不配置 AI/LLM/ASR/TTS 的情况下离线完成「视频/图片/音频导入 → 视觉时间线剪辑 → 基础画面变换 → 音画同步预览 → MP4 导出」，并打通「视频内嵌音频 → 提取为真实音频片段 → 既有 DAW 编辑/离线 Bounce」，且导出时音画一致、无双声。研发前必须先冻结工具链/许可/体积、导出主路径、预览同步策略、内嵌音频提取策略、性能预算和 schema v12 字段。

## 2. 基准环境与复现

- 机器：Windows 11 家庭中文版 10.0.26300，Intel Core i9-14900HX（24 核/32 逻辑线程），15.7 GB RAM，NVIDIA GeForce RTX 5060 Laptop GPU + 虚拟显示驱动；Node v24.14.0；Electron 31.7.7（Chromium 126.0.6478.234）。
- 基线安装包：`release/Mondo-Setup-0.1.0.exe` = 85,186,856 字节（约 81.2 MiB，未签名）。
- 复现脚本：
  - `node scripts/r2-0-benchmark.mjs --frames 300 --width 1920 --height 1080 --fps 30 --out tmp/r2-0-benchmark.json`
  - `node scripts/r2-0-webcodecs-benchmark.mjs --out tmp/r2-0-webcodecs.json`
  - `node scripts/r2-0-sync-benchmark.mjs --seconds 60 --out tmp/r2-0-sync-60s.json`
  - `node scripts/r2-0-audio-extract-benchmark.mjs --seconds 10 --freq 440 --out tmp/r2-0-audio-extract.json`
- 原型代码/夹具：`electron/main/mediaToolchain.ts`、`src/video/mediaInfo.ts`、`src/video/model.ts`、`tests/e2e/helpers/video.mjs`；对应单测见 `electron/main/__tests__/mediaToolchain.test.ts`、`src/video/__tests__/mediaInfo.test.ts`、`src/video/__tests__/model.test.ts`、`src/project/__tests__/schemaHistory.test.ts`。临时基准 JSON 位于被忽略的 `tmp/`（不作为版本交付物）。

## 3. 决策

### 3.1 工具链：FFmpeg/ffprobe 主进程侧车（`MediaToolchain`）

- **选型/版本**：R2-0 原型使用 pnpm 开发依赖
  - `@ffmpeg-installer/ffmpeg@1.1.0`（包装包声明 LGPL-2.1），实际 `ffmpeg.exe` 64,458,752 字节，`ffmpeg version N-92722-gf22fcd4483`（2018-12-01），配置含 `--enable-gpl --enable-version3 --enable-libx264 --enable-libmp3lame` 等，**实际二进制为 GPLv3 构建**；
  - `@ffprobe-installer/ffprobe@2.1.2`（包装包声明 LGPL-2.1），实际 `ffprobe.exe` 80,995,328 字节，`ffprobe version 2023-02-13-git-2296078397-essentials_build-www.gyan.dev`。
- **调用方式**：`spawn(binary, argsArray, { windowsHide: true, stdio: [...] })`，不拼接 shell/命令字符串；超时（默认 probe 15s / 提取 120s）与 `AbortSignal` 取消；取消/超时会 `kill` 并兜底 `taskkill /PID <pid> /T /F`；stderr 只保留尾部/上限 256KB 并归一化为 error code + 中文可读 summary；stdout 上限 8MB。
- **产物安全**：提取 WAV/缩略图/导出均先写同目录临时文件再 `rename`；失败/取消清理临时文件；不把整段视频读入 renderer。
- **路径解析顺序**：`MONDO_FFMPEG_PATH`/`MONDO_FFPROBE_PATH`（环境覆盖）→ `process.resourcesPath/media-tools/win32-x64/{ffmpeg,ffprobe}.exe`（打包内置）→ 开发依赖 `@ffmpeg-installer/ffmpeg` / `@ffprobe-installer/ffprobe`。缺失时抛出 `MEDIA_TOOLCHAIN_MISSING`，不静默降级。
- **R2-0 验证**：真实 ffmpeg/ffprobe 生成并 probe 视频（h264+aac）、PNG 图片、WAV；损坏/缺失返回可读错误；视频→48k stereo PCM16 WAV 提取与 PNG 缩略图；中文+空格路径；预取消、运行中取消、超时；单测 `electron/main/__tests__/mediaToolchain.test.ts`（4 项全通过）。
- **打包/许可影响**：两个 exe 未压缩合计 145,155,296 字节（约 138.4 MiB），将进入 `extraResources`（`resources/media-tools/win32-x64/`）并携带许可证/来源说明；实际 NSIS 安装包增量与 GPLv3 合规（源码提供/许可文本/是否允许随包分发）在 **B1-9.4** 落盘并实测。若 GPLv3 打包不可接受，兜底为外部/用户配置的 ffmpeg 路径（首选项可查看状态，不静默缺功能）。包装包声明的 LGPL-2.1 与实际 GPL 二进制配置不一致，打包前必须按实际二进制复核许可文本。

### 3.2 导出主路径：FFmpeg rawvideo frame-pipe（WebCodecs 备选）

- **主路径**：Renderer/合成层逐帧输出 RGBA8（目标分辨率）→ 主进程写入 `ffmpeg` stdin 的 `rawvideo`（`-f rawvideo -pix_fmt rgba -s WxH -r fps -i pipe:0`），同时输入离线渲染的 PCM WAV（48k stereo，精确采样数）→ `libx264`（`-preset medium -crf 18 -pix_fmt yuv420p`，软件编码）+ `aac`（存在音频对象时 192k/48k/stereo，否则 `-an`）→ `-movflags +faststart` 输出 `.tmp.mp4` → 完成校验（ffprobe 尺寸/时长/流）→ `rename` 原子落盘。**不使用 `-frames:v` / `-shortest`**：B1-7 实测随包 FFmpeg N-92722 在 rawvideo stdin + WAV 多输入组合下加 `-frames:v N` 会把音频提前截断为 1 个 AAC 包（约 0.021s）；由 renderer 精确发送 `frameCount` 帧后关闭 stdin 自然结束视频，WAV 按 `round(frames/fps*48000)` 精确采样对齐，既固定帧数又保留完整音频。
- **取消/失败**：关闭 stdin、终止 ffmpeg 进程树、删除临时 WAV/MP4，不覆盖已有目标（临时文件完成后才 rename）。
- **基准结果**（合成 1920×1080@30、300 帧 10s、2 层色块 + 440Hz 音频，`preset medium / crf 18 / AAC 192k`）：
  - 导出墙钟 **3,537 ms**，实时因子 **0.354×**，写入吞吐 **84.82 fps**，Node 进程 CPU 719 ms，ffprobe 校验 45 ms；预算 ≤2× 实时（≤20s）有充足余量。
  - 产物 141,679 字节（约 0.14 MiB）；ffprobe：`h264 / 1920x1080 / 30-1 fps / yuv420p / 300 帧 / 10s`，音频 `aac / 48000Hz / 2ch`；抽帧平均 RGB [21,32,61] 与样片基色一致。
  - 说明：此基准测的是 frame-pipe 编码/封装吞吐与 ffprobe 指标，尚未包含真实 WebGL 合成/解码开销；B1-7 必须用真实合成帧复测并保留 ≤20s 预算。
- **备选 WebCodecs 探测**（Electron 31.7.7 / Chromium 126，安全上下文）：
  - `VideoEncoder`/`AudioEncoder` 存在；H.264 **High (`avc1.640028`) 支持**（`no-preference`/`prefer-software`/`prefer-hardware` 均 true）；H.264 Baseline/Main 在此构建不支持；VP8/VP9/AV1 软件编码可用；AAC (`mp4a.40.2`) 与 Opus 编码可用。
  - 结论：WebCodecs 缺少现成 MP4 muxer 依赖、H.264 profile 受限、需要额外封装/硬件差异验证；**不承担 R2-A 主导出**，保留为后续优化/备选（若 B1-7 真实合成基准或打包许可阻塞再评估）。
- **导出规则冻结**：默认范围全序列（`[0, max(音频/MIDI, 视觉) 结束]`，不加 2s 尾）；输出 `frames = endFrame - startFrame`；音频采样 `round(frames / fps * 48000)`；无音频对象默认 `-an`；有音频对象默认 AAC 48k stereo 192k；默认软件 x264（`hardware: 'off'`）。导出用快照（不随编辑变化），导出永远使用原媒体而非代理。

### 3.3 预览/音画同步：音频主时钟 + playbackRate 追帧 + WebGL2 合成

- **策略**：预览合成用 WebGL2（不可用时 Canvas2D 回退并提示）；有音频对象时以 `AudioContext` 为时钟，`HTMLVideoElement` 全部 `muted=true`（音频由 AudioEngine/提取 PCM 混音，防止双声）；视频元素时间相对音频时钟的偏差用 `playbackRate` 微调（±6%）纠正，只有大偏差/丢帧才 seek（阈值 150ms、冷却 2s）；纯图片/无音频用 rAF 帧时钟。B1-4 实现显示帧/音频输出延迟校准。
- **原型基准**（Electron 真窗口加载本地 60s 640×360@30 蓝底视频 + 440Hz WAV，WebAudio BufferSource 作为音频时钟，rAF 采样，`video.currentTime` 对比音频时钟）：
  - 60s 测试：采样 10,283 次、rVFC 1,773 帧，视频有效帧率 **29.99 fps**；seek 修正 **0 次**；稳态（audioT≥24s，6,090 样本）误差 **avg 3.41 ms / p95 8.32 ms / max 28.27 ms**；最后一秒 avg 4.97ms / max 12.78ms。1 帧 @30fps = 33.33ms → **时钟追帧 ≤1 帧达标**。
  - 对照：早期每 0.35s 强制 seek 方案在 10s 测试中 seek 25 次，稳态误差 avg 60.1ms/p95 84.8ms、视频帧率跌至 26.5fps → **否决频繁 seek 追帧**。
  - 展示帧时间戳（rVFC `mediaTime`）稳态 p95 约 45ms / max 60ms（帧量化 + 呈现延迟），B1-4 需做输出/显示延迟校准并按“shown frame vs audio clock”再验收。
- **性能预算（基准机冻结）**：代理开启时 1080p30 2–3 层 + 音频预览平均 ≥24fps，UI 事件/滚动不冻结；导出 10s 1080p30 样片 ≤20s（≤2× 实时）；取消响应 ≤2s 且临时文件清理；导出内存有界；播放 1 分钟相对音频时钟漂移 ≤1 帧（30fps 33.3ms）。预览内存/真实 WebGL 帧率与代理生成速度在 B1-4/B1-10 用同一基准机复测记录。

### 3.4 视频内嵌音频提取原型

- **策略**：完整内嵌音频流 → 48kHz stereo PCM16 WAV（`-vn -map 0:a:0? -acodec pcm_s16le -ar 48000 -ac 2`），写缓存（按媒体+checksum+参数键控）后由 AudioContext 解码/混音；默认 `split-independent`（生成独立 `AudioClip`，原视频 `audio.muted=true` 且 `linkedAudioClipId` 仅记录来源、不强制联动）；可选 `linked-copy` 保留原视频声音并提示可能双声；导出时独立提取音频优先，避免双声。R2-A 自动完整提取/解码阈值冻结为**源视频 ≤10 分钟**（PCM 约 115MB @48k stereo 16bit），超限给可读提示，长素材流式留 R2-G。
- **原型基准**（1920×1080@30 10s AAC 单声道 440Hz 源视频）：提取墙钟 **96 ms**（0.01× 实时），WAV 1,921,102 字节，48k/2ch/16-bit，480,256 帧、10.0053s，估算主频 **440.27Hz**（源 440Hz，偏差 0.27Hz），RMS 0.01249、peak 0.01947。同步原型的 AudioContext 也成功解码该 WAV 并通过 WebAudio 播放，确认缓存 PCM 可进入混音链路。
- 后续 B1-2.5/B1-6 实现缓存键/LRU、转正（staging/项目 media）、无音轨/取消/空间错误、`AudioClip` 映射与离线 Bounce 一致性。

### 3.5 Schema v12（已实现字段冻结）

- 采用**独立视觉数据域**：运行时 `Project.canvas / visualTracks（仅轨元数据）/ visualClips（扁平规范源）`；持久化 `canvas / visualTracks[].clips` 嵌套；旧音频/MIDI `tracks/clips/midiClips` 结构不变。`SourceMedia` 增加必填 `kind` 与 `checksumAlgo/video/image/storage/linkedPath/origin`。
- `migrateV11ToV12`：旧音频媒体补 `kind:'audio'`、`checksumAlgo:'fnv1a32x2'`；默认画布 1920×1080@30 / sRGB / 48k / #000000；`visualTracks: []`；v12 数据重新规范化容错。
- 变换语义冻结：`x/y` 画布中心偏移像素；`scale` 相对 contain/cover 适配；`rotation` 度；`anchorX/Y` 0..1；`opacity` 0..1；`crop` 归一化四边向内；`flipX/flipY`；`fit:'contain'|'cover'`（R2-A 只暴露 contain）。图片缺省时长 4s。
- 验证：旧 v1–v11 fixture 迁移/往返继续通过；新增 v12 fixture 覆盖音频+视频+图片+提取音频媒体、视觉轨/图片片段/视频片段/默认变换/裁剪/翻转/内嵌音频参数/链接提取音频/空轨，以及 `toPersisted` 嵌套写回、未引用媒体清理。实现/测试见 `src/video/model.ts`、`src/project/mediaModel.ts`、`src/project/schema.ts`、`src/project/__tests__/schemaHistory.test.ts`、`src/video/__tests__/model.test.ts`。
- 完整类型见 [design.md §3.2](design.md)。

## 4. 影响与后续

- **正向**：R2-A 主路径可离线、确定性工作；FFmpeg 导出/提取吞吐与许可路径清晰；schema v12 不侵入旧音频结构；提取音频能与现有 DAW 复用同一 `AudioClip`/`AudioSource` 管线。
- **风险/待办**：
  1. GPLv3 打包合规与 NSIS 安装包增量需在 B1-9.4 实测/补齐许可文本；必要时切换外部 ffmpeg 方案。
  2. 同步原型的 presented-frame 时间为帧量化+呈现延迟（p95 ~45ms），B1-4 需校准并按画面帧对齐测试；无音频场景用帧时钟。
  3. frame-pipe 基准未含真实 WebGL 合成与源解码；B1-7 复测，若超出预算再评估 WebCodecs/降级策略。
  4. R2-A 仅支持 ≤10 分钟/短中素材完整音频提取与内存混音；长素材流式、代理优化、4K/HDR 等留 R2-G。
  5. 旧 `@ffmpeg-installer/ffmpeg` 2018 构建较旧（编码器/解码容器支持有限）；B1-2/B1-9 评估更换较新稳定版并重跑同一基准/夹具矩阵。

## 5. 结论

**R2-0 门禁通过**：工具链调用/错误/取消/中文路径测试通过；FFmpeg frame-pipe 主导出路径与预算冻结；WebCodecs 探测完成并定位为备选；预览音频主时钟 + playbackRate 追帧方案 60s 漂移 ≤1 帧；内嵌音频提取原型与阈值冻结；schema v12 字段冻结并通过迁移/往返测试。可进入 M1（B1-1 已完成数据地基、下一步 B1-2 媒体导入/协议/代理）与后续切片。
