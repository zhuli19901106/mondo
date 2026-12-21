# R0-W SF2 真实加载解析、Program 切换 Bounce Golden 与 E2E 落盘加固执行记录（2026-12-22）

> 推进 R0.4 / R6.3：原 `loadSf2` 仅能处理假想的线性 chunk 布局，真实 SF2（RIFF sfbk → LIST INFO/sdta/pdta）会读错偏移无法载入。本切片重写为真实 SF2 2.04 最小可用解析器，并用真实 `.sf2` 夹具走通 UI 载入、Program 切换、离线 Bounce 与保存元数据断言。

## 本切片完成

1. **真实 SF2 解析器（`src/audio/SoundFontLoader.ts`）**
   - 原实现：直接按 `RIFF → sfbk → pdta...` 线性扫描，未跳过 LIST 内的 form type（`INFO`/`sdta`/`pdta`），`phdr` 等真实偏移读错；且采样数据用 `smpl.length / presetCount` 均分，与 pdta 无关。
   - 新实现：
     - 正确遍历 RIFF sfbk 顶层 `LIST`（支持奇数 padding、截断校验），提取 `INFO`（`INAM` 音色库名）、`sdta`（`smpl` 16-bit PCM）、`pdta`。
     - 解析 `pdta` 终端记录计数（`phdr 38B` / `pbag 4B` / `pgen 4B` / `inst 22B` / `ibag 4B` / `igen 4B` / `shdr 46B`），缺 chunk 给出明确错误。
     - 链路：preset `phdr` → `pbag` → `pgen` generator 41 找 instrument → `inst` → `ibag` → `igen` 中 generator 53 sampleID / 54 sampleModes / 58 overridingRootKey → `shdr`。
     - 按 `shdr.start/end` 切片 PCM → `ctx.createBuffer(1, len, shdr.sampleRate)`，记录 `rootKey = originalPitch + pitchCorrection/100`、loop 区间（mono 连续 loop 模式 1/3 时 `loop=true`）、`sampleRate`；校验 `no playable presets found` 等错误。
     - `SoundFontPlayer.triggerNote` 支持 SF2 loop 点（`loop/loopStart/loopEnd` 以秒写入 buffer source），其余 `playbackRate`/力度包络/停止与清理逻辑保持。
   - 仍为最小可用子集：每 preset 取首个 instrument zone 的首个 sample；未实现多 zone keyRange/velocity 层、modulators、stereo linked sample；在 BUG-019 备注后续范围。

2. **SF2 解析/播放单测（`src/audio/__tests__/soundFontLoader.test.ts`，3 项）**
   - 用按规范构造的 `.sf2` 字节夹具验证：INFO 名称、两个 preset（program 0 / 2）、rootKey（69 / 72）、sampleRate（48000 / 44100，采样长度与正弦峰值）、loop 标志与 loop 区间。
   - `SoundFontPlayer` 验证：选择 program 2 的 sample buffer、playbackRate、loopStart/loopEnd 秒值、起止时间（0.56s = duration 0.5 + 0.06）、力度包络调度、`onended` 清理，以及缺失 program 不发声。
   - 非法文件错误：`SF2: not a RIFF file` / `SF2: file too small`。

3. **真实 `.sf2` 夹具（`tests/e2e/helpers/sf2.mjs`）**
   - 生成符合 SF2 2.04 的最小真实文件（RIFF sfbk + INFO/sdta/pdta，完整 phdr/pbag/pmod/pgen/inst/ibag/imod/igen/shdr 与终端记录）：`Mondo Golden SF`，含 `[0] Golden A 440`（program 0，440Hz/48k/root 69）与 `[2] Golden B 880`（program 2，880Hz/48k/root 69）两个 preset；支持 loop 生成参数供单测用。

4. **SF2 工程 Golden E2E（`tests/e2e/golden.e2e.mjs` 第 10 个 golden）**
   - 打开落盘 schema v10 工程（`helpers/sf2-project.mjs`：MIDI 轨初始 `source:'file:golden.sf2'`、name “未载入 SF2”，MIDI 片段含 A4(69) 1s 音符）。
   - 真实轨道头音色按钮打开 `.instrument-picker` → 点击“载入 .sf2…”（主进程对话框拦截到 golden.sf2）→ 解析成功后自动选首个 preset；断言选择器关闭、无 `.picker-error`、轨头显示 `golden.sf2 - Golden A 440`。
   - Bounce → 断言 48k/16bit/双声道/3.5s/主频 **440Hz ±5**/peak>0.03。
   - 再次打开选择器：断言用户 SF2 列表恰为 `[0] Golden A 440`、`[2] Golden B 880`；选择 Golden B 880 → 轨头显示 `golden.sf2 - Golden B 880` → Bounce 主频 **880Hz ±8**。
   - 通过命令面板 `file:save` 保存，等标题去脏后读取 `project.json`：schema v10、`instrument.source='file:golden.sf2'`、`program=2`、`name` 含 `Golden B 880`。

5. **真实 E2E 落盘竞态加固（`tests/e2e/smoke.e2e.mjs`、`golden.e2e.mjs`、`helpers/mondo-app.mjs`）**
   - 全量 verify 暴露两类现有偶发：
     - 仅 `existsSync(json)` 后立刻 `JSON.parse`：文件已出现但仍在写入导致空内容/半截 JSON（smoke 事务 JSON 导出、工程保存/录音保存、golden MIDI 渲染保存）；改为 `jsonReady`（可解析才通过）。
     - Provenance 重启恢复：`app.exit(0)` 强杀前未等 Chromium DOMStorage 落盘，偶发第二次启动读不到 localStorage；`mondo.close()` 在退出前调用 `session.defaultSession.flushStorageData()` 并短暂等待，保证跨会话测试稳定。

## 验证结果（2026-12-22）

- `pnpm verify`：通过。
  - `pnpm typecheck`：通过。
  - `pnpm test`：**91 个测试文件 / 391 项通过**（新增 `soundFontLoader.test.ts` 3 项）。
  - `pnpm test:coverage`：满足 40/70/50/40 阈值；Statements **46.00%**（20034/43547）、Branches **75.96%**（4693/6178）、Functions **58.97%**（989/1677）、Lines **46.00%**（20034/43547）。
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
  - `pnpm test:e2e`（生产构建真实 Electron）：**19 项全部通过**（8 项 smoke + 10 项 golden WAV + 1 项性能基线；性能基线本次冷启动 965ms/大工程打开 332ms/Bounce 1711ms/内存 647→702MB）。
- 命令注册未变化：156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量。

## 未完成 / 下一阶段建议

- SF2 后续：多 zone（keyRange/velocity 层）、stereo/linked sample、modulators、真实第三方 SF2 大文件性能、重开工程后 SF2 源文件重新绑定/缺失提示（当前仅会话内加载引用，重开后需用户重新载入）。
- BUG-003 剩余：采样器键区 keyLow/keyHigh、实时演奏台换源、缺失源报错；R0.8 剩余（长帧/FPS、CPU 峰值、保存耗时、异常退出记录）；R0.7 非 button 控件人工走查。
