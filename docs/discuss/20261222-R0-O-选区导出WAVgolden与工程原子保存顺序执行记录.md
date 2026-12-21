# R0-O 选区导出 WAV Golden 与工程原子保存顺序执行记录（2026-12-22）

> 继续 R0.4 音频产物门禁与保存健壮性：新增“真实双击进入编辑器 → 波形拖拽选区 → 命令面板导出选区 WAV”的 golden 验收；修正主进程保存顺序为“先原子写完全部媒体，再原子写 project.json 提交标记”，并让 golden 等待 WAV 完整 RIFF 头而非仅文件存在。

## 本切片完成

1. **选区导出 WAV golden E2E（第 6 项 golden，总第 13 项 E2E）**
   - `tests/e2e/golden.e2e.mjs` 新增用例，全程真实生产构建 Electron UI：
     1. 命令面板 `importAudio` 导入 440Hz / 1.5s 源 WAV，记录源文件字节；
     2. 真实双击 `.clip-block:not(.midi-clip-block)` 打开 `.detail-view .waveform` 编辑器；
     3. 在波形上真实鼠标拖拽选择 10%–90% 区间（约 1.2s），断言 `.editor-foot` 出现“选区”；
     4. 命令面板执行 `file:exportSelectionWav`，断言命令项 `data-command-enabled="true"`，拦截保存对话框到临时文件；
     5. 等待真实导出 WAV 写出并解析：
        - 16-bit / 单声道（与源 mono 片段一致）；
        - 时长 1.12s–1.28s；
        - 主频 440Hz±4；
        - peak > 0.05、rms > 0.03；
     6. 断言源 WAV 字节未被改写、console/pageerror 为空。

2. **工程保存原子顺序修正（`electron/main/index.ts`）**
   - `project:save` 原先先 `rename(project.json.tmp → project.json)` 再逐个写 `media/*.wav`：若中途崩溃或并发读取，会出现“新工程已可见但媒体缺失/半截”的窗口。
   - 调整为：
     1. 对每个媒体缓冲先写 `media/<id>.wav.tmp` 再 `rename` 为最终文件（原子落盘）；
     2. 全部媒体完成后再写 `project.json.tmp` 并 `rename` 为 `project.json` 作为提交标记；
     3. 任一步失败时旧 `project.json` 仍保持不变。
   - 媒体/工程保存逻辑未改变，E2E 保存/重载与媒体 WAV 断言全部保持通过。

3. **golden 文件就绪等待更稳健（`tests/e2e/golden.e2e.mjs`）**
   - 新增本地 `wavReady(path)`：检查文件存在、长度 ≥ 44 且前 4 字节为 `RIFF`。
   - 所有 golden WAV 等待（Bounce 基线/反相/自动化/MIDI/选区导出）从 `existsSync` 改为 `wavReady`，避免命中刚开始写入的空/半截文件造成偶发“not a RIFF WAV file”。
   - 工程保存等待仍为 `project.json` 出现（现在它同时代表全部媒体已原子写完）。

## 验证结果（2026-12-22）

- `pnpm typecheck`：通过。
- `pnpm test`：**84 个测试文件 / 375 项通过**（本切片未新增单测文件；E2E 增加 1 项 golden）。
- `pnpm test:coverage`：通过；Statements **44.6%**（19218/43083）、Branches **76.31%**（4525/5929）、Functions **56.97%**（943/1655）、Lines **44.6%**（19218/43083），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**13 项真实 Electron 测试全部通过**（7 项 smoke + 6 项 golden WAV：音频、MIDI、自动化、效果链反相、MIDI 渲染音频轨、选区导出）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
- 命令注册未变化（156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量）。

## 未完成 / 下一阶段建议

- R0.4：golden 继续覆盖采样器/SF2、实时回放与离线一致性、更多效果器（EQ/压缩/增益/混响发送）。
- R0.5：帮助锚点真实渲染（R8）；剩余自定义控件禁用原因 tooltip。
- R0.6：Provenance 自动持久化/恢复策略；AI 工具独立 Preview 卡/拒绝 UI。
- R0.7：人工视觉走查与空 catch/静默失败代码审计。
