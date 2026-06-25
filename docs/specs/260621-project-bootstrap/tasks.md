# 实施计划

- [x] 1. 顶层文件（pyproject.toml / .gitignore / .env.example / README.md / start-backend.*）
  - _需求：需求 1、2、3_

- [x] 2. 后端包（backend/api/{config,routes,schemas,app.py} + main.py）
  - _需求：需求 1、3_

- [x] 3. 前端骨架（web/src + index.html + vite 配置）
  - _需求：需求 2、3_

- [x] 4. 后端烟雾测试（uv sync + 启动 + curl 四个端点）
  - _需求：需求 1_

- [x] 5. 前端类型检查 + 构建（tsc -b + vite build）
  - _需求：需求 2_

> L1 阶段项目后被 L2 重构（FastAPI 删除，改 Electron），详见 [260622-electron-arrange-detail](260622-electron-arrange-detail/) 的 design.md。
