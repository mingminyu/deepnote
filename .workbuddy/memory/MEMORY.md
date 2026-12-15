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
- 给 `data_sources` 等已有表新增字段时必须在 `init_db()` 写旧库迁移（`PRAGMA table_info` 检测 + `ALTER TABLE ADD COLUMN`），保证用户已有数据不丢。SQLite 无法 ALTER CHECK/UNIQUE 约束，需改约束时检测旧表定义并重建表原样搬数据。新增依赖新列的索引必须在迁移完成后再建，否则旧库 executescript 会失败。
- FastAPI 路由匹配按定义顺序：静态路径（如 `/data-sources/shareable-users`）必须定义在动态路径（`/data-sources/{id}`）之前，否则被 int 参数抢先匹配报 422。

## 数据库连接归属与授权

- 连接归属创建者：`data_sources.owner_id` + `(owner_id, name)` 唯一（不同用户可同名）；`data_source_shares(data_source_id,user_id)` 记录授权。管理员可见并管理全部；普通用户只看自己的 + 被授权的，且仅能使用（options 返回）。编辑/启停/删除/查看密码/管理授权仅限创建者或管理员；复制对所有可见连接开放但副本归当前用户；不可见连接一律 404。
- 授权用 `action:dataSources:share` 权限（普通用户默认有）；授权弹窗 `web/components/data-source-share-dialog.tsx`，只列出活跃普通用户（排除管理员），全量替换授权集；创建者自身不写授权表。
- 删除用户时其名下连接逐条转给执行删除的管理员，同名用「副本」后缀避开唯一约束，并清理授权记录。

## UI 约定

- 数据库图标为纯品牌 SVG，列表 20px、下拉 16px；数据库类型下拉带图标与选中勾（`web/components/data-source-type-select.tsx`）。
- 布尔状态（如连接启用开关）：表格列有编辑权限时用 Radix Switch 直接切换，无权限时只读展示 Badge；禁用行整体淡化并排在启用项之后。
- 连接列表有「归属」列：自己创建的显示绿色「我创建的」Badge，他人授权的显示「创建者姓名 + 共享给我」；操作菜单按 canManage 控制，被授权用户只显示「复制为我的连接」。
- 中文文案；表格用 TanStack Table；表单放 Dialog；反馈用 sonner toast；演示模块统一用 `ModulePage`。

## 数据分析模块约定

- 菜单为 `workspace.analysis`（`/workspace/analysis/`），笔记按 owner 隔离，管理员也不跨用户访问。
- 后端分析路由在 `backend/app/notebook_api.py`，由 `api.py` 末尾 include，因此其 `APIRouter` 不能再带 `/api` prefix；执行引擎为 `execution.py` + `kernel_runner.py`，每个笔记一个常驻 Python 子进程，变量跨单元保留。
- SQL 仅支持 Impala / Hive 经 impyla，EXPLAIN 预检 + 默认 3 次重试 + 结构化结果；其他类型返回明确不支持错误。
- 前端调用 `api()` 的路径必须自带 `/api` 前缀（函数不会自动补），否则静态兜底返回 HTML；版本快照中的 cells 必须存解析后的数组，不能存 DB 里的 JSON 字符串，否则恢复后结构损坏。
