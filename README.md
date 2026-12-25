<p align="center">
  <img src="resources/icon.png" width="180" alt="Mondo" />
</p>

<h1 align="center">Mondo</h1>

<p align="center">
  <strong>音乐、画面、字幕，一个工作站完成。</strong><br />
  本地优先、音频见长的音视频创作工作站
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-10%2F11%20x64-2BD483?style=flat-square" alt="Windows" />
  <img src="https://img.shields.io/badge/Electron-31-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/version-0.1.0-151A18?style=flat-square" alt="Version" />
</p>

---

Mondo 是一款本地优先的音视频创作工作站：既能完成多轨音频、MIDI、混音与母带导出，也能完成传统视频剪辑、调色、字幕包装与成片输出。声音与画面在同一个工程里协作，视频里的内嵌音频可以提取到音频轨继续编辑，再回到视频轨统一合成导出。

Mondo 取意“世界”，希望把声音、画面与文字放进同一个本地创作空间。工程采用自包含目录保存，素材、编辑参数与历史记录由你掌控；不要求注册账号，不强制联网，也不把素材自动上传到任何服务。

## 为什么选择 Mondo

- 🎬 **音频与画面，同一个工程**  
  多轨音频、MIDI、乐谱与视频时间线共用一套工程。视频内嵌音频可提取为独立音频片段，进入混音、效果、自动化与离线 Bounce 流程，再统一导出 MP4。

- ✂️ **完整的手动剪辑体验**  
  媒体库导入、多轨时间线、移动/裁剪/分割/删除/波纹删除/复制粘贴/吸附、画面变换与裁剪、翻转、不透明度、混合模式、关键帧曲线、变速曲线、倒放、定格、转场与滤镜，常用操作都在时间线与检查器中直接完成。

- 🎨 **从基础滤镜到专业调色**  
  RGB / 亮度曲线、三向色轮、HSL、`.cube` 3D LUT 导入与应用、调整层、效果参数预设包；调色工作区内置亮度直方图、波形、RGB Parade 与矢量示波器，预览与导出保持同一套渲染结果。

- 🧩 **复合片段与高级合成**  
  多蒙版组合（并集 / 减去 / 交集）、钢笔路径关键帧、复合片段/预合成内部编辑、整体变换、复制与嵌套保存；支持基础多机位手动切换，把复杂镜头组织成可复用的片段。

- 💬 **字幕与文字包装**  
  独立字幕轨与文本片段、完整字体/颜色/描边/阴影/背景样式、入场动画、关键词高亮、手动双语字幕、字幕样式模板包与本地字体资源库。支持 SRT / VTT 导入导出，可选择烧录到画面或导出独立字幕文件（sidecar）。

- 🎙️ **可选语音服务，也能完全手动**  
  独立“语音服务”配置页支持离线 Mock、OpenAI 兼容接口、腾讯云与阿里云百炼，覆盖语音识别（ASR）与语音合成（TTS）。识别结果先进入可校对工作区，接受后才写入字幕与转写文档；本地规则可发现填充词、长停顿与重复内容并生成 CutPlan 预览。未配置任何服务时，手动字幕、录音、导入配音与音频工具照常使用。

- 🗂️ **多序列、模板与本地搜索**  
  一个工程可管理多条时间线，视觉、音频与 MIDI 轨各自独立，可切换、复制、重命名与分别导出；支持批量导出预设队列、本地模板包导入导出、本地字幕/转写搜索（含时间范围）以及本地字体管理。

- ⚡ **长素材与本地可靠性**  
  长时长或高分辨率素材可自动生成预览代理，也可手动生成或取消；预览优先代理、导出始终使用原始媒体。首选项可配置长素材阈值与代理高度，工程诊断面板展示片段统计、渲染路径、代理覆盖与缓存占用；支持缓存上限与清理、保存/另存为、崩溃恢复、缺失媒体重新链接。

- 🔒 **离线优先，本地掌控**  
  工程文件、媒体、字体注册表与模板库保存在本机；编辑器中的调色、合成、字幕与音频处理不依赖网络或 AI 服务。云端语音服务只在你主动配置并触发请求时使用，密钥以系统安全存储优先加密保存。当前 0.1.0 版本聚焦传统创作能力，AI 助手与媒体生成服务不在本版本范围内。

## 安装

当前版本：**0.1.0**

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| Windows 10/11 x64 | `Mondo-Setup-0.1.0.exe` | 运行安装向导，可选安装位置并创建快捷方式 |

安装包生成位置：

- Windows：`release\`

> 当前安装包未签名，如系统弹出安全提示，请确认来源可信后再继续。首次启动会随安装包加载内置的 FFmpeg / FFprobe 媒体工具链，无需单独安装编码器。

## 平台支持

| 平台 | 版本 | 亮点 |
| --- | --- | --- |
| Windows | 10 / 11 x64 | 多轨音频/MIDI、视频剪辑、Canvas2D / WebGL2 预览、FFmpeg MP4 导出、本地字体、NSIS 安装包 |

## 支持格式与输出

| 类型 | 支持内容 |
| --- | --- |
| 视觉媒体 | 视频（MP4 / MOV / M4V / WebM / MKV / AVI 等）、图片（PNG / JPG / JPEG / WebP / BMP / GIF） |
| 音频与 MIDI | WAV / MP3 / FLAC / OGG / M4A 等音频导入、MIDI 导入与编辑、SoundFont（SF2）音色、MusicXML |
| 字幕与文本 | 字幕/文本轨、SRT、VTT、手动双语字幕、字幕样式模板 JSON |
| 调色与预设 | `.cube` 3D LUT、视频效果预设包、本地模板包 JSON |
| 主要导出 | MP4（H.264 + AAC）、WAV（16/24-bit）、MP3、分轨音频、MIDI / MusicXML、SRT / VTT、JSON 预设 |

> 具体编解码能力以安装包内置的 FFmpeg / FFprobe 与本机环境为准；无法解码或损坏的媒体会给出可读错误提示。

## 文档

- [发布说明与已知限制](docs/RELEASE-NOTES.md)
- [发布检查单](docs/RELEASE-CHECKLIST.md)
- [规格与验收索引](docs/specs/README.md)
- [验收清单](docs/specs/acceptance-checklist.md)
- [特性矩阵与能力审计](docs/audit/feature-matrix.md)

## 技术栈

Electron · React · TypeScript · Vite / electron-vite · Zustand · FFmpeg / FFprobe · Web Audio · WebGL2 / Canvas2D · lamejs · electron-builder / NSIS

<details>
<summary><b>从源码构建</b></summary>

### 环境要求

- Windows 10 / 11 x64
- Node.js 20+
- pnpm 10+（项目固定 `pnpm@10.30.3`）
- 安装与打包依赖由 `pnpm install` 自动准备

```powershell
pnpm install
pnpm typecheck
pnpm test
```

### 开发运行

```powershell
pnpm dev
```

如需调试端口：

```powershell
pnpm dev:debug
```

### 生产构建

```powershell
pnpm build
```

编译输出位于 `out\`，入口为 `out\main\index.js` 与 `out\renderer\index.html`。

### 测试

```powershell
pnpm test                 # 单元测试
pnpm test:coverage        # 覆盖率
pnpm test:e2e             # 真实 Electron 端到端测试（自动先构建）
pnpm test:stress          # 可选长素材 / 4K / 多轨视觉压力测试
```

### 生成安装包

```powershell
pnpm build:installer
```

产物输出到 `release\Mondo-Setup-0.1.0.exe`。

可选的发布与安装验证命令：

```powershell
pnpm verify:release
pnpm verify:release --full
pnpm verify:release --installer
```

安装生命周期检查（隔离安装、覆盖升级、安装版冒烟、静默卸载）：

```powershell
pnpm check:installer-lifecycle
```

### 项目结构

```text
src/
  audio/        音频引擎、效果、合成器、录音与 Bounce
  video/        视觉时间线、调色、合成器、字幕、语音、模板与搜索
  components/   工作区界面（视频、编曲、乐谱、演奏台、首选项、弹窗）
  state/        工程状态、撤销历史、通知与选择
  project/      工程模型、媒体表、Schema 迁移与持久化
  commands/     命令面板与快捷键注册
  help/         应用内指南与快捷键目录
  export/       音频导出范围与计划
electron/
  main/         Electron 主进程、媒体服务、视频导出、语音服务与配置
  preload/      安全的渲染进程桥接 API
resources/      应用图标与媒体工具链许可文件
scripts/        安装包构建、发布验证与安装生命周期检查
tests/e2e/      真实 Electron 端到端测试与压力测试
docs/           发布说明、规格、验收与能力审计
```

</details>
