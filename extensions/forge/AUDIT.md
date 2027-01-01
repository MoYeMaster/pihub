# Forge 插件架构审计

范围：`D:\forge\roam-plugins` 工作树（基线 `43563bc`，包含迁移时的未提交源码）到本 fork 的 Roam 1.12.0 checkout。没有复制实验实例、Git 仓库、截图、打包产物、凭据或用户数据。以下记录源码及宿主调用方向；`Server`、`Worker`、`Web` 分别在不同宿主，不能共享 JS 模块实例或内存。

## 清点

表中 `pi.*` 是宿主内置插件，不是 Forge 的包依赖。`Version` 是 Roam 插件版本。各包的宿主 peer、开发/测试依赖及版本以各自 `package.json` 为准。React 和 Pi UI 库由宿主提供，不作为 Forge 运行时依赖另装。Git CLI 与 Windows 的 pi-env daemon 是能力前置，不是 npm 包。

| 插件 | Version / facet | Agent Tools | Things、界面与公开入口 | 数据与配置 |
| --- | --- | --- | --- | --- |
| `forge.ui` | 0.7.24 · Server、Web | 无 | 自定义 Chrome、Coding rail、双区 tabs、聊天展示；公开 web registries。新建项目的原生文件夹对话框有 UI 专属 Server RPC；侧栏文件写入由 Explorer 提供 | 本地 page slots 保存界面和导航偏好；组、层级和聊天标记使用 Roam Chord 表。见 [持久化审计与迁移](PERSISTENCE.md) |
| `forge.git` | 0.1.0 · Server、Worker、Web | 无 | `forge.git.panel`、原生管理视图；`ProjectGit` 项目 API；可选 diff、侧栏、聊天变更摘要 | 由项目 Machine 执行 Git；工作树、Git 对象、对话快照文件保留在 Git 仓库中 |
| `forge.usage` | 0.7.2 · Server、Web | 无 | 无 Thing；`UsageStats.scan`、`UsageQuota.check/checkProvider`；原生 rail 与 composer 入口 | Owner-only；只读统计适配器读取 Roam 账本/条目，缓存 `cache/forge.usage/stats-v1.json`；额度复用原生 Providers 的授权与续期 |
| `forge.explorer` | 0.1.0 · Server、Web | 无 | `forge.explorer.panel` 的 `query/apply`，以及 `ProjectFileWrites` v1：创建、改名、复制、移动、删除 | 文件留在项目目录；编辑版本检查和路径范围；插件不建文件库 |
| `forge.space` | 0.1.0 · Server、Worker、Web | 看板和资源画布工具 | 项目看板、资源画布 | 原生 Thing 与 Chord 存储 |
| `forge.editor`、`pigdev.*` | 0.1.0 · Server、Web | 无 | Editor 与五个语言插件通过同一 `extensions` 源发布 | 原生文件、Roam 文档及按需启动的语言服务器 |


## 依赖关系

- `git → pi.sessions + pi.environments + pi.files`，`explorer → pi.sessions + pi.environments`：默认工作区位置、`MachineConnections` 和 Machine admission。使用 Files 的纯辅助函数不等同于需要其 Server facet。Server 使用 Thing ticks、项目/角色权限与 Machine Use；Web 只发公开调用。`space` 依赖 sessions/environments/files 提供代理和文件能力，Worker 工具通过 Roam Harness、Chord 的已授权引用调用 Server。
- `usage → pi.providers`（Server 硬依赖），Web 对 `pi.coding` / transcript 注册是可选展示。没有 `forge.ui` 边；Server 使用 Roam 的原生刷新租约，SQLite 适配器只负责供应商身份查找和账本读取。
- 五个 `pigdev.*` 插件依赖 `forge.editor`，分别贡献语言支持。
- `ui → pi.chrome / pi.coding / pi.environments / pi.files / pi.layout / pi.preferences / pi.sessions / pi.transcript`：替换原生显示或使用 API；可选 Git 集成只在 Web。关闭 `forge.ui` 后不撤销其他插件的 Server/Worker facet。

读这个图时，清单只回答**何时可以启用**，不能回答**数据从哪里来**。例如 `usage` 的 SQLite 读取不会出现在 `requires`，但它仍然是一个版本敏感的存储依赖。

## 发现、影响与处置

| 位置 / 方向 | 问题与影响范围 | 处置及余留 |
| --- | --- | --- |
| `usage/web.tsx`: Usage → Forge UI | 用量入口依赖复制的自定义 rail registry。没有提供者时该入口无效，不应牵连额度与统计 | 贡献到原生 Coding rail/Composer，不反向绑定布局。 |
| `usage/stats.ts`、`usage/vault.ts`: Usage → server/worker 私有 SQLite | 明细和供应商身份查找使用私有表；Roam 改表、列或账本后可能静默漏统计。按供应商类型取首行会串同类型账户 | 适配器只读用量和供应商身份。同类型有多个账号时，旧查询拒绝猜选。 |
| `usage/online.ts` → 原生 Providers | 原额度查询和原生模型请求各自刷新 OAuth，存在令牌轮换竞争 | 额度查询改用原生租约，保留账号隔离和固定的供应商查询目的地。并发及失败通过模拟凭据验证。 |
| `ui/rail-folders.tsx` → 项目树 | 插件停用、权限变化或加载期间可能暂时看不到已存节点 | 视图缺少的节点继续保留在布局。通过侧栏成功执行永久删除时，子节点提升到其原位置。其他入口的删除若未获确认，继续保留布局关系。 |
| `git` → 对话快照 | 重启会丢失内存中的工具边界，迟到的工作树快照可能包含别的改动 | 工具结束后原子保存已确认的检查点，中断后恢复检查点并显示状态。重叠写入无法判断归属时显示无法归因。 |
| `git` / `ui`: Web ↔ Web | 原 Git 向 UI 自有注册表写入；没安装 UI 时 Chord 会报 `registry_undeclared`，不是可靠的可选关系 | Git 通过 Roam 原生 Components 发布 `forge.git.workbench-v1`，UI 才是消费者。保留原生 Git 页和 `ProjectGit`，无相邻目录相对导入。 |
| `ui/server.ts` → `explorer/project-files.server.ts` | 原 `SidebarFileOperations` 把通用文件变更绑在 UI 生命周期上 | 通用变更迁至 Explorer 的 `ProjectFileWrites`；Server 校验项目编辑与 Machine Use。UI 通过 Roam Components 探测可选能力，无 Explorer 时保留浏览与预览。Windows 文件选择对话框仍是界面适配。 |
| `explorer` 与旧 `project`: `focus.ts` / `csv.ts` | 跨插件焦点以页面全局和非结构化事件传递，CSV/焦点处理重复；重载与顺序容易影响结果 | 收敛到各自界面或已有宿主计量/注册点，不把这些工具设为业务硬依赖；需要共享时只提取无宿主副作用的 contract。 |
| `git` 对话快照、`usage` 缓存、`space` 看板和画布 | 停用/移除不等于清库；历史仍可能被相同版本插件重新使用 | 使用 Roam 原生控制保留数据。已有状态不可在未迁移时改形；把用户数据、可重建缓存、外部项目文件分别对待。 |
| `apps/roam/src/repository-discovery.ts` 与 `/v1/testing` | Windows 用目录 symlink 发现目录源，未开开发者模式会 `EPERM`，还没到 facet 构建就失败 | 与 source publication 一致使用 junction；测试 runner 的日志名同时兼容两种路径分隔符。Windows 移除正在使用的 source link 仍按 Roam 规则在下一次启动完成。 |

## 接口与发行规则

1. 服务声明在 `contract.ts` 或领域 contract；有资源的 API 用 Thing ticks，实例级私有 API 用 owner admission。参数和返回类型优先使用 Chord Schema。原版的字符串内 JSON 只留给旧 contract；新增返回值用结构化类型，不悄悄改变现有版本。Web-only 类型放 `contract.web.ts`（Web 注册表不能拿来做 Server 协议）。
2. Worker 接入使用 Roam Harness / Durable，不能假设 Worker 可直接读取 Server 私有单例；已存在的操作按其权限提供 API，不为了凑每个插件一个 Agent Tool 而给代理更多权限。消息、事件和注册名用插件 maker 命名空间；可选消费者先判断能力再调用。
3. Server 拒绝使用 `invalid` / `forbidden` 或已声明的结构化拒绝；传到 Web 的错误不用包含凭据、私有 SQL、日志或路径。日志仅留诊断信息。项目位置、Machine 以及 Pi 根目录由 Roam 提供，不硬编码用户目录。
4. 支持独立源不代表已经对 npm 发布。宿主 API 的可用范围和确切开发版本明确写进 manifest/包；不要跨插件导入私有文件。数据迁移沿用 Chord schema 版本与显式迁移；验证 `关闭 → 重启 → 启用` 与 `移除源 → 重新安装 → 读旧状态`。新策略不在启动器里隐式写用户配置。

## 验收口径

`apps/roam/test/forge-lifecycle.test.ts` 使用真实 Control 命令覆盖五个独立插件源，以及 Editor/Pigdev 共用源的安装、停用、重启、启用、移除和重装。组合用例在关闭 Forge UI 后通过已认证的 Chord client 调用 Git 与 Usage，并重新读取持久化的 Git 条目。`npm run check:forge` 检查 Forge、Editor 和 Pigdev 源码与测试。布局及 Git 追踪另有浏览器和工作树回归。

真实供应商额度、独立 Pi 同时操作同一工作树、签名 Windows 安装包仍需单独验收。发布版上游 Roam 与本 fork 的服务端接口存在差异。
