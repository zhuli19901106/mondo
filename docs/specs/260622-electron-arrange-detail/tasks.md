# 实施计划

- [x] 1. 清理 L1 产物（backend/ / pyproject.toml / uv.lock / start-backend.* / .env.example / web/）
  - _需求：L1 重构_

- [x] 2. Electron + Vite + React + TS 骨架（package.json / electron.vite.config / tsconfig）
  - _需求：需求 1_

- [x] 3. main + preload + dialog/fs IPC
  - _需求：需求 1_

- [x] 4. 渲染端 src/ 骨架（App.tsx / main.tsx / index.html / 样式）
  - _需求：需求 2、3_

- [x] 5. AudioEngine + Clip / Track / Project 数据模型
  - _需求：需求 4_

- [x] 6. projectStore（Zustand）+ 初始 UI 状态字段
  - _需求：需求 2、3_

- [x] 7. TransportBar / TimelineRuler / Playhead / TrackLane / MediaBrowser
  - _需求：需求 2、5、6_

- [x] 8. ArrangeView + DetailView 布局
  - _需求：需求 2、3_

- [x] 9. LevelMeter（AnalyserNode + Canvas）
  - _需求：需求 4_

- [x] 10. 验证（typecheck + build + dev 启动）
  - _需求：所有_
