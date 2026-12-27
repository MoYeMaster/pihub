# PiHub · Forge 插件与 Windows 桌面

PiHub 在 Pi Roam 与 pi-coding-agent 的现有运行时上维护 Forge 扩展，不另建 Agent、插件加载器、权限系统或数据库。此目录的八个子目录是八个独立的 Roam 插件源；**安装时选择单个子目录，不安装本目录**。

| 目标 | 选择 |
| --- | --- |
| 本轮交付 | `ui`、`git`、`usage`、`sessions`；按需安装，不互相强制启用 |
| 不在本轮范围 | `explorer`、`project`、`runtime`、`shell`；保留迁移状态，不纳入本轮验收或默认安装。没有 `explorer` 时，UI 的文件列表、刷新和预览仍可用；侧栏自定义文件变更入口不启用。 |
| 原生 Windows 窗口和托盘 | [Windows 桌面壳](../../apps/roam-windows/README.md) 的 PiHub 模式；不需要打开浏览器 |

## 开发与一次性配置

1. 从仓库根目录执行 `npm ci --ignore-scripts`、`npm run hydrate:model-data`、`npm run build`。使用 Node ≥ 26.15.1。Windows 需要与宿主匹配的 pi-env daemon；详见 [Roam 开发说明](../../apps/roam/docs/developing.md)。根目录的依赖用于开发和加载此 checkout；不要在八个子目录里再安装一份宿主。独立 npm 包验证应复制到另一个目录，避免测试误解析到子目录中的第二份 Roam。
2. 按桌面文档配置 `PIHUB_NODE`、`PIHUB_ROAM_CLI`，并用 `Pi.exe --pihub` 打开现有 Roam `default`。如果原来用的是命名或目录实例，给快捷方式追加同样的 `--pi <name>` 或 `--dir <path>`。配置和聊天记录由该 Roam 实例直接共享，不复制数据。
3. 首次配置时启用想要的插件：在 PiHub 窗口内，从原生 Plugins 页的 **Add plugin** 选择单个插件的绝对目录，例如 `D:\pihub\extensions\forge\git`。开发者也可以在仓库根目录通过原生 CLI 安装（要求 PiHub 已运行）：

   ```powershell
   $target = @('--pi', 'default') # 改为 PiHub 快捷方式选用的实例。
   node --conditions=source apps/roam/src/bin.ts plugin install (Resolve-Path 'extensions/forge/git').Path @target --yes
   node --conditions=source apps/roam/src/bin.ts plugin list @target
   ```

4. 停用与卸载是两回事：在 Plugins 页 Switch off 或用 `plugin off forge.ui` 关闭自定义界面，原生 Roam 界面仍在；`plugin remove <source>` 移除安装源但保留数据。在 Windows，Roam 可能要求重启才能移除运行中的目录链接；如果服务端由 PiHub 启动，可以用托盘重启；否则通过启动它的程序重启。移除源不是清理历史或卸载 npm 包。先备份 PiHub 数据，再做存储升级或永久删除。

插件从文件夹源安装时由 Roam 原地加载。不要删除这个目录来模拟卸载；发布时应以每个插件的包或源码目录为单位。尚未发布独立 npm 包或签名的 Windows 安装包。

如果生成模型数据时 `models.dev` 无法访问，可先从与 checkout 同版本的已发布 `@earendil-works/pi-ai` 包取得 `dist/providers/data/`（包含 `.manifest.json`），原样放到 `packages/ai/src/providers/data/`。先运行 `npm run check:model-data` 验证，再运行 `npm run build:offline`。pi-env 的 `bin/` 也可使用同版本 `@earendil-works/pi-env` 发布包；不要把这两种生成数据提交进 Git。

## 验证

```powershell
# 需 Git 可执行文件；PI_ROAM_PI_ENV_DAEMONS 如需覆盖，指向 pi-env 的 bin 目录。
npm run check:pihub
npm run test:pihub
```

此测试仅覆盖 `ui`、`git`、`usage`、`sessions`，使用临时 Pi 与真实 Roam 插件控制命令，不接触用户现有 Pi，也不打开浏览器或调用在线模型及供应商。各插件自身测试及兼容性边界见 [架构审计](AUDIT.md)。
