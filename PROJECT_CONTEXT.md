# Blinko 项目认知文档

分析日期：2026-11-01（Asia/Shanghai）  
代码基线：`b5a1c05d`；根包声明版本 `1.8.8`。本文件描述当前工作区源码，不代表线上部署版本。

## 1. 分析范围与结论

本次阅读了工作区依赖与构建配置、服务入口、前端路由和主要 Store、认证、笔记、附件、评论、会话、AI、任务调度、数据库模型与迁移索引，以及容器和 CI 配置。重点沿实际调用链核对，而非按目录名称推测功能。这是静态架构与风险评估，并非逐行审计或完整渗透测试。

**总体判断：功能广泛、主业务链路已经成形，但权限隔离和工程验证存在明显短板。** 适合在现有架构上渐进治理；在修复高优先级权限问题前，不应将其视为已具备可靠多用户隔离的服务。

- 本次仅新增本文件，没有修改业务代码、安装依赖、启动服务、执行测试、迁移、seed 或连接生产环境。
- 开始时 `AGENTS.md` 已是未跟踪文件，保持原状；没有读取真实 `.env` 内容或记录真实凭据。
- 下文“已确认”指能从源码直接确认逻辑；不等于已在运行环境复现。实际暴露范围取决于部署入口、账户和数据。
- 未确认：线上版本、数据库实际迁移状态、数据规模、备份可恢复性、外部 AI/SSO/S3 配置、桌面与移动端运行效果、构建与测试是否通过。

## 2. 技术架构和运行关系

```mermaid
flowchart TD
  UI[React 页面 / Vditor 编辑器] --> Store[MobX Store / PromiseState]
  Store --> Client[tRPC 客户端 / Bearer Token]
  Client --> API[Express / tRPC / OpenAPI]
  UI --> Files[Express 文件接口]
  API --> Auth[Context / 权限中间件]
  Auth --> Router[业务 Router]
  Router --> Prisma[Prisma ORM]
  Prisma --> PG[(PostgreSQL 主数据)]
  Router --> AI[AiService / AiModelFactory]
  AI --> Models[外部模型 / Ollama / MCP 工具]
  AI --> Vector[(本地 LibSQL 向量库)]
  Files --> Storage[FileService]
  Storage --> Disk[本地文件 / S3]
  Storage --> Prisma
  Jobs[pg-boss 后台任务] --> PG
  Jobs --> AI
  Jobs --> Storage
```

- **Monorepo（多包共仓）**：根工作区实际包括 `app`、`server`、`shared`。`blinko-types` 有独立包和生成脚本，但未列入根 `workspaces`。
- **前端**：React 18、React Router 7、MobX 6、HeroUI、Vditor；Vite 6 构建；实际使用 Tailwind 4 Vite 插件。PWA 提供安装/缓存与更新控制，Tauri 2 承载桌面和移动壳。
- **后端**：Express 5 + tRPC 11。tRPC 让前后端共享接口类型；Zod 在运行时验证输入。部分查询也定义为 mutation，不能仅凭 GET/POST 判断是否有写操作。
- **运行时**：本地开发脚本用 Bun；Docker 构建用 Bun 1.2.8，运行镜像实际用 Node 20。根 `engines.bun` 又允许 `>=1.0.0`，与包管理器声明不一致。
- **数据库**：Prisma 5.22 管理 PostgreSQL；ORM 是用对象接口访问关系数据库的工具。向量数据实际由 `@mastra/libsql` 写入本地文件，并非看到 `pgvector` 依赖就意味着在 PostgreSQL 中存向量。
- **任务调度**：实际使用 pg-boss（把任务状态持久化在 PostgreSQL 的队列），不是简单的进程内 cron。使用同一 `DATABASE_URL` 下的 `pgboss` schema。
- **Express 集成前端**：`server/index.ts` 挂载 API 后使用 ViteExpress；开发时服务 Vite，生产时服务静态构建。监听端口写死为 1111。

关键入口：`app/src/main.tsx` → `App.tsx` → 页面与 Store；`server/index.ts` → `context.ts` / `middleware/index.ts` → `routerTrpc/_app.ts` → 各 Router。

### 2.1 接口与身份边界

| 入口 | 实际职责 |
| --- | --- |
| `/api/auth` | Passport 本地登录、OAuth 回调、二次验证、身份查询 |
| `/api/trpc` | 应用主要业务接口；从请求提取 JWT 构造 Context |
| `/api/v1/...` | `trpc-to-openapi` 将带元数据的 tRPC 方法暴露为 HTTP API |
| `/api/file`、`/api/s3file` | 上传、读取、删除、缩略图、下载与存储访问 |
| `/v1/chat/completions` | OpenAI 格式适配层，再调用本机 tRPC AI 流式接口 |
| MCP 路由 | 将笔记与 AI 工具对外暴露，包含 SSE / Streamable HTTP 会话处理 |
| `/api/rss`、公开笔记接口 | 公开内容访问 |
| `/health` | 固定返回 `ok`，没有检测数据库、向量库或任务状态 |

JWT 是签名身份令牌；签名正确只证明令牌有效，不能替代“当前账户能否操作这个 noteId”的授权检查。前端 `ProtectedRoute` 仅改善导航体验，安全边界必须在后端。

### 2.2 开发与构建注意事项

- `bun run dev` 默认进入 Tauri 开发；`dev:backend` 执行后端 watcher。`app/package.json` 的 `dev` 也转到后端，因此 `dev:frontend` 不是独立的纯 Vite 服务，`dev:all` 存在重复启动同一服务的风险。
- 前端产物为 `dist/public`；后端 esbuild 产物为 `dist/index.js`。Docker 将 `dist` 放进运行镜像的 `/app/server`。
- 根目录没有 `start` 脚本；存在 `start:server:production`。桌面/Android 构建脚本位于 `app` 包，不能直接照搬文档中所有根目录命令。
- `UPLOAD_FILE_PATH` 等由 `process.cwd()` 决定。根目录、server 目录、Docker 中启动时可能使用不同 `.blinko`；排错前先核实工作目录和实际挂载位置。
- `.env.tmpl` 仍用 `NEXTAUTH_SECRET`，实际 `getNextAuthSecret()` 读取的是 `JWT_SECRET`，缺省时从数据库取得或生成保存。名称保留历史兼容痕迹，不能据此认定运行的是 NextAuth。

## 3. 数据模型

来源：`prisma/schema.prisma`；仓库存在 31 个迁移目录，不代表这些迁移均已在线上应用。

| 模型 | 关系与作用 |
| --- | --- |
| `accounts` | 账户、密码摘要、角色、API Token、关联账户；拥有笔记、标签、配置、会话等 |
| `notes` | 内容、类型、归档/回收/置顶/回顾状态、分享条件、排序、JSON metadata |
| `attachments` | 本地或 S3 路径、大小、类型、metadata；可归属账户和单个笔记 |
| `tag` / `tagsToNote` | 标签树与笔记多对多关联；关联表有复合主键 |
| `noteReference` | 笔记之间有向引用；来源和目标有唯一组合约束 |
| `noteHistory` | 内容历史快照及版本号；保存编辑时的 accountId |
| `noteInternalShare` | 笔记接收人、canEdit、readAt；笔记和接收人组合唯一 |
| `comments` | 登录用户或访客评论；parentId 构成回复树，保存访客 IP/UA |
| `conversation` / `message` | AI 会话和消息；会话有账户归属，消息通过会话确定归属 |
| `config` | 全局配置和用户偏好，value 存 JSON；尚无 key/userId 唯一约束 |
| `aiProviders` / `aiModels` | 全局供应商、API 密钥、模型及能力描述；没有 accountId |
| `aiScheduledTask` | 账户下的 AI 提示词、定时表达式和最近运行结果 |
| `mcpServers` | 全局 MCP 命令、URL、环境变量和请求头 |
| `follows` / `notifications` | 跨站关注信息和站内通知 |
| `plugin` / `fonts` / `cache` | 插件清单、自定义字体、持久化缓存 |
| `session` | Schema 保留会话表；当前 configureSession 仅初始化 Passport，未见在此挂载持久会话中间件 |

主数据、向量索引、物理文件是三套不同存储。数据库事务不能自动保证三者同时成功；备份也必须分别覆盖。`DBJob.RunTask` 的导出以笔记及所选关联为主，不是整个 PostgreSQL 的完整备份。

## 4. 已实现功能与证据

这里的“已实现”表示存在实际处理逻辑和调用链，外部集成成功与否未实测。

| 功能 | 已核对的实现 |
| --- | --- |
| 笔记编辑与管理 | `BlinkoStore` 调用 `notes.list/upsert/updateMany/trashMany/deleteMany`；支持类型、标签、全文 contains 搜索、待办/链接/附件筛选、置顶、归档、回收站 |
| Markdown 编辑与渲染 | Vditor 编辑器；MarkdownRender 处理数学公式、代码、图片、图表等组件 |
| 标签与引用 | upsert 解析正文 hashtag 并维护标签关系；引用与反向引用；编辑时保存历史快照 |
| 公开与内部分享 | 密码/有效期/浏览计数相关字段及处理；内部分享 canEdit 权限；接收人已读回执 |
| 公开广场 | 未登录根页面进入 public-home；调用公开列表、单笔记、作者和活动统计；支持深链接元信息注入 |
| 待写队列 | metadata.pendingWrite 标记；`pendingWriteList` 只取本人未回收、未归档笔记，侧栏显示 |
| 评论与通知 | 评论创建/回复/编辑/删除；公开或私密线程可见性；访客身份；评论通知和个人 Webhook |
| 资源管理 | 上传、文件夹/路径管理、重命名/移动/删除；本地/S3；流式上传计算 SHA-256 并按账户查重 |
| 写作统计与回顾 | 热力图、月笔记数/字符数/活跃天数、连续写作与环比；随机笔记和回顾状态 |
| AI | 流式问答、RAG、辅助写作、标签/Emoji、评论、图片描述、音频转录及笔记后处理 |
| 多模型 | LLMProvider 有 OpenAI、Anthropic、Google/Gemini、Ollama、DeepSeek、OpenRouter、xAI、Azure、MiniMax、LiteLLM 和 custom 分支 |
| AI 会话 | 创建、列表、历史消息、编辑后清理后续消息、公开会话分享 |
| 自动任务 | 归档、备份、推荐、向量重建、AI 定时任务；任务进度与结果记录 |
| 导入导出 | Blinko、Memos、Markdown 导入路径与 Markdown 导出；入口包含不同的管理员/用户权限要求 |
| 扩展生态 | 插件市场下载/加载、CSS 注入、SystemJS 运行；MCP 客户端与对外 MCP 服务；OpenAPI 文档 |
| 多端体验 | Tauri 快记/AI/工具窗口及快捷键；Android 接入逻辑；PWA 缓存和更新提示；主题、字体、国际化 |

边界：`public.hubList` 实际直接返回空数组；`hubSiteList` 才从远端索引获取站点。不能把所有存在的路由都当成完整实现。桌面、Android、iOS 的交付质量没有在本次验证。

## 5. 核心业务流程与依赖

### 5.1 保存笔记

`编辑器 → BlinkoStore.upsert → notes.upsert → Prisma → AI/Webhook`

1. 已有笔记先检查所有者或内部共享编辑权限；共享编辑者不能直接改置顶、分享、回收等状态。
2. 解析正文标签、正文图片和提交的附件；合并 metadata；内容变化时记录旧版本。
3. 写入笔记，随后逐步更新标签、引用和附件关系，清理正文中移除的附件。
4. 按配置触发向量更新、附件索引、音频转录、后处理和 Webhook。多项调用未等待完成。

关键约束：现有实现把多种业务和副作用集中在 `server/routerTrpc/note.ts`（超过 2000 行），没有统一事务覆盖全部关系写入。后续新增状态应优先检查 metadata 合并、共享编辑和异步回写是否相互覆盖。

### 5.2 AI 与检索

`AiStore → ai.completions → AiService → AiModelFactory → Provider/Agent`

RAG（检索增强生成）先把文本转换成向量，检索相近笔记，再交给模型作为上下文。当前 `queryVector` 先在全局向量库取 topK，再用 PostgreSQL 的 accountId 过滤，因此有账户隔离，但其他用户的候选会挤占 topK，导致本用户结果不足。它没有同时过滤回收/归档状态，也不覆盖内部分享可读范围。

Agent 工具通过 RuntimeContext 携带 accountId；可搜索、创建、修改、删除笔记及管理定时任务。MCP 客户端额外接入外部工具，必须把工具能力视作真实读写权限。定时任务也会开启工具、联网和 MCP。

### 5.3 文件生命周期

`上传路由 → FileService → 本地/S3 + attachments → notes.upsert 关联 noteId`

路径校验与文件名清洗已经存在；危险 HTML/SVG 等本地下载响应被强制 attachment 并设置 nosniff。最近提交加入按账户内容哈希查重，但附件模型仍只允许一个 noteId，同一文件重复引用、多笔记编辑与删除的行为需要专门验证。

### 5.4 核心文件导航

| 后续任务 | 优先阅读 |
| --- | --- |
| 页面导航与公开首页 | `app/src/App.tsx`、`pages/public-home.tsx`、`server/lib/publicNotes.ts` |
| 笔记与状态 | `app/src/store/blinkoStore.tsx`、`components/Common/Editor/`、`server/routerTrpc/note.ts` |
| 共享契约 | `shared/lib/types.ts`、`shared/lib/prismaZodType.ts`、`prisma/schema.prisma` |
| 登录与权限 | `server/routerExpress/auth/`、`server/routerTrpc/user.ts`、`server/context.ts`、`server/middleware/index.ts`、`server/lib/helper.ts` |
| 附件 | `server/lib/files.ts`、`server/routerExpress/file/`、`server/routerTrpc/attachment.ts` |
| AI | `server/aiServer/index.ts`、`aiModelFactory.ts`、`providers/`、`tools/`、`mcp/` |
| 评论与分享 | `server/routerTrpc/comment.ts`、`note.ts`、`conversation.ts` |
| 任务/备份 | `server/lib/pgBoss.ts`、`server/jobs/`、`server/routerTrpc/task.ts` |
| 全局状态基础 | `app/src/store/root.ts`、`standard/PromiseState.ts`、`standard/StorageState.ts` |
| 构建部署 | 根及各包 `package.json`、`turbo.json`、`app/vite.config.ts`、`server/esbuild.config.ts`、`dockerfile` |

## 6. 安全与数据风险

优先级：P0 表示应先于扩大部署或开放注册解决；P1 表示近期治理；P2 表示后续维护改进。本节没有执行攻击请求。

### 6.1 已由源码确认的高优先级缺口

| 优先级 | 问题与证据 | 影响及处理方向 |
| --- | --- | --- |
| P0 | `note.ts:218–228` 中 withLink/hasTodo 重新赋值 `where.OR`，覆盖前面 owner/internalShares 条件 | 登录用户筛选时可能读到其他用户私有笔记；将身份条件固定为独立 AND，并测试所有筛选组合 |
| P0 | `message.ts` 的 create/list/update/delete/clearAfter 仅按消息或会话 ID 操作，没有核对会话账户；`conversation.ts.clearMessages` 同样如此 | 具备登录身份即可越权读取、写入或删除其他会话消息；统一校验 conversation.accountId |
| P0 | `ai.ts:357` 起供应商 CRUD 和模型列表只有 authProcedure；`AiModelFactory.getAllAiProviders` 返回数据库对象，模型查询 include provider | 普通登录用户能取得包含 apiKey 的全局配置，并修改/删除共享供应商；管理员授权与密钥脱敏必须落实在服务端 |
| P0 | `user.ts.login` 验证密码后直接签发 API Token，没有二次验证和对应限流；`createContext` 走签名验证，authProcedure 不查当前账户的 2FA 状态 | Express 登录的二次验证和限流可被另一登录入口绕开；统一认证流程。`/verify-2fa` 也未绑定已通过密码验证的短期挑战 |
| P0 | `note.ts` 的附件关联按 path 查找并改 noteId，没有账户限制；upsert 批量创建引用未复用 `insertNoteReference` 的双方所有权检查 | 可通过已知路径重绑别人的附件，或引用他人私有笔记；新增/更新都需校验对象范围 |
| P0 | `noteReferenceList` 仅按传入 noteId 返回关联笔记；`getInternalSharedUsers` 只按 noteId 查接收人 | 登录用户可以越权取得引用内容或分享名单；必须先检查可读/所有者权限 |
| P1 | 本地 `file.ts` 与 `s3file.ts` 把 note.isShare 作为公开读取依据，未核对密码、过期、回收状态；本地未关联附件直接公开，孤儿文件只要求登录 | 获知文件路径后可能绕过笔记分享约束；头像、临时上传和笔记附件应采用明确的可见性分类。S3 路由还缺少本地路由已有的内部接收人检查 |
| P1 | `authRateLimit.ts` 无条件信任 X-Forwarded-For 第一项，未依据 TRUST_PROXY；状态只在进程内 | 在可伪造该请求头的部署中可绕过限流；使用可信代理解析后的身份/IP，并覆盖所有登录入口 |
| P1 | `getTokenFromRequest` 只验证签名/有效期；API Token 有效期约 100 年，权限匹配使用 path.includes；支持 query.token | 改密码、改角色、重发令牌无法仅靠该逻辑撤销旧 JWT；查询参数令牌可能进入日志。增加撤销版本、精确权限和短期下载票据 |
| P1 | OAuth 按 `name + loginType='oauth'` 查账户，没有按 provider + providerSubject 唯一标识 | 不同供应商同名用户可能错误合并身份；实际利用条件取决于启用的供应商和 profile 命名 |

### 6.2 需要隔离环境验证的风险

- **SSRF（服务端请求伪造）**：匿名 `public.linkPreview` 将 URL 交给 unfurl；`public.testHttpProxy` 将任意 URL 交给管理员代理配置；`musicMetadata` 的部分分支也 fetch 用户输入。应用层未统一校验目标地址。需验证内网、元数据地址、重定向和 DNS 变化。`upload-by-url.ts` 已有私网校验和拒绝重定向，但入口挂载情况及 DNS 检查到实际请求之间的地址变化仍需核对，不能把此防护视为覆盖全站。
- **XSS（不可信内容在浏览器中执行）**：MarkdownRender 启用 rehypeRaw，KaTeX 使用 trust:true，未见此链路统一 sanitize。不能仅凭这些选项断言脚本一定可执行；应验证标签、URL、公式扩展和公开/共享场景。插件通过 SystemJS 执行并接触应用上下文，也属于可信代码边界。
- **桌面权限**：Tauri `csp:null`；需要将 Web 内容、插件权限、文件系统和网络 capability 一并审核，不能把 CSP 缺失单独等同于已可利用漏洞。
- **资源消耗**：多处分页 size 无上限；URL 上传读取整个 arrayBuffer；公开 URL 预览可能累积耗时请求。需补请求大小、并发、超时和配额。
- **缓存隐私**：私有文件响应也设置 public 缓存；PWA 有图片缓存。需验证退出登录、切换用户、撤销分享后的缓存可见性。
- **密码与密钥保护**：密码采用带盐 PBKDF2-SHA512，但只有 1000 次迭代；API 密钥、MCP env/headers 直接存在数据库字段。需评估密码摘要升级、密钥脱敏与备份访问控制；本次未查询依赖漏洞数据库，不声明具体 CVE。

## 7. 技术债务、完整程度与可维护性

### 7.1 数据一致性

- 笔记保存和删除跨多张表、文件与向量索引执行；没有统一事务及可恢复的副作用队列，失败可能留下部分状态。
- 历史版本采用“读取最大版本再加一”，没有 `(noteId, version)` 唯一约束，并发编辑可能重复版本。共享编辑的历史 accountId 是编辑者，而历史列表按调用者过滤，所有者可能看不到完整历史。
- 共享编辑 metadata 合并时仍按所有者 accountId 读取旧值，可能无法取得原 metadata；共享者创建标签也使用其自己的账户范围，语义需要明确。
- `queryAndDeleteVectorById` 的 SQL 使用 LIMIT 1；笔记文本会分块，多条向量是否能完整清理需要验证。异步转录以旧 note.content 拼接回写，可能覆盖期间人工编辑。
- `accounts.name`、`config(key,userId)`、用户标签组合缺少对应唯一约束；应用端先查再写无法防止并发重复。
- 笔记、附件、评论的常用账户/状态/时间过滤缺少完整索引覆盖；是否已形成慢查询需以真实执行计划确认。
- 月统计使用 PostgreSQL LENGTH(content)，前端字数用 JS 字符串及标点过滤，口径不同；统计 SQL 没排除回收笔记；日期分组依赖数据库时区，而连续天数计算用应用时区。

### 7.2 工程与运维

- **导入副作用**：认证配置和 user Router 导入 `prisma/seed.ts` 中的密码函数；该模块末尾无条件调用 main()，会初始化目录、更新历史数据及字体。仅启动应用或导入相关模块就可能写库。密码工具必须与 seed 入口解耦。
- **启动脚本**：Docker 的 start.sh 每次启动执行 migrate deploy 和 seed；脚本未使用失败即停，迁移失败仍可能尝试后续命令。生产变更应有独立发布步骤和回滚检查。
- **健康状态不可靠**：后台任务初始化失败仍继续启动；bootstrap 异常时也尝试监听。外层 server 变量被局部同名 const 遮蔽。固定 `/health` 无法识别部分启动失败。
- **持久化示例不完整**：两个 Compose 示例没有启用完整的数据卷；生产示例还依赖特定内网数据库地址，并有示例密码。不能直接作为可靠部署方案使用。生产 healthcheck 用 curl，但 Dockerfile 没有显式安装 curl。
- **依赖可重复性**：虽然存在 bun.lock，Turbo 和 bun-types 声明 latest；Docker 运行时额外 npm install 多个未固定版本包；Prisma 构建 5.22 与运行安装 5.21.1 不一致。
- **构建缓存**：turbo 的 build:web.inputs 只有 `.env`，没有 `$TURBO_DEFAULT$`；源码变化是否触发正确重建应优先验证，避免陈旧产物缓存命中。
- **类型与模块耦合**：共享 Zod 数据模型与 Prisma 模型并存，存在漂移成本；大量 any/ts-ignore 削弱类型保障。Router 直接操作数据库并调用其他服务，AiModelFactory/Provider/Router 有循环依赖，测试隔离困难。
- **日志隐私**：OpenAI 适配器打印请求体，转录流程打印正文；应避免在生产日志长期保存笔记和对话内容。

### 7.3 测试与质量门禁

发现 8 个测试文件，集中于文件名清洗、附件删除/上传、MiniMax/LiteLLM 及模型模板。部分 integration 测试实际 mock Prisma；e2e 上传测试需要本机真实服务并会上传文件，不能等同于纯只读验证。

根 `test` 调用 Turbo，但 app/server/shared 的 package.json 没有 test 脚本，因此不能据此认为现有测试会被执行。已检查的 CI 主要是打包、发布、翻译与通知，未发现将权限回归、lint、tsc 和测试绑定为统一必过门禁。Vite/esbuild 构建成功本身也不等于 TypeScript 类型检查通过。

本次为避免 seed 导入副作用和真实文件上传，没有运行测试或构建；没有通过率和覆盖率数据。

### 7.4 完整程度判断

| 维度 | 判断 |
| --- | --- |
| 个人笔记产品功能 | 较完整，CRUD、检索、标签、附件、分享与回顾链路明确 |
| AI 与扩展 | 广泛，但依赖外部服务，工具权限和失败处理需要强化 |
| 多用户隔离 | 不足，存在已确认的对象授权遗漏与过滤覆盖 |
| 数据可靠性 | 有历史和备份实现，但缺少跨资源一致性及恢复验证 |
| 工程验证 | 薄弱，测试入口和 CI 门禁未形成闭环 |
| 可维护性 | 中等偏低；有清楚的目录和共享类型基础，但大 Router、全局 Store、隐式副作用增加修改风险 |
| 生产成熟度 | 无法仅凭源码确认；当前不具备可直接认可的可靠部署基线 |

不提供“完成百分比”：缺少产品验收范围和运行验证，数字会造成误导。

## 8. 后续建议与优先级

### P0：先建立安全隔离基线

1. 为笔记、附件、会话、消息、共享名单建立统一的对象权限函数；固定身份范围，修复覆盖 OR 和按 ID 越权操作。
2. 将全局 AI 配置读写限制到管理员；对普通用户只返回可用模型的非敏感字段。
3. 合并认证入口，确保密码、2FA、限流、账户当前状态与令牌撤销规则一致；OAuth 使用供应商稳定身份键。
4. 建立独立测试数据库和存储目录，在其中添加“两名普通用户 + 管理员 + 访客”的授权回归。先拆除 seed 导入副作用，再运行集成测试。

验收：用户 A 不能读取或改动 B 的私有笔记/消息/附件，不能取得共享模型密钥；开启 2FA 后所有登录入口遵循相同规则。测试不得使用生产数据库。

### P1：可靠性与发布保障

1. 统一笔记和文件的公开、密码、有效期、回收状态规则；对公开请求和出站 URL 做集中防护，验证 Markdown 内容安全。
2. 数据库内部关系写入使用事务；外部副作用交给持久队列并支持重试和幂等（重复执行不造成重复结果）；音频回写加入版本检查。
3. 将 seed/迁移从应用启动解耦；校正启动命令、JWT 配置、工作目录、Docker 依赖和持久化卷，增加数据库/任务就绪检查。
4. 配置真实 test/typecheck/lint 脚本与 CI；修正 Turbo inputs；在隔离环境完成生产构建和启动冒烟验证。
5. 明确完整备份边界，覆盖 PostgreSQL、文件、向量库及必要配置，演练恢复到空环境。检查现有 .bko 是否包含敏感账户字段。
6. 根据样本数据和执行计划补索引/唯一约束；设计去重迁移，不能直接在现网添加约束。

### P2：降低后续开发成本

1. 将 note Router 拆成权限、查询、写入、分享、历史等服务；保留 tRPC 作为薄接口层，逐步减少 any 与循环依赖。
2. 统一字数、日期/时区、回收笔记统计口径；明确内部分享在标签、AI 检索和历史记录中的产品语义。
3. 改善向量按账户检索和完整删除；验证附件去重与跨笔记引用的生命周期，必要时分离“物理文件”和“笔记附件关系”。
4. 收紧插件/MCP/Tauri 权限，制定可信来源与升级策略；增加桌面和移动端冒烟矩阵。
5. 基于使用反馈再扩展功能，优先改善现有链路的异常恢复、加载反馈和可观测性。

## 9. 后续开发接手约定

- 以实际代码和当前提交为准，README/AGENTS/历史计划只能作为线索。
- 先确定数据归属、可见性和修改权限，再改页面；前端隐藏按钮不能代替服务端授权。
- 修改 Prisma 时同步检查迁移、共享 Zod 模型、API 输出和前端 Store。迁移计划需单独审查，不在普通分析任务中执行。
- 修改笔记内容流程时同时检查历史、标签、引用、文件、向量、Webhook 与共享编辑者场景。
- 后续验证前先确认隔离的 DATABASE_URL、工作目录和存储路径；不要直接启动当前应用来“只看看”，因为启动存在写库副作用。
- 本文记录的是静态基线。完成修复或运行验证后，更新对应结论、验证证据和仍未确认的事项。
