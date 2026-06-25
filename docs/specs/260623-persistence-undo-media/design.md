# 技术设计

## 持久化目录

```
MyProject/
  .mondo-project/
    project.json
    media/
      a1b2.wav
      c3d4.wav
```

`project.json` 结构：

```json
{
  "schemaVersion": 1,
  "name": "MyProject",
  "bpm": 120,
  "tracks": [
    {
      "id": "trk-1",
      "name": "Drums",
      "gain": 1.0,
      "pan": 0.0,
      "muted": false,
      "soloed": false,
      "clips": [
        {
          "id": "clip-1",
          "name": "kick.wav",
          "startTime": 0.0,
          "duration": 4.0,
          "offset": 0.0,
          "mediaId": "a1b2"
        }
      ]
    }
  ],
  "media": [
    { "id": "a1b2", "name": "kick.wav", "wavBase64": "UklGRiQ..." }
  ]
}
```

## 模块划分

| 文件 | 职责 |
|---|---|
| `src/project/schema.ts` | `PersistedProject` 类型 + `toPersisted / fromPersisted` |
| `electron/main/index.ts` | `project:save / project:load / fs:listMedia / dialog:pickProjectDirectory` IPC + 应用菜单 |
| `electron/preload/index.ts` | 暴露 `saveProject / loadProject / listMedia / pickProjectDirectory / setTitle / onMenuAction` |
| `src/api/mondoApi.ts` | 共享 `MondoApi` 类型 |
| `src/state/projectStore.ts` | undo/redo + 持久化 + 脏状态 |
| `src/state/reactivity.ts` | `setReactive(bool)`，让 undo/redo 时跳过 engine 实时刷新 |
| `src/state/undo.ts` | 命令模式参考实现（最终逻辑 inline 进 store） |
| `src/global.d.ts` | `Window.mondo` 全局声明 |

## Undo 命令模式

```ts
type Commit<T> = { label: string; invert: () => T; apply: () => T };
```

- 每个 mutator（`addTrack / removeTrack / moveClip / splitAt / renameTrack / ...`）生成 commit pair
- 同 label + 在 `UNDO_COALESCE_MS` 窗口内 → 替换 last commit 的 invert 函数（合并）
- `undo()` 弹 `past`，调 invert，调 `applyLiveTrackChanges` 让 AudioEngine 同步
- 历史超过 `UNDO_MAX_ENTRIES` → 弹出最早一条

## 实时音频同步

- `AudioEngine.applyLiveTrackChanges(tracks)` 遍历 tracks，对每个 track 重设 gain / panner / mute / solo
- 在 `projectStore` mutator 末尾调用，由 `reactivity.ts` 控制（undo/redo 时跳过）

## 交叉引用

- L2 基础架构见 [260622-electron-arrange-detail](260622-electron-arrange-detail/)
- 后续 L4 见 [260624-single-file-editor](260624-single-file-editor/)
