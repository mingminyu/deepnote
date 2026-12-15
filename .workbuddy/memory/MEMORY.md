# Deepnote 项目长期约定

## 产品文档强制同步

- `docs/产品功能设计文档.md` 是本项目的功能范围与设计权威文档。后续任何功能优化或新增功能，都必须在同一次变更中同步更新该文档，不允许只改代码不改文档。
- 更新时按需同步：信息架构表、模块功能设计、权限体系与矩阵、数据与接口清单、实施状态与路线图；影响搭建方式时还要更新附录 A（依赖/配置/目录/DDL/API 契约/环境变量/启动验收）。
- 代码与文档冲突时以代码为事实来源并立即回写文档；演示模块转正式时必须把状态从「演示」改为「已实现」。
- 文档需始终保持「新项目可照此重建」的完整度：精确依赖版本、配置要点、完整 catalog.json、数据库 DDL、API 契约与验收清单都要与真实代码一致。

## 技术约束

- Next.js 14 静态导出（无 Next API 路由）+ FastAPI 单端口托管静态文件与 `/api/*`；`shared/catalog.json` 是菜单与权限唯一数据源。
- 登录密码 PBKDF2 210000 轮；用户原始密码与数据库连接密码用 Fernet 加密，密钥由 `DEEPNOTE_SECRET` 派生；HMAC 令牌有效期 24 小时，前端存 `deepnote.token`。
- 权限 = 角色默认 + 个人 grant − 个人 deny；管理员短路为全部权限；前端 `PermissionGate`/`can()` 与后端 `require()` 双层校验。

## UI 约定

- 数据库图标为纯品牌 SVG，列表 20px、下拉 16px；数据库类型下拉带图标与选中勾（`components/data-source-type-select.tsx`）。
- 中文文案；表格用 TanStack Table；表单放 Dialog；反馈用 sonner toast；演示模块统一用 `ModulePage`。
