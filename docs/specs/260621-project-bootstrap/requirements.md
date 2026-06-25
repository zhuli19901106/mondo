# 需求文档

## 简介

mondo 项目基础结构初始化：FastAPI 后端 + React/Vite 前端，参照 ontology 项目目录布局；只暴露 `hello` 和 `health` 两个端点，不引入 CI/CD / Docker。

## 需求

### 需求 1 - 后端 hello / health

**用户故事：** 作为开发者，我希望后端提供最简的 hello 和 health 端点，以便验证服务能跑起来。

#### 验收标准

1. 启动 FastAPI 服务后，`GET /api/v1/hello` 返回包含 `message` 字段的 JSON。
2. `GET /api/v1/health` 返回 `status: ok`。
3. 所有响应走 `backend/api/routes` 下的 router 拆分布局，不直接在 `main.py` 写路由。
4. 端点的请求 / 响应类型用 Pydantic schema 显式声明。

### 需求 2 - 前端骨架可编译

**用户故事：** 作为开发者，我希望前端 React/Vite 骨架能通过 `tsc -b` 类型检查并产出 dist。

#### 验收标准

1. `pnpm install` 完成后 `tsc -b` 无错误。
2. `pnpm build` 产出 `web/dist/`。
3. 入口能正常渲染「Hello from mondo」字样。
4. 前端目录布局与 ontology `web/` 一致：`src/{App.tsx, main.tsx, ...}`。

### 需求 3 - 与 ontology 目录结构一致

**用户故事：** 作为开发者，我希望后端 / 前端目录布局和 ontology 完全一致，以便后期可以快速迁移代码。

#### 验收标准

1. 后端采用 `backend/api/{routes,schemas,config}` 三层布局。
2. 顶层有 `pyproject.toml`、`.env.example`、`.gitignore`、`README.md`。
3. 启动脚本 `start-backend.{sh,ps1}` 能拉起服务。

## 范围外

- CI/CD 配置（GitHub Actions / Jenkins 等）
- Docker / docker-compose
- 任何业务路由、数据库、鉴权
