# 技术设计

## 架构

- 后端：FastAPI + Uvicorn + Pydantic
- 前端：React 18 + Vite + TypeScript
- 包管理：Python 用 `uv`；前端用 `pnpm`
- 目录布局完全对齐 ontology 项目

## 目录

```
mondo/
  backend/
    api/
      config/        # settings.py（Pydantic Settings）
      routes/        # hello.py / health.py
      schemas/       # 请求 / 响应模型
      app.py         # FastAPI 实例 + router 挂载
    main.py          # uvicorn 入口
  web/
    src/
      App.tsx
      main.tsx
      index.html
  pyproject.toml
  pnpm-lock.yaml
  package.json
  start-backend.{sh,ps1}
```

## API

| 方法 | 路径 | 响应 |
|------|------|------|
| GET  | `/api/v1/hello` | `{ message: "Hello from mondo" }` |
| GET  | `/api/v1/health` | `{ status: "ok" }` |

## 启动

- 后端：`uv run uvicorn backend.main:app --reload`（或 `start-backend.ps1`）
- 前端：`cd web && pnpm dev`
