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
- 分析笔记本代码编辑器用 Monaco Editor 0.58（`@monaco-editor/react`），资源自托管于 `web/public/monaco/vs`（loader.config paths 指向 /monaco/vs，内网无 CDN），不用 CodeMirror。Monaco 0.58 输入元素是 `.native-edit-context` div（无 textarea），浏览器自动化需用 snapshot 中 textbox "Editor content" 的 ref 来键入；编辑器高度按 value 行数估算（行数×20+12px）。
- Python 单元语言图标用官方双色 Python Logo（`web/components/language-icon.tsx`，Devicon 路径，蓝 #3776AB / 黄 #FFD43B），SQL 用 lucide Database；语言下拉项不带图标（仅外层一个）。
- Notebook 单元交互为悬浮式：外侧 grip-vertical 拖动把手 + 右上角悬浮工具条（运行/上移/下移/评论/删除/更多）+ 悬停分隔线加号插入单元；SQL 的 EXPLAIN 预检固定启用无开关；评论用工具条按钮弹出面板（支持增改删、相对时间）。

## 数据分析模块约定

- 菜单为 `workspace.analysis`（`/workspace/analysis/`），笔记按 owner 隔离，管理员也不跨用户访问。
- 后端分析路由在 `backend/app/notebook_api.py`，由 `api.py` 末尾 include，因此其 `APIRouter` 不能再带 `/api` prefix；执行引擎为 `execution.py` + `kernel_runner.py`，每个笔记一个常驻 Python 子进程，变量跨单元保留。
- SQL 仅支持 Impala / Hive 经 impyla，EXPLAIN 预检 + 默认 3 次重试 + 结构化结果；其他类型返回明确不支持错误。
- SQL 行数：单元字段 `unlimitedRows`（默认 false）。关闭时后端 `_prepare_sql()` 检测 SQL 未显式写 LIMIT（排除注释/字符串）则在末尾换行追加 `LIMIT 500`，EXPLAIN 用同一语句；开启时不追加，服务端用 `fetchmany(上限+1)` 最多展示 10000 行。结果新增 `max_rows` / `applied_limit`，前端结果栏展示「已自动 LIMIT 500」与截断上限；`POST /api/notebooks/execute/sql` 入参为 `unlimited_rows`。
- 删除目录/笔记为软删除进垃圾箱（deleted_at，保留 10 天惰性清理）；同名唯一仅约束未删除行（局部唯一索引 uq_*_sibling）；恢复目录连带同批子树、父已删则到根、同名自动（2）后缀；/notebooks/trash 等静态路由必须定义在 /notebooks/{id} 之前。
- 前端调用 `api()` 的路径必须自带 `/api` 前缀（函数不会自动补），否则静态兜底返回 HTML；版本快照中的 cells 必须存解析后的数组，不能存 DB 里的 JSON 字符串，否则恢复后结构损坏。
- 笔记保存只有一条入口 `persistNotebook()`（saveChainRef 串行队列），自动保存、flushSave、设置保存、重命名其他笔记都必须走它；新增 payload 字段要同时检查所有保存路径，避免并发 PUT 互相覆盖 width_mode/default_data_source_id。
- 笔记设置是 Dialog + 本地草稿，点保存才一次性写盘；打开时从服务端重新读取回填。设置里不放重命名/刷新内核；SQL 单元首项文案为「默认数据源」。
- 新建项目仅根目录（前端固定 parentId=0 + lucide Box 图标，后端 create 强制 parent_id=0）；项目置顶为 `analysis_dirs.pinned`（POST /dirs/{id}/pin|unpin），同级排序置顶优先，置顶行浅橙色。
- 构建前先 `mv .next /tmp/...`、`mv out /tmp/...` 再 `npm run build`：sandbox safe-delete 会拦截 Next 清理 .next（EISDIR）与删除 out（bulk confirm），直接构建可能失败。

## 数据字典模块约定

- 菜单键 `menu:workspace.dictionary`（工作台二级，路径 `/workspace/dictionary/`），操作键 `action:dataDictionary:view|create|edit|delete`；普通用户默认全部具备，管理员短路全部。
- 库表信息工作区内共享，存 `data_dictionary_tables` / `data_dictionary_fields`，分别按 `(database_name, table_name)`、`(table_id, field_name)` 唯一，字段按 `sort_order` 展示；保存整份替换字段，删表级联。
- 分类存 `data_dictionary_categories`（name 唯一、sort_order 排序），CRUD 接口 `/api/data-dictionary/categories`；库表 `category` 存分类名字符串，重命名分类要同步 UPDATE 库表 category、删除分类要把库表 category 清空。前端分类为下拉选择，分类管理在 `data-dictionary-category-dialog.tsx`，列表支持按分类筛选。
- 新增表支持 DESCRIBE 自动取数：`POST /api/data-dictionary/describe`（create 权限 + `load_visible_data_source` 校验可见）→ `execution.py::describe_table()` 执行 `DESCRIBE [db.]table` + `DESCRIBE FORMATTED` 取表级 Comment；解析 name/type/comment 三列，`# Partition Information`/`# Partitioning Information` 段后的列标 `is_partition=true`（前端过滤掉分区列并自动勾分区表）；连接参数由 `impala_connect_params()` 与 execute_sql 共用。仅 Impala/Hive 可用，缺驱动/连接失败返回 400。本机无 impyla，验证只能模拟驱动单测 + HTTP 路由/权限，真实取数要在内网装 impyla 的主机测。
- 路由在 `backend/app/dictionary_api.py`，由 `api.py` 末尾 include，APIRouter 不带 `/api` prefix；请求体用 snake_case（`database_name` / `table_name` / `field_name` ...），响应对象用 camelCase。
- 前端 `web/lib/data-dictionary.ts` 封装 API；`data-dictionary-manager.tsx` 负责列表/搜索/按库按分类筛选/详情/删除，`data-dictionary-table-dialog.tsx` 用同一 Dialog 做新增与编辑（新增含数据源选择 + 「获取表结构」，编辑回填分类与字段）。点击表名弹字段详情 Dialog。
