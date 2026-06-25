# 实施计划

- [x] 1. schema.ts（PersistedProject + toPersisted / fromPersisted）
  - _需求：需求 2_

- [x] 2. 共享类型 src/api/mondoApi.ts + src/global.d.ts
  - _需求：需求 1、6_

- [x] 3. main 进程 IPC：dialog / fs / project / menu
  - _需求：需求 1、6_

- [x] 4. preload：白名单 API 暴露
  - _需求：需求 1、6_

- [x] 5. AudioEngine.applyLiveTrackChanges + StereoPannerNode + trackNodes
  - _需求：需求 4_

- [x] 6. projectStore：undo/redo + 脏状态 + recentProjects
  - _需求：需求 3、5_

- [x] 7. 持久化动作：saveProject / loadProject / newProject
  - _需求：需求 1、5_

- [x] 8. TitleBar + 应用菜单 + 路由菜单事件
  - _需求：需求 6_

- [x] 9. 自动保存（30s timer）+ beforeunload 脏检查
  - _需求：需求 5_

- [x] 10. MediaBrowser：Browse Folder + 列表 + 双击 / 拖拽
  - _需求：需求 7_

- [x] 11. 样式 / 网格布局调整
  - _需求：需求 6_

- [x] 12. 验证：typecheck + build + dev 烟雾（save/load + undo 几个动作）
  - _需求：所有_
