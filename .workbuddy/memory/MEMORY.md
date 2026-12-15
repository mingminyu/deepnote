# Deepnote 项目长期约定

## 项目结构（2026-12-15 重构后）

- 仓库根目录只有 `web/`（前端工程，含全部配置与构建产物）、`backend/`（FastAPI 服务与 SQLite 数据）、`shared/catalog.json`（前后端共用契约）、`docs/`（产品文档）、`.workbuddy/`（项目记忆）。
- 前端从 `web/` 执行 npm 命令；后端从根目录以 `PYTHONPATH=backend backend/.venv/bin/python backend/run.py` 启动，托管 `web/out`。
- `web/tsconfig.json` 用 `@/shared/* -> ../shared/*` 别名引用根目录 catalog；后端 `backend/app/catalog.py` 用 `parents[2]` 读取同一文件。

## 产品文档强制同步

- `docs/产品功能设计文档.md` 是本项目的功能范围与设计权威文档。后续任何功能优化或新增功能，都必须在同一次变更中同步更新该文档，不允许只改代码不改文档。
- 更新时按需同步：信息架构表、模块功能设计、权限体系与矩阵、数据与接口清单、实施状态与路线图；影响搭建方式时还要更新附录 A（依赖/配置/目录/DDL/API 契约/环境变量/启动验收）。
- 代码与文档冲突时以代码为事实来源并立即回写文档；演示模块转正式时必须把状态从「演示」改为「已实现」。
- 文档需始终保持「新项目可照此重建」的完整度：精确依赖版本、配置要点、完整 catalog.json、数据库 DDL、API 契约与验收清单都要与真实代码一致。

## 技术约束

- Next.js 14 静态导出（无 Next API 路由）+ FastAPI 单端口托管静态文件与 `/api/*`；`shared/catalog.json` 是菜单与权限唯一数据源。
- 登录密码 PBKDF2 210000 轮；用户原始密码与数据库连接密码用 Fernet 加密，密钥由 `DEEPNOTE_SECRET` 派生；HMAC 令牌有效期 24 小时，前端存 `deepnote.token`。
- 权限 = 角色默认 + 个人 grant − 个人 deny；管理员短路为全部权限；前端 `PermissionGate`/`can()` 与后端 `require()` 双层校验。
- 给 `data_sources` 等已有表新增字段时必须在 `init_db()` 写旧库迁移（`PRAGMA table_info` 检测 + `ALTER TABLE ADD COLUMN`），保证用户已有数据不丢。

## UI 约定

- 数据库图标为纯品牌 SVG，列表 20px、下拉 16px；数据库类型下拉带图标与选中勾（`web/components/data-source-type-select.tsx`）。
- 布尔状态（如连接启用开关）：表格列有编辑权限时用 Radix Switch 直接切换，无权限时只读展示 Badge；禁用行整体淡化并排在启用项之后。
- 中文文案；表格用 TanStack Table；表单放 Dialog；反馈用 sonner toast；演示模块统一用 `ModulePage`。
