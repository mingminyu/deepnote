# Deepnote 工作台

面向个人的数据分析与数据建模工作台。前端为 Next.js 14 静态导出，后端为 FastAPI + SQLite，仅支持账号密码登录（初始账号 `admin` / `admin`）。

各模块的功能设计与实施状态见 [产品功能设计文档](docs/产品功能设计文档.md)。功能新增或调整时须同步更新该文档。

## 技术栈

- 前端：Next.js 14 App Router（静态导出）、React 18、Auth.js v4 客户端 API 形态、shadcn/ui + Radix UI、Tailwind CSS、TanStack Table、Recharts、CodeMirror、lucide-react、sonner
- 后端：FastAPI、Uvicorn、PBKDF2 密码哈希、HMAC 会话令牌
- 数据库：SQLite

## 快速启动

仓库根目录分为三个部分：`web/` 是前端工程，`backend/` 是 FastAPI 服务，`shared/catalog.json` 是前后端共用的菜单与权限唯一数据源。

### 方式一：单端口运行（推荐）

```bash
cd web
npm install
npm run build
cd ..
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
PYTHONPATH=backend backend/.venv/bin/python backend/run.py
```

打开 <http://localhost:8000>。FastAPI 同时提供 `/api/*` 和 `web/out` 中的前端静态文件。

### 方式二：前后端分离开发

```bash
# 终端 1：FastAPI（仓库根目录执行）
PYTHONPATH=backend backend/.venv/bin/python backend/run.py

# 终端 2：Next.js（web/ 目录执行，/api/* 由 next.config.mjs 代理到 8000）
cd web && npm run dev
```

打开 <http://localhost:3000>。

如需修改密钥或数据库位置，参考 `backend/.env.example` 与 `web/.env.example` 设置环境变量。`DEEPNOTE_SECRET` 请在生产环境替换为随机字符串；改动后原有会话令牌与已加密密码将失效。

## 已实现功能

1. 登录页：仅账号 + 密码，支持密码显示切换，无第三方 OAuth。
2. `sidebar-07` 风格侧边栏：可折叠为图标、顶部面包屑、底部用户菜单；一级菜单带图标、二级菜单无图标，最多两级。菜单按当前用户权限动态过滤。
3. 系统管理 → 用户管理：
   - 新增/编辑用户；账号、姓名、密码必填，部门选填，角色默认「普通用户」，状态可开关。
   - 管理员可通过眼睛图标查看原始密码；普通用户看不到该入口，后端也会拒绝请求。原始密码在库中以 Fernet 加密保存，不是明文。
   - 搜索用户名/账号/部门、按创建时间排序、按状态筛选、分页、CSV 导出（均按操作权限控制）。
   - 表格采用 TanStack Table，样式参考 coss.com origin 的复杂表格（选择框、状态徽标、行悬停、操作列）。
4. 数据源 → 连接管理：
   - 定义 Impala / Hive 数据库连接：类型图标、HOST、端口、用户名、密码，以及逐条添加的其他 key-value 参数。
   - 密码加密存储，列表与详情接口不返回明文；仅 `action:dataSources:view-password` 可通过独立接口查看。
   - 支持搜索、类型筛选、编辑、复制（含密码与全部参数，自动生成「副本」名称）与删除；连接使用稳定 ID，供任务跑批数据源与 Notebook SQL 单元（单元格可独立覆盖、默认继承 Notebook）后续引用。
   - 可启用 / 禁用连接：弹窗和列表均可切换，禁用连接不再出现在 `/api/data-sources/options` 中，但仍保留在管理列表。
5. 系统管理 → 角色权限（3.6 确认的全部增强）：
   - **父子联动**：勾选一级菜单自动全选其下二级；取消一级则二级一并失效。
   - **操作级权限**：查看/新增/编辑/删除/导出/查看密码等按钮级控制，可实现「进得了页面但改不了数据」。
   - **角色模板**：权限组合保存为角色，用户归属角色后批量生效；用户仍可单独覆盖部分权限，界面以「覆盖」标记并显示「重置为角色默认」。管理员始终拥有全部权限且不可修改。

## 权限模型

有效权限 = 角色默认权限 + 用户个人覆盖（`grant` / `deny`）。管理员角色短路为全部权限。权限 key 形如 `menu:system.users`、`action:users:create`，菜单与操作目录统一维护在 `shared/catalog.json`，前后端共用。

后端在写接口上校验操作权限（`require(...)` 依赖），前端按权限隐藏菜单与按钮，两层同时生效。

## 目录结构

```
web/                  前端工程（Next.js 14 静态导出）
  app/                Next.js 页面（含 (dashboard) 路由组）
  components/         侧边栏、表格、弹窗、权限编辑器等
  lib/                API 客户端、会话层、共享目录类型
  out/                静态导出产物（npm run build 生成）
backend/              FastAPI 服务
  app/                db / auth / catalog / api / main
  data/               SQLite 数据库（运行时生成）
  run.py              uvicorn 启动脚本
shared/catalog.json   菜单与权限唯一数据源（前后端共用）
docs/                 产品功能设计文档
```

## 关于 Auth.js v4

由于要求静态导出，Next.js 没有服务端 API 路由承载 Auth.js handler。因此保留 Auth.js v4 客户端的使用形态（`SessionProvider` / `useSession` / `signIn` / `signOut` / `getSession`，并复用其 `Session` 类型），会话实体由 FastAPI 签发的 HMAC 令牌承担，存放在 localStorage 并通过 `Authorization: Bearer` 传递。
