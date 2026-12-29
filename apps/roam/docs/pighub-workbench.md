# PigHub 原生工作台迁移与验收

基线 96ac0e46。按下表逐层迁入，保留 Roam 的模型、路由、权限和视图生命周期。

|原界面与状态|宿主边界|验收|
|---|---|---|
|rail、activity、shortcuts、folders、tree|pi.coding RailView / RailFootView、原生 sections 与 rows|折叠重开、跨项目、分组、拖动、快捷条目、收件箱、插件详情|
|TitleBar、recent、project creator|chrome 标题栏与 coding 工作区|前进后退、搜索、新建、本机目录、手机回退|
|dock、splitter、tabs、draft、utility|layout 与 coding 会话|双区、浮窗、重载全屏、文件与白板、独立草稿、关闭与恢复|
|chat actions、links、timeline、tokens、steps|transcript 行及会话|子代理返回、步骤展开、标记、费用、引用、跳转|
|settings、context menu、dialog、location|preferences、things、environments|设置层级返回、Esc、右键、窄屏关闭、权限拒绝|
|theme、tooltip、空白、错误|Elanor 语义变量与全局工作台样式|明暗主题、中文英文、数字、窄屏、键盘焦点|
|Git、Editor、Explorer、Space、Usage、Pigdev|原生视图、组件、注册表|单独启停、重启、Diff、文件读写与只读降级、条目、配额和语言服务|

保留 pageSlot 原命名空间、版本、解析器、工作区键和历史文件名。升级前移除旧的外部 UI 源，保留用户目录。Windows 文件夹选择的服务代码仅迁址，不改权限和实现。

## 上游同步

以 plugins/coding/workbench 为定制目录。先在独立分支合入上游，通过 git diff 检查 coding、chrome、layout、things、transcript 的接口变化，优先沿用上游模型和组件。业务插件只从 /v1/web/coding 导入公开注册表。禁止复制宿主注册表定义。同步前后用同一份脱敏设备偏好和测试项目核验上表，运行 npm run check、npm run check:forge、npm run build:offline 和 Roam Chromium 测试。不得覆盖用户数据、重建数据库或更改加载器。

## 升级与回归

先在旧版本的插件管理中移除单独安装的 UI 源，保留其他插件和设备数据，再同步升级宿主与业务插件。不要清除站点存储。旧版 `forge.ui` 仍用作 pageSlot、草稿、文件面板标识及设置同步的兼容键，不需要安装同名插件。保留旧的样式类名和菜单区域属性以兼容现有插件。若需回退，一并恢复原来的宿主和插件版本，在插件管理中重新添加旧 UI 源。

[扩展契约与交互说明](../plugins/coding/workbench/README.md) · [桌面深色](pighub/desktop.png) · [手机浅色](pighub/phone.png)

在仓库根目录安装依赖、完成离线构建后，使用适配当前平台的 pi-env 和 Chromium 运行以下命令。若使用预构建的 pi-env，将 PI_ROAM_PI_ENV_DAEMONS 指向包含可执行文件的目录。截图由隔离测试项目生成，不涉及实际用户数据。

```sh
export FORGE_GIT_TEST_PLUGIN="$PWD/extensions/forge/git"
export FORGE_EXPLORER_TEST_PLUGIN="$PWD/extensions/forge/explorer"
export PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/usr/bin/chromium
export PIGHUB_SHOTS="$(mktemp -d)"
cd apps/roam
npm test -- test/pighub-viewport.test.ts test/pihub-chat-dock.test.ts test/forge-rail-layout.test.ts test/forge-lifecycle.test.ts \
  plugins/coding/workbench/test/git-optional.test.ts plugins/coding/workbench/test/rail-tree.test.ts \
  plugins/layout/test/pane-layout.component.test.tsx ../../extensions/forge/usage/test/rail.test.ts \
  ../../extensions/forge/space/test/project-page.test.ts
npm test -- ../../extensions/forge/git/test/{dialogue-anchor,worktree,patch-cache}.test.ts
```

以上自动用例覆盖测试数据的刷新、重启和插件重装。发布前另在 Windows 验证系统目录选择，在实际供应商账号验证额度和认证，并用脱敏旧用户配置核对分组、草稿与标签恢复。上表是验收清单，并非所有项目均已自动化。
