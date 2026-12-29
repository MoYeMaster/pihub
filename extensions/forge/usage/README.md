# 用量中心

不注册任何 Pi Roam 条目（东西/thing kind）：全部功能通过 Pi Roam 的扩展点挂在现有界面上——快捷条目卡片的「模型供应商」分组底部有仅实例所有者可见的「使用情况」入口（Forge UI 的 `RailShortcutItems`，`after: "pi.providers."`），模型供应商条目右侧有额度，聊天输入框底栏模型/思考强度旁有当前模型的供应商额度。

- 「使用情况」窗口：打开即自动读取会话（顶部位置选择默认「全部」：Pi 根下「全局」直接建的会话与各项目的会话合计）；也可只选「全局」或某一个项目；顶部是严格一整年（365 或 366 天，按周对齐，月份/星期标注）的 GitHub 风格热力图，灰格为无记录，点格子按当天筛选；窗口加宽到能完整显示整张热力图，不需要横向滚动。
- 下方「模型使用情况」表可按 全部 / 按日 / 按周 / 按月 统计，并可按会话、供应商、模型、起止日期筛选：
  - 「全部」（无日期筛选时）直接读取 Pi Roam 的 `pi.usage` 账本（每个对话的 models 与 tools 合计），包含工具调用步骤、压缩摘要、prompt cache 预热与工具用量，与 Pi 内部记账一致；
  - 按日 / 按周 / 按月与日期区间按消息时间戳统计（含所有模型调用步骤）。
- 聊天界面输入框下方那栏（模型与思考强度）旁边显示当前所选模型的供应商余额/额度，样式与「模型供应商」列表一致（同样点击刷新、悬停看详情）：通过 `ComposerParts` 的 `footer` 槽注册；读取会话所选模型的供应商，服务端按供应商条目解析类型（`UsageQuota.checkProvider`）；查询不到或还没选模型时不显示，不画 `!`。
- 打开会话时，进行中的主任务和子任务会按实际使用的供应商账号自动刷新额度：无缓存时立即查，之后距该账号上次查询结果满 1 分钟再查。同一账号共用缓存和在途请求；任务结束或离开会话后停止定时查询，仍可手动刷新。
- 「模型供应商」列表里每个供应商条目右侧显示额度（仅使用 Pi Roam 自己保存的供应商凭据，查询不到就不显示；查不了显示圆圈 `!`；悬停卡片显示 `5h 0% 2h5min后重置`（不足 1 小时显示 `35min后重置`；悬停卡片打开时倒计时独立更新，刷新失败也保留上次额度与重置时间） / `每周 69% 6d14h后重置`，点击刷新）：
  - DeepSeek：余额；OpenRouter：积分；OpenAI Codex（ChatGPT Plus·Pro）：5h、周额度；Anthropic：5h、周额度。
- 服务端按供应商条目的 ID 选择所保存的登录，不读取配置文件里的值，也不执行命令。同类型有多条记录时，旧的按类型查询会拒绝，不会猜选账号。OAuth 凭据的读取、续期和写回统一由 Roam 原生 Providers 处理。
- 「使用情况」的数据由服务端 `UsageStats.scan` 直接从 Pi Roam 的存储只读汇总（不需要启动会话 Conversation Worker）：
  - 工作区树（「全局」与各项目、各会话）读自服务端 `server/store.sqlite`；
  - 每个会话的用量读自其 worker 存储 `workers/<session>/store.sqlite` 里的 `pi.harness.durable:entries`（只解析带 `"usage":{` 的条目）和 `pi.usage` 账本文档；
  - 结果按会话持久缓存在数据目录的 `cache/forge.usage/stats-v1.json`：存储文件（db 与 WAL 的 mtime/size）没变就直接用缓存；变了只读新增的 entry（按 entry id 增量），`pi.usage` 账本随该次读取一起刷新；
  - 每次扫描最多花约 120ms（`SCAN_BUDGET_MS`），没读完时回答 `more: true`，页面隔 250ms 再调一次接着读（受控并发、按需加载，一次只有一个请求在途）；
  - 页面保留上一次的回答：再次打开「使用情况」先用内存里的数据画热力图和表格，同时在后台增量刷新；切换「全部 / 全局 / 项目」不重新查询；
  - 扫描回答里带 `timings`（`tree`/`read`/`cache`/`total` 毫秒、`sessionsRead`/`sessionsCached`），以 `[forge.usage] scan` 打印到浏览器控制台便于诊断。
- 供应商额度显示使用原生 `CodingRailRows.line`；聊天额度使用 `ComposerParts.footer`。报告使用原生 `SheetFrame` 和 `useSheet`，浏览器返回可关闭。报告入口挂在 Forge UI 的快捷条目卡片；其余功能无需安装 `forge.ui` 。

## 兼容范围与发布限制

- 额度查询依赖本 fork 的 `pi.providers` 服务端接口 `StoredProviderAuthorization`。接口只解析签入供应商默认地址时保存的登录，原生模型请求和额度查询共享同一个刷新租约。额度查询失败时只返回简短错误，不返回凭据或供应商响应正文。
- `stats.ts` 和 `vault.ts` 仍是 Roam 1.12.0 存储适配器，分别读取用量账本及供应商身份。SQLite 内部表和列没有跨版本保证。已发布的上游 1.12.0 不包含本 fork 新增的授权接口。
- 续期、并发和失败用模拟凭据验证。真实供应商的额度响应仍需另行验收。

## 测试

`npm test` 检查供应商选择、SQLite 样本与账本增量扫描及归档；`PI_ROAM_BROWSER_TESTS=1 npm run test:page` 用实际 Chromium 检查快捷条目卡片中「模型供应商」分组的入口、所有者权限和 Back。需要时令 `CHROMIUM_BIN` 指向浏览器。fork 源码测试使用工作区的 `--conditions=source`，无需在插件内安装 npm 依赖。
