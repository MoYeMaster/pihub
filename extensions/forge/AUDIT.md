# Forge 插件架构审计

范围：`D:\forge\roam-plugins` 工作树（基线 `43563bc`，包含迁移时的未提交源码）到 PiHub 的 Roam 1.12.0 checkout。没有复制实验实例、Git 仓库、截图、打包产物、凭据或用户数据。以下记录源码及宿主调用方向；`Server`、`Worker`、`Web` 分别在不同宿主，不能共享 JS 模块实例或内存。

## 清点

表中 `pi.*` 是宿主内置插件，不是 Forge 的包依赖。`Version` 是 Roam 插件版本。各包的宿主 peer、开发/测试依赖及版本以各自 `package.json` 为准。React 和 Pi UI 库由宿主提供，不作为 Forge 运行时依赖另装。Git CLI 与 Windows 的 pi-env daemon 是能力前置，不是 npm 包。

| 插件 | Version / facet | Agent Tools | Things、界面与公开入口 | 数据与配置 |
| --- | --- | --- | --- | --- |
| `forge.ui` | 0.7.24 · Server、Web | 无 | 自定义 Chrome、Coding rail、双区 tabs、聊天展示；公开 web registries。新建项目的原生文件夹对话框有 UI 专属 Server RPC；侧栏文件写入由 Explorer 提供 | Roam page slots 保存布局、项目组和导航偏好；不拥有独立业务库 |
| `forge.git` | 0.1.0 · Server、Web | 无 | `forge.git.panel`、原生管理视图；`ProjectGit` 项目 API；可选 diff、侧栏、聊天变更摘要 | 由项目 Machine 执行 Git；工作树、Git 对象、对话快照文件保留在 Git 仓库中 |
| `forge.usage` | 0.7.2 · Server、Web | 无 | 无 Thing；`UsageStats.scan`、`UsageQuota.check/checkProvider`；原生 rail 与 composer 入口 | Owner-only；只读统计适配器读取 Roam 账本/条目，缓存 `cache/forge.usage/stats-v1.json`；额度使用 Roam Secrets 与供应商接口 |
| `forge.sessions` | 0.1.0 · Server、Web | 无 | `forge.sessions.panel` 会话管理；通过 Roam workspace/session API 读写会话；`scope/disk/clean` 用于作用域和 Owner 存储操作 | 会话仍由 `pi.sessions` 拥有；页侧标签；磁盘盘点不修改会话库 |
| `forge.explorer` | 0.1.0 · Server、Web | 无 | `forge.explorer.panel` 的 `query/apply`，以及 `ProjectFileWrites` v1：创建、改名、复制、移动、删除 | 文件留在项目目录；编辑版本检查和路径范围；插件不建文件库 |
| `forge.runtime` | 0.2.0 · Server、Web | 无 | `forge.runtime.panel` 的 `query/apply`，通过 Machine 的终端能力列举、启动、读取、停止任务；本机进程视图仅 Owner | 终端由 pi-env 按 Pi、工作区、用户隔离；无自建进程库。任务生命周期与点按禁用不等价 |
| `forge.project` | 0.3.0 · Server、Worker、Web | `forge__project__board`: `make/list/add/change`；`forge__project__canvas`: `make/list/note` | `forge.project.board`、`forge.project.canvas` 的 Roam Thing、视图及带 ticks 的公开 methods | 看板、画布存储由 Roam Thing/Chord 管理；上传使用 Files；保留已有版本和旧输入导入路径 |
| `forge.shell` | 0.1.0 · Server、Web | 无 | 项目工作台 `scope`、聚合页、会话侧面、Home 和 composer 入口；通过公开视图入口和具名 contract 消费其他插件 | 不拥有 Git、看板或会话的写入；页侧聚合状态不是业务数据源 |

## 依赖关系

- `git → pi.sessions + pi.environments + pi.files`；`explorer / runtime → pi.sessions + pi.environments`：默认工作区位置、`MachineConnections` 和 Machine admission。使用 Files 的纯辅助函数不等同于需要其 Server facet。Server 使用 Thing ticks、项目/角色权限与 Machine Use；Web 只发公开调用。`project` 依赖 sessions/environments/files 提供代理和文件能力，Worker 工具通过 Roam Harness、Chord 的已授权引用调用 Server。
- `sessions → pi.sessions`：读会话、使用其原生会话动作。磁盘盘点只由 Server 执行，Owner admission 不交给 Web。
- `usage → pi.secrets`（Server 硬依赖），Web 对 `pi.coding` / transcript 注册是可选展示。没有 `forge.ui` 边；Server 仍依赖 Roam 自己的存储兼容层。
- `ui → pi.chrome / pi.coding / pi.environments / pi.files / pi.layout / pi.preferences / pi.sessions / pi.transcript`：替换原生显示或使用 API；可选 Git 集成只在 Web。关闭 `forge.ui` 后不撤销其他插件的 Server/Worker facet。
- `shell ⇢ git / project` 及原生 Home、Transcript、Files、Terminal、VCS：可选展示和导航；没有对应插件或 pane 时，不建立未知的后端引用。没有 Forge 强依赖边或硬依赖环。

读这个图时，清单只回答**何时可以启用**，不能回答**数据从哪里来**。例如 `usage` 的 SQLite 读取不会出现在 `requires`，但它仍然是一个版本敏感的存储依赖。

## 发现、影响与处置

| 位置 / 方向 | 问题与影响范围 | 处置及余留 |
| --- | --- | --- |
| `usage/web.tsx`: Usage → Forge UI | 用量入口依赖复制的自定义 rail registry。没有提供者时该入口无效，不应牵连额度与统计 | 贡献到原生 Coding rail/Composer，不反向绑定布局。 |
| `usage/stats.ts`、`usage/vault.ts`: Usage → server/worker 私有 SQLite | 明细和 OAuth 查找绕过正式的数据读取 contract；Roam 改表、列或账本后可能静默漏统计。按供应商类型取首行会串同类型账户 | 收紧为独立适配器、只读访问，凭据按 provider 实例隔离；不能视为完成持久化解耦。下一步由宿主发布支持增量统计和 provider 身份的窄接口，再移除适配器。 |
| `usage/online.ts`: Usage → Roam Secrets / provider OAuth | 额度查询走定制网络请求；刷新写回与原生 provider 刷新缺少共同所有权和并发控制 | 严格限制权限、实例与外部目的地；额度整合必须发布前做并发/失败验证，转接原生凭据刷新。未使用真实凭据执行测试。 |
| `git` / `ui`: Web ↔ Web | 原 Git 向 UI 自有注册表写入；没安装 UI 时 Chord 会报 `registry_undeclared`，不是可靠的可选关系 | Git 通过 Roam 原生 Components 发布 `forge.git.workbench-v1`，UI 才是消费者。保留原生 Git 页和 `ProjectGit`，无相邻目录相对导入。 |
| `ui/server.ts` → `explorer/project-files.server.ts` | 原 `SidebarFileOperations` 把通用文件变更绑在 UI 生命周期上 | 通用变更迁至 Explorer 的 `ProjectFileWrites`；Server 校验项目编辑与 Machine Use。UI 通过 Roam Components 探测可选能力，无 Explorer 时保留浏览与预览。Windows 文件选择对话框仍是界面适配。 |
| `shell` → Git、Board 和会话摘要 | 原型复制外部 kind，且曾假定 VCS/Terminal 已注册；同时与 `sessions`、`usage`、`ui` 功能部分重叠 | 未注册时不建立引用，保留工作台作为聚合而非第二业务服务；现存 contract 快照需要一致性检查，正式发行应转为有明确版本的客户端合同。 |
| `explorer` 与 `project`: `focus.ts` / `csv.ts` | 跨插件焦点以页面全局和非结构化事件传递，CSV/焦点处理重复；重载与顺序容易影响结果 | 收敛到各自界面或已有宿主计量/注册点，不把这些工具设为业务硬依赖；需要共享时只提取无宿主副作用的 contract。 |
| `ui/project-tabs.tsx` ↔ `runtime/web.tsx` | 两处按同名 page slot 交接终端的打开请求；这是 Web 层约定，不是 Server 能力。没有统一版本，改变请求结构可能只破坏快捷入口 | 后续应把握手放进 Runtime 的显式 Web contract 并测试任一方停用；Runtime 的 `query/apply` 不经这个 slot。 |
| `runtime/operations.ts`: Terminal → Machine | 执行中的终端不一定随 panel 或插件下线；擅自清场会停掉其他作业 | 发布前应补“禁用后任务仍由谁控制、重新启用能否恢复引用”的端到端测试；不能假定 Roam 插件卸载会删除 pi-env 任务。 |
| `git` 对话快照、`usage` 缓存、`sessions` 标签、`project` Board/Canvas | 停用/移除不等于清库；历史仍可能被相同版本插件重新使用 | 使用 Roam 原生控制保留数据。已有状态不可在未迁移时改形；把用户数据、可重建缓存、外部项目文件分别对待。 |
| `apps/roam/src/repository-discovery.ts` 与 `/v1/testing` | Windows 用目录 symlink 发现目录源，未开开发者模式会 `EPERM`，还没到 facet 构建就失败 | 与 source publication 一致使用 junction；测试 runner 的日志名同时兼容两种路径分隔符。Windows 移除正在使用的 source link 仍按 Roam 规则在下一次启动完成。 |

## 接口与发行规则

1. 服务声明在 `contract.ts` 或领域 contract；有资源的 API 用 Thing ticks，实例级私有 API 用 owner admission。参数和返回类型优先使用 Chord Schema。原版的字符串内 JSON 只留给旧 contract；新增返回值用结构化类型，不悄悄改变现有版本。Web-only 类型放 `contract.web.ts`（Web 注册表不能拿来做 Server 协议）。
2. Worker 接入使用 Roam Harness / Durable，不能假设 Worker 可直接读取 Server 私有单例；已存在的操作按其权限提供 API，不为了凑每个插件一个 Agent Tool 而给代理更多权限。消息、事件和注册名用插件 maker 命名空间；可选消费者先判断能力再调用。
3. Server 拒绝使用 `invalid` / `forbidden` 或已声明的结构化拒绝；传到 Web 的错误不用包含凭据、私有 SQL、日志或路径。日志仅留诊断信息。项目位置、Machine 以及 Pi 根目录由 Roam 提供，不硬编码用户目录。
4. 支持独立源不代表已经对 npm 发布。宿主 API 的可用范围和确切开发版本明确写进 manifest/包；不要跨插件导入私有文件。数据迁移沿用 Chord schema 版本与显式迁移；验证 `关闭 → 重启 → 启用` 与 `移除源 → 重新安装 → 读旧状态`。新策略不在启动器里隐式写用户配置。

## 验收口径

`apps/roam/test/pihub-lifecycle.test.ts` 的交付矩阵只包含 `forge.ui`、`forge.git`、`forge.usage`、`forge.sessions`，通过真实 Control 命令逐个安装、停用、重启、启用、移除、重装。组合用例关闭 `forge.ui` 后，用已认证的 Chord client 直调 Git、Usage、Sessions 的业务 contract，并检查会话面板在重启与源重装后仍可读取。Web 交互另外验证；其余迁移插件不纳入本轮交付。根 `npm run check` 覆盖宿主；各 Forge 源独立使用自身的 `check` 和测试脚本。

尚未覆盖真实供应商/OAuth 续期、任务在卸载时的长周期隔离、所有插件组合的穷举、签名安装包的 Windows 交互验收。对已发布宿主的 npm 安装还需另外验证：该发布版的 Windows source discovery 和嵌套 `node_modules` 下的 plugin test loader 曾阻塞单包测试；本次真实加载验收在 PiHub fork 上运行。
