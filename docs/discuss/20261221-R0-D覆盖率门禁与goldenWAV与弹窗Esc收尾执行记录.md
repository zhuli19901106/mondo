# R0-D 覆盖率门禁、golden WAV 框架与剩余弹窗 Esc 收尾执行记录（2026-12-21）

> 继续 R0 质量地基：建立可执行的 Vitest 覆盖率门禁与契约测试，新增真实 Electron 导入→离线 Bounce→WAV golden 指标验收，并收口剩余弹窗的 Esc 关闭路径。

## 本切片完成

1. **覆盖率配置与门禁（R0.4）**
   - 新增 `vitest.config.ts`：
     - 测试匹配 `src/**/*.{test,spec}.{ts,tsx}` 与 `electron/**/*.{test,spec}.ts`。
     - 覆盖率仅统计产品源码 `src/**/*.{ts,tsx}` + `electron/**/*.ts`，排除 `**/__tests__/**`、`*.test.*`、`*.d.ts`，不再把 `tmp/` 历史脚本或 `out/` 构建产物算入分母。
     - 使用 `@vitest/coverage-v8@2.1.9`（按当前 Vitest 2.1.9 锁定版本安装），reporter：`text-summary`、`text`、`json-summary`，输出目录 `coverage/`（已加入 `.gitignore`）。
     - 全局阈值：Statements **40%** / Branches **70%** / Functions **50%** / Lines **40%**。
   - `package.json` 新增 `pnpm test:coverage`；`test:e2e` 改为 `node --test --test-concurrency=1 tests/e2e/smoke.e2e.mjs tests/e2e/golden.e2e.mjs`（串行避免 WASAPI 录音与其它 Electron 实例互相干扰）。
   - 当前覆盖率基线（73 测试文件 / 345 项）：Statements **43.41%**（18271/42082）、Branches **76.53%**（4341/5672）、Functions **54.96%**（880/1601）、Lines **43.41%**（18271/42082）。低于阈值的提交会使 `pnpm test:coverage` 非零退出。

2. **弹窗 Esc 统一收尾（R0.7）**
   - 剩余缺失 Esc 的弹窗接入 `useEscapeKey`：
     - `ChordAnalysisDialog`：挂载期间 Esc 调用 `onClose`。
     - `TranscribeDialog`：非抓谱草稿态 Esc 关闭；抓谱草稿打开时交给子对话框处理，避免一次按键连续关闭两层。
     - `ScoreDraftDialog`：Esc 等价“放弃草稿并返回”，不写工程。
     - `ScoreFollowDialog`：Esc 关闭对齐预览弹窗，不写工程。
     - `AutomationDialog`：Esc 走 `closeDialog()`（先停止试听预览再 `onClose`，不改工程）。
   - 新增合同测试 `src/components/__tests__/modalEscapeContract.test.ts`：扫描所有渲染 `className="modal-backdrop"` 的组件，必须存在 `useEscapeKey(...)` 或显式 `Escape` + keydown 监听；当前覆盖 ≥10 个弹窗组件，越界直接失败。
   - `tests/e2e/smoke.e2e.mjs` 命令面板/弹窗用例补充：通过命令面板打开工程设置弹窗后按 Esc 关闭（与首选项 Esc 一起验证真实 Electron 键盘路径）。

3. **golden WAV 测试框架与真实导入/Bounce 验收（R0.3/R0.4）**
   - `tests/e2e/helpers/audio.mjs`：
     - `analyzeWav` 增加 `dominantFrequencyHz`：对第一声道 0.2s–1.2s 正向过零间隔取中位数估计主频，对混响尾音/静音间隙稳健。
     - 保留/校验 RIFF WAV 头（channels/sampleRate/bits/duration）与 peak/rms。
   - 新增 `tests/e2e/helpers/golden.mjs`：
     - `TONE_440_GOLDEN` 描述期望 golden（48k / 16-bit / 2ch / 3.5s / peak≥0.1 / rms≥0.03 / 440Hz±4）。
     - `assertWavGolden(actual, golden)` 输出逐项真实指标失败信息，供后续 MIDI/实时回放/整曲 golden 复用。
   - 新增 `tests/e2e/golden.e2e.mjs`（第 7 项真实 Electron E2E）：
     - 临时目录生成 440Hz 1.5s 源 WAV（不触碰用户数据/工程）。
     - 通过真实命令面板执行 `importAudio`（拦截主进程打开对话框到源 WAV），等待真实轨道/音频片段出现。
     - 通过真实快捷键 `Ctrl+Shift+M` 执行 Bounce to WAV（拦截保存对话框到临时目标），等待 WAV 写出。
     - 用 `analyzeWav` + `assertWavGolden` 校验输出 WAV 头/PCM 指标，并断言源 WAV 字节未被改写、console/pageerror 为空。

## 验证结果（2026-12-21）

- `pnpm typecheck`：通过。
- `pnpm test`：**73 个测试文件 / 345 项通过**（新增 modalEscapeContract 1 项）。
- `pnpm test:coverage`：通过，覆盖率 43.41% / 76.53% / 54.96% / 43.41%，四项均满足阈值。
- `pnpm test:e2e`（生产构建）：**7 项真实 Electron 测试通过**（6 项 smoke + 1 项 golden WAV）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。

## 未完成 / 下一阶段建议

- R0.4 余项：继续扩 golden 场景（MIDI 内置合成器整曲 Bounce、实时回放捕获与离线渲染一致性、采样器/SF2/自动化曲线 golden）；逐步提高 audio/engine/store/schema/commands 覆盖率阈值并补契约测试。
- R0.6 余项：迁移处理型/批量型/AI 工具写路径到 `TransactionService`；Preview UI 卡片/试听对比；Provenance 持久化与审计视图。
- R0.5 余项：菜单/右键/工具栏完全读取 `CommandSummary`；补齐命令 description/keywords/agent 元数据；帮助锚点真实接入。
- R0.7 余项：弹窗焦点管理/焦点归还、统一通知/成功错误/toast、禁用原因 tooltip 一致性、错误边界；本轮只是 Esc 路径与合同测试收口。
- R0.1/R0.2：按功能矩阵逐项执行“部分/待审”命令并更新证据；真实硬件人工验收（Stereo Mix/USB 麦/MIDI 控制器/MPE/Clock）。
