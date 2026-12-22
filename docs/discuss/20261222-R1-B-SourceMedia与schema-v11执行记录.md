# R1-B SourceMedia 与 schema v11 执行记录（2026-12-22）

> 按 A→C→B 顺序完成最后一片 R1-B：将媒体从 clip 附带的路径/缓冲提升为显式 `SourceMedia` 媒体表，工程 schema 升级 v11；补齐内容查重、未引用媒体清理策略、v1–v11 迁移矩阵与真实 Electron 产物 E2E-35。R1-A/B/C/D 全部完成。

## 本阶段改动

1. **SourceMedia 模型（运行时 + 持久化统一）**
   - `Clip.ts` 新增 `SourceMedia`（`id/name/file/duration/sampleRate/channels/bitDepth?/checksum?`）与 `Project.media?: Record<string, SourceMedia>`；音频 clip 通过 `filePath=mediaId` 引用媒体，clip 名称可与源文件名独立。
   - `schema.ts`：`PROJECT_SCHEMA_VERSION = 11`，`PersistedSourceMedia`/兼容别名 `PersistedMedia`；`PersistedClip` 仍只保存 `mediaId` + 位置/时长/offset/gain/fade 等，不持有路径语义。
   - `toPersisted`：从 `MediaBufferEntry` 的真实 WAV 字节解析/写入 `duration/sampleRate/channels/bitDepth/checksum`；合并运行时 `project.media`（保留缺失媒体占位元数据）；按引用集合（audio clip + sampler）过滤未引用媒体后写入 `project.json`。
   - `fromPersisted`：加载后还原 `project.media` 媒体表；`migrateV10ToV11` 将旧 media 表补全为 SourceMedia（旧 `numChannels`→`channels`、16-bit 默认、旧 WAV 字节 `length` 按采样率/声道估算 `duration`）。
2. **媒体纯函数 `mediaModel.ts`**
   - `computeMediaChecksum`（16 位十六进制内容摘要）、`parseWavMetadata`（16/24-bit PCM）、`createSourceMediaEntry`。
   - `allocateSourceMediaId`（安全 ID/确定性前缀/冲突 checksum 区分）、`findSourceMediaByChecksum`。
   - `normalizeSourceMediaEntry/Table`（兼容 v1–v10 media 条目）、`collectReferencedMediaIds`、`collectUnreferencedSourceMedia`、`pruneUnreferencedMedia`（含采样器引用）。
3. **运行时媒体登记与查重策略**
   - `attachBufferToClip` 返回 `{ mediaId, reused }`：相同内容 checksum 命中已有媒体则复用同一 `mediaId`，否则分配稳定 `mediaId`；写入 `project.media` 并把缓冲按 mediaId 缓存到 engine；导入相同内容通知“复用已有媒体 <id>”。
   - 导入音频/录音（`TransportBar`）/MIDI 渲染音频轨/拖动媒体/粘贴/裁剪/删除选区重链等路径登记或刷新 SourceMedia；`relinkMissingMedia` 保持 mediaId 不变并更新替换后的元数据/checksum。
   - `buildPersistencePayload` 使用 `project.media` 的稳定 ID、真实 AudioBuffer 元数据与 WAV checksum；保存继续先写媒体后原子写 `project.json`。
   - 未引用媒体策略：保存时 `project.json` 只保留被引用 SourceMedia；不静默删除磁盘旧 `media/*.wav`（避免误删数据）；缺失媒体保存保留占位元数据。
   - 修复 R1-B 回归：`AudioEngine.clearBuffers()` 在加载/恢复工程时清空旧媒体缓存，避免旧会话缓存把已缺磁盘媒体误判为可用（E2E-27 恢复通过）。
4. **测试与 E2E**
   - `mediaModel.test.ts` 3→7 项（checksum/WAV 元数据/ID 分配/查重/旧条目规范化/未引用清理含 sampler）；`schema.test.ts` 新增 v11 元数据/清理/缺失占位往返；`schemaHistory.test.ts` 扩为 v1–v11 fixture 矩阵并覆盖 v11 checksum 往返（12 项）；`automationState.test.ts` 与全部 E2E 保存版本断言升级 11。
   - 新增 E2E-35：复制同内容 WAV 为 dup-a/dup-b 先后导入 → 通知“复用已有媒体” → 保存断言 v11/单一 media 条目完整元数据/两 clip 同 mediaId/磁盘单一可解析 WAV → 撤销/重做保存引用稳定 → 清空全部片段后保存 `media={}` 且磁盘旧文件保留。
   - E2E 总数 34→35（9 smoke + 25 golden WAV + 1 性能基线）。

## 验证结果（2026-12-22）

- `pnpm verify`：通过（`EXIT=0`）
  - `pnpm typecheck`：通过
  - `pnpm test`：**114 个测试文件 / 504 项通过**
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **46.79%**（25261/53981）、Branches **77.64%**（6241/8038）、Functions **62.73%**（1283/2045）、Lines **46.79%**（25261/53981）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **35 项全部通过**（9 smoke + 25 golden WAV + 1 性能基线）
- `pnpm audit:capabilities`：**174 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 203（174+29）**（本阶段无新增命令）。

## 边界 / 后续

- 不提供跨工程全局媒体库（R1 明确首切片仅本次工程内容/ID 基础查重）；物理旧媒体文件清理入口待后续媒体管理功能。
- 独立插件/原生引擎/真实硬件人工验收仍按既有清单留待相关阶段；R1 工程/媒体模型切片 A/B/C/D 全部完成。
