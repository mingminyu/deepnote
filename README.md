# Deepnote 工作台

面向个人的数据分析工作台。前端为 Next.js 14 静态导出，后端为 FastAPI + SQLite，仅支持账号密码登录（初始账号 `admin` / `admin`）。

各模块的功能设计与实施状态见 [产品功能设计文档](docs/产品功能设计文档.md)。功能新增或调整时须同步更新该文档。

## 技术栈

- 前端：Next.js 14 App Router（静态导出）、React 18、Auth.js v4 客户端 API 形态、shadcn/ui + Radix UI、Tailwind CSS、TanStack Table、Recharts、Monaco Editor、lucide-react、sonner
- 后端：FastAPI、Uvicorn、PBKDF2 密码哈希、HMAC 会话令牌
- 数据库：SQLite

## 快速启动

仓库根目录分为三个部分：`web/` 是前端工程，`backend/` 是 FastAPI 服务，`shared/catalog.json` 是前后端共用的菜单与权限唯一数据源。

### 方式〇：一键脚本（推荐）

```bash
# macOS / Linux：双击或命令行执行
./start.sh

# Windows：双击 start.bat（或 cmd 中执行）
start.bat
```

脚本会自动完成：创建并激活 `backend/.venv`、安装后端依赖、前端未构建或设置 `REBUILD=1` 时执行 `npm install && npm run build`、启动单端口服务（默认 8000）并在就绪后自动打开浏览器。自定义端口：`PORT=9000 ./start.sh` / `set PORT=9000` 后执行 `start.bat`。

依赖：Node.js 18+ 与 Python 3.10+。以下命令均以仓库根目录为当前目录执行；Windows 请在 Git Bash 中运行（路径写法与本手册一致），macOS / Linux 可直接运行。若 `pip` 直连 PyPI 超时，可加 `-i https://mirrors.aliyun.com/pypi/simple/` 使用镜像源。

### 一次性安装依赖

```bash
# 前端依赖
cd web && npm install && cd ..

# 后端虚拟环境（Windows 下 python 命令；macOS/Linux 用 python3）
python -m venv backend/.venv
# Windows:
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
# macOS/Linux:
# backend/.venv/bin/pip install -r backend/requirements.txt
```

### 方式一：单端口运行（推荐）

```bash
# 1. 构建前端静态产物到 web/out（改动前端代码后需重新执行）
cd web && npm run build && cd ..

# 2. 启动服务（仓库根目录执行，Ctrl+C 停止）
# Windows:
PYTHONPATH=backend backend/.venv/Scripts/python.exe backend/run.py
# macOS/Linux:
# PYTHONPATH=backend backend/.venv/bin/python backend/run.py
```

打开 <http://localhost:8000>，用 `admin` / `admin` 登录。FastAPI 同时提供 `/api/*` 和 `web/out` 中的前端静态文件。验证：`curl -I http://localhost:8000/` 应返回 `200 OK`；接口文档在 <http://localhost:8000/docs>。

> 若构建时 Next.js 报 `.next` / `out` 清理失败（沙箱或文件占用），可先把这两个目录移走再 `npm run build`。

### 方式二：前后端分离开发

```bash
# 终端 1：FastAPI（仓库根目录执行）
PYTHONPATH=backend backend/.venv/Scripts/python.exe backend/run.py

# 终端 2：Next.js（web/ 目录执行，/api/* 由 next.config.mjs 代理到 8000）
cd web && npm run dev
```

打开 <http://localhost:3000>。

### 方式三：内网环境部署（无 npm 安装）

内网机器不能访问 npm registry、不能执行 `npm install` / `npm run build` 时，在有网络的构建机完成前端构建，只把 `web/out/` 与源码复制到内网；后端 Python 依赖通过内网 PyPI 镜像或本地 wheelhouse 安装。现有方式一、方式二保持不变，完整步骤见 [内网环境部署](docs/内网环境部署.md)。

如需修改密钥或数据库位置，参考 `backend/.env.example` 与 `web/.env.example` 设置环境变量。`DEEPNOTE_SECRET` 请在生产环境替换为随机字符串；改动后原有会话令牌与已加密密码将失效。

## 已实现功能

1. 登录页：仅账号 + 密码，支持密码显示切换，无第三方 OAuth。
2. `sidebar-07` 风格侧边栏：可折叠为图标、顶部面包屑、底部用户菜单；一级菜单带图标、二级菜单无图标，最多两级，一级菜单采用手风琴互斥展开。菜单按当前用户权限动态过滤。
3. 系统管理 → 用户管理：
   - 新增/编辑用户；账号、姓名、密码必填，部门选填，角色默认「普通用户」，状态可开关。
   - 管理员可通过眼睛图标查看原始密码；普通用户看不到该入口，后端也会拒绝请求。原始密码在库中以 Fernet 加密保存，不是明文。
   - 搜索用户名/账号/部门、按创建时间排序、按状态筛选、分页、CSV 导出（均按操作权限控制）。
   - 表格采用 TanStack Table，样式参考 coss.com origin 的复杂表格（选择框、状态徽标、行悬停、操作列）。
4. 数据源 → 连接管理：
   - 定义 Doris / Hive / Impala / MySQL / Redis 数据库连接（按字母序排列）：类型图标、HOST、端口、用户名、密码，以及逐条添加的其他 key-value 参数。
   - 密码加密存储，列表与详情接口不返回明文；仅创建者 / 管理员且有 `action:dataSources:view-password` 可通过独立接口查看。
   - 连接归属创建者：普通用户只看得到自己的和他人授权的连接，管理员可见全部；创建者可在「授权用户」弹窗中把连接分享给其他用户，被授权者只能使用（出现在 options 中），不能编辑 / 删除 / 查看密码 / 再授权。
   - 支持搜索、类型筛选、编辑、复制（含密码与全部参数，副本归当前用户并自动生成「副本」名称）与删除；连接使用稳定 ID，数据分析的 SQL 单元已可直接选用，任务跑批数据源绑定后续接入。
   - 可启用 / 禁用连接：弹窗和列表均可切换，禁用连接不再出现在 `/api/data-sources/options` 中，但仍保留在管理列表。
5. 系统管理 → 角色权限（3.6 确认的全部增强）：
   - **父子联动**：勾选一级菜单自动全选其下二级；取消一级则二级一并失效。
   - **操作级权限**：查看/新增/编辑/删除/导出/查看密码等按钮级控制，可实现「进得了页面但改不了数据」。
   - **角色模板**：权限组合保存为角色，用户归属角色后批量生效；用户仍可单独覆盖部分权限，界面以「覆盖」标记并显示「重置为角色默认」。管理员始终拥有全部权限且不可修改。
6. 工作台 → 数据分析（Notebook 式分析工作区）：
   - 项目侧栏：新建项目仅在根目录（lucide `Box` 图标），项目与 `.dn` 笔记支持重命名、拖拽移动、删除、归档（归档只读、仅可运行，解除归档恢复编辑）、置顶（浅橙色高亮）、名称搜索、整栏折叠与拖拽调宽；顶部面包屑各段可导航。
   - 多标签页：打开的笔记以标签形式展示，支持固定与「关闭 / 关闭左侧 / 关闭右侧 / 关闭其他」，固定标签不会被任何关闭操作影响；标签（含固定状态）本地持久化，刷新后恢复。
   - 侧栏操作：悬浮区仅一个「更多」按钮，项目（新建笔记 / 置顶 / 重命名 / 归档 / 删除）与笔记（重命名 / 复制 / 删除）的全部操作收进该菜单，删除项以分隔符置于底部并标红；归档项目统一收纳到可折叠的「已归档项目」分组；笔记可复制为同项目副本并自动打开。
   - 单元编辑：Python / SQL 随时切换，Monaco 语法高亮与代码折叠，单元插入 / 删除 / 上下移动，支持 `Ctrl+Enter`（Mac 为 `⌘+Enter`）运行；悬浮工具条运行按钮后附绿色 AI 助手入口（占位提示）。运行中按钮变红色停止方块，可中止当前单元（会话变量保留），单元格不设执行超时；后续运行请求自动排队显示沙漏，前一个结束后依次执行。
   - Python：每个笔记一个常驻内核会话，变量跨单元保留、末尾表达式回显，解释器在笔记设置中选择并持久保存。SQL：选用已启用的 Impala / Hive 连接，EXPLAIN 预检 → 失败重试 3 次 → 结构化结果表（TanStack Table + dnd kit：列头拖拽排序、列操作菜单升序 / 降序 / 筛选 / 隐藏、每页 10–100 行分页、行首 Scan 图标点击弹窗看整行）；筛选只对所选列生效——字符串列按「值 + 计数」勾选、数值列按最小值 / 最大值区间，隐藏列在工具栏保留标签、双击恢复显示，其他类型返回明确不支持提示。
   - 版本快照（版本号自动递增、恢复前自动备份、可删除）、空闲 1 秒自动保存（标题行显示「更新时间」，不再显示保存图标或「已保存」文字）、单元级评论；笔记设置以 Dialog 展示，支持 Python 解释器、内容宽度三档（默认 / 较宽 / 全宽）、字体大小与默认数据源（SQL 单元首项「默认数据源」在未单独选择时回退使用），保存后可反复打开校验。
   - 笔记分享权限：四档递进「可阅读 < 可编辑 < 可复制 < 可删除」，所有者恒为最高档并可授权其他用户；接收方在侧栏「共享给我」分组查看被授权笔记，所有可见级别均可评论与运行；仅「可阅读」时标题行显示「仅阅读」、单元内不重复显示只读提示，编辑器与保存 / 版本等按钮按权限锁定；等级不足者可在侧栏「更多」菜单申请编辑 / 复制权限，所有者在授权弹窗中通过或驳回；授权记录存于 `analysis_notebook_shares`，申请存于 `analysis_notebook_permission_requests`，写接口服务端二次校验。
   - AI 交互窗口（占位）：固定在笔记内容区底部（单元列表独立滚动、窗口不动）；左下「+」菜单含添加组（文件 / 目标 / 计划）与指令组（压缩 / 权限 / 模型 / 下载日志），以及「项目权限范围」下拉（工作区内修改 / 只读 / 仅当前笔记，无描述）；右下模型下拉（默认 `zhipu-glmp-flash`）与蓝色发送按钮；Enter 发送、Shift+Enter 换行。当前仅本地状态与提示，大模型接入后续完善，不发请求、不写笔记。
7. 工作台 → 数据字典：
   - 先「管理分类」新增 / 重命名 / 删除分类，新增或编辑库表时下拉选择；重命名同步库表分类，删除清空库表分类。
   - 添加库表可选择 Impala / Hive 数据源输入表名，点「获取表结构」通过 DESCRIBE 自动填充字段名、类型、字段注释与表含义（表级 Comment），分区列自动标记；也可手动逐行录入，获取后仍可编辑。
   - 列表列为库、表名、分类、说明、表归属、是否分区表、最新分区、最早分区等；按库名、表名、说明搜索并按库、按分类筛选；表名点击在新标签页查看字段详情。
   - 字段包含名称、类型、主键、可空、默认值与说明，保存时整份替换；库表工作区内共享，四项操作由 `action:dataDictionary:*` 控制。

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
