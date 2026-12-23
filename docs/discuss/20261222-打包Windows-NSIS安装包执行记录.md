# Windows NSIS 安装包打包执行记录（2026-12-22）

> 目标：按 `trade-game` 的常规 Electron 打包方式，为 Mondo 增加 Windows x64 NSIS 安装包构建；只打包编译后的运行时，不包含源码/测试/文档；输出稳定可复现的安装包并做安装、启动、卸载验证。

## 配置与脚本

- 新增 `electron-builder.config.cjs`
  - `appId: com.mondo.daw`，`productName: Mondo`，x64 NSIS 辅助安装向导（非一键、可改目录、当前用户安装、桌面/开始菜单快捷方式）。
  - `app` 目录为暂存后的 `build/pack/app`；只包含 `out/`（electron-vite 编译的 main/preload/renderer）与最小运行时 `package.json`，`beforeBuild: () => false` 防止复制整个 `node_modules`。
  - `extraResources`：`resources/icon.png` → `resources/icon.png`，`build/pack/extra/lamejs` → `resources/lamejs`。
  - 安装器/卸载器图标使用 `resources/icon.ico`；`deleteAppDataOnUninstall: false`。
- 新增 `scripts/build-installer.cjs` 与命令
  - `pnpm build:installer:stage`：electron-vite 编译 + 暂存 `build/pack/app` + 源码守卫。
  - `pnpm build:installer`：完整编译、暂存、守卫后调用 electron-builder 生成 `release/Mondo-Setup-0.1.0.exe`。
  - 暂存守卫：只允许 `out/` 与 `package.json` 顶层；扫描并拒绝 `.ts/.tsx/.map/.py/.h/.cc/.cpp` 等源码/中间文件；校验主进程入口与 `extraResources/lamejs/lame.all.js`。
- `electron/main/mp3Encode.ts`：打包版从 `process.resourcesPath/lamejs/lame.all.js` 读取 lamejs（开发/E2E 保留 `require.resolve('lamejs/lame.all.js')` 回退），确保安装版 MP3 导出可用。
- `package.json`：新增 `devDependencies.electron-builder@26.18.0` 与 `build:installer` / `build:installer:stage` 脚本；`.gitignore` 忽略 `release/` 与 `build/pack/`。

## 产物与验证（2026-12-22）

1. `pnpm build:installer:stage`：通过；暂存顶层仅 `out, package.json`，源码/文件守卫通过。
2. `pnpm build:installer`：通过；生成
   - `release/Mondo-Setup-0.1.0.exe`（约 **81.2 MB**，x64，未签名）
   - `release/Mondo-Setup-0.1.0.exe.blockmap`
   - `release/win-unpacked/`（免安装解包目录）
3. 解包产物检查：
   - `resources/app.asar` 共 12 个条目：`out/main/index.js`、`out/preload/index.js`、`out/renderer/index.html`、编译后的 JS/CSS/SVG 资源与最小运行时 `package.json`；无 `src/`、`electron/` 源码、`.map`、测试或文档。
   - `resources/lamejs/{lame.all.js,LICENSE,package.json}` 存在；`resources/icon.png` 存在。
4. 打包版启动与 MP3 编码（`release/win-unpacked/Mondo.exe`，隔离 `MONDO_HOME`/`MONDO_USER_DATA_DIR`）：
   - 真实 Electron 窗口启动成功，菜单栏/编曲视图可见，窗口标题包含 Mondo。
   - 通过 `window.mondo.encodeMp3` 调用打包后的主进程编码器，生成 3134 字节 MP3（帧头 `FF FB B0`），确认 `lamejs` 在安装版运行时可加载。
5. 静默安装到临时目录（`Mondo-Setup-0.1.0.exe /S /D=<临时目录>`）：退出码 0；安装目录含 `Mondo.exe`、`resources/app.asar`、`resources/lamejs/lame.all.js` 与卸载器 `Uninstall Mondo.exe`。
6. 安装版启动验证：从安装目录启动 `Mondo.exe`，同样通过窗口加载与 MP3 编码验证。
7. 卸载验证：`Uninstall Mondo.exe /S` 退出码 0；临时安装目录已移除；测试使用临时数据目录，未写入真实用户目录。

## 2026-12-23 R2-A 更新：媒体工具链打包、体积与安装版 smoke

- `pnpm build:installer`（B1-6.1 收尾）：`electron-builder` 成功生成 `release/Mondo-Setup-0.1.0.exe`（**118.0 MB / 123,759,258 字节**，未签名；另有 `.blockmap`）。暂存守卫通过（`out` + 最小 `package.json` 进 app.asar；extraResources 含 `lamejs`、`media-tools`；GPL 全文校验）。
- `release/win-unpacked/resources/media-tools/`：`win32-x64/ffmpeg.exe` 64,458,752 字节、`win32-x64/ffprobe.exe` 80,995,328 字节、`LICENSE-NOTICE.txt` 1,706 字节（GPLv3 构建/来源/替换说明）、`COPYING-GPL-3.0.txt` 35,149 字节（GNU GPLv3 全文；`scripts/build-installer.cjs` 复制并校验 ≥30KB）。
- 静默安装到隔离目录（`Mondo-Setup-0.1.0.exe /S /D=<临时目录>`）退出码 0；安装目录含 `Mondo.exe`、`resources/app.asar`、`resources/media-tools/win32-x64/{ffmpeg,ffprobe}.exe`、`LICENSE-NOTICE.txt`、`COPYING-GPL-3.0.txt` 与卸载器。
- 安装版完整视频闭环 smoke（`node scripts/smoke-installed.mjs <安装版 Mondo.exe> <输出目录>`，`pnpm smoke:installed` 使用同一脚本；隔离 `MONDO_HOME`/`MONDO_USER_DATA_DIR`）：真实 Electron 启动成功，`getMediaToolchainInfo()` 返回 `ok:true`、ffmpeg `N-92722-gf22fcd4483`、ffprobe `2023-02-13-git-2296078397-essentials_build-www.gyan.dev`，两者 path 均位于安装目录 `resources/media-tools/win32-x64/`（source=resources）；许可文件读取确认；进入视频工作区，真实导入视频→加入时间线→WebGL2 预览红帧→导出 360p/30fps MP4（17,114 字节；ffprobe 断言 h264/yuv420p/640×360/30 帧/AAC 48k stereo）；无 console/pageerror。
- 静默卸载（`Uninstall Mondo.exe /S`）退出码 0，隔离安装目录已移除。
- 许可注意：GPLv3 全文已随安装包与安装目录分发；源码提供方式（FFmpeg 上游项目与 gyan.dev 构建来源，见 `LICENSE-NOTICE.txt`）与对外分发前法务/签名确认仍需在发布时复核；`@ffmpeg-installer/ffmpeg` 2018 构建较旧的风险保持 R2-0 ADR 已记录。

## 已知限制

- 未配置代码签名：安装包与 `Mondo.exe` 未签名，Windows SmartScreen 可能提示“未知发布者”；对外分发前需配置证书。
- 不包含在线自动更新服务器；升级通过运行新版 `Mondo-Setup-<版本>.exe`，NSIS 会检测已有安装进入更新模式；用户数据位于 `%APPDATA%`/`~/.mondo` 等应用数据目录，不随卸载删除。
- 首次构建需下载 Electron / electron-builder 二进制；脚本默认使用 npmmirror 镜像，可用 `ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR` 覆盖。
