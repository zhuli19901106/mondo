# Mondo 发布检查单（传统音视频基线）

> 适用范围：本地离线传统剪辑/调色/字幕/语音服务/多序列/模板/搜索与 R2-G 长素材/性能/发布加固。R2-E +AI 助手与 R2-F 媒体生成/分镜/自动重构未包含在本检查单。

## 1. 发布门禁（每轮）
- [ ] `pnpm typecheck` 通过（node + web）。
- [ ] `pnpm test` 全量通过。
- [ ] `pnpm test:coverage` 通过全局阈值，并记录 Statements/Branches/Functions/Lines。
- [ ] `pnpm audit:capabilities`：0 未注册常量；`docs/audit/command-inventory.md` 最新。
- [ ] `pnpm build` 通过。
- [ ] `pnpm test:e2e`：真实 Electron E2E 全量通过（video + media + perf + smoke + golden）。
- [ ] `pnpm verify:release` 发布资产预检 + typecheck/test/audit/build 通过。
- [ ] 可选：`pnpm test:stress`（10 分钟 1080p / 4K 30fps 自动代理与多轨视觉压力）通过并记录 `MONDO_STRESS`。
- [ ] 可选：`pnpm verify:release --full --stress`。

## 2. 文档与帮助
- [ ] `docs/RELEASE-NOTES.md` 已更新（能力、已知限制、开放项）。
- [ ] `README.md`、`docs/specs/README.md`、`docs/audit/{feature-matrix,epics}.md`、`docs/specs/acceptance-checklist.md`、`tests/e2e/README.md` 同步最新计数/证据。
- [ ] 帮助指南 `guide/video-editing` 覆盖新增入口；弹窗 Esc/焦点合同测试通过（`modalEscapeContract`）。
- [ ] 未伪造手动/真实云验收关闭：R2-A/R2-B/R2-C/R2-D 人工体验与真实腾讯/阿里云 opt-in 继续标明 pending。

## 3. 安装包与安装版
- [ ] `pnpm build:installer` 产出 `release/Mondo-Setup-0.1.0.exe`，记录大小与字节数。
- [ ] 暂存守卫通过（app.asar 仅编译运行时；`extraResources` 含 lamejs、media-tools、许可/GPL 全文）。
- [ ] `node scripts/smoke-installed.mjs <安装目录/Mondo.exe> [outDir]` 通过：工具链 `source=resources`、WebGL2 红帧、360p/30fps MP4、诊断/多序列/批量导出、无 console/pageerror。
- [ ] `node scripts/check-installer-lifecycle.mjs` 通过：隔离静默安装 → 覆盖升级 → 安装版 smoke → 静默卸载；用户数据目录标记保留、安装目录移除。
- [ ] `electron-builder.config.cjs` `nsis.deleteAppDataOnUninstall: false`（卸载保留用户数据目录；工程目录/源文件不受影响）。
- [ ] 记录未签名限制与分发前需确认事项（代码签名、GPL/许可合规、自动更新策略）。

## 4. 已知风险与人工/后续项
- [ ] 真实 10 分钟+/4K 30fps 设备压力与 GPU/驱动矩阵人工/专项记录（自动 stress 使用低帧率长时长夹具模拟）。
- [ ] 真实手机/相机素材矩阵、多轨 4K 实时播放体验。
- [ ] 真实云 voice/TTS opt-in 记录（需用户自有账号/网络，不提交密钥/原始音频）。
- [ ] R2-E +AI 助手、R2-F 媒体生成/分镜/Auto Reframe 仍未开工（需单独冻结设计）。
- [ ] 运动跟踪/平面跟踪/画面稳定维持评估暂缓，无假入口。
