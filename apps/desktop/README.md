# Pi Roam Desktop

独立的 Tauri 2 桌面客户端。React 管理本机实例，Rust 调用 `pi-roam`，不替换已有原生客户端，也不直接读写实例数据库。使用 Tauri 的 `unstable` 多 WebView API：每个无边框窗口有一个本地标题栏和管理面板，另一个 WebView 只加载当前实例。只有本地面板能发出管理命令。

## 开发

准备 Node.js 26.15.1+、Rust stable 和 [Tauri 2 系统依赖](https://v2.tauri.app/start/prerequisites/)。Windows 推荐 MSVC 和 WebView2；macOS 需要支持 Navigation API 的系统 WebKit；Linux 需要 WebKitGTK 4.1 和支持 AppIndicator 的桌面环境。WebView 必须支持 Pi Roam 页面用到的浏览器 API。

在仓库根目录执行：

```sh
npm ci --ignore-scripts
npm run build
npm run dev -w apps/desktop
```

开发版用 `node --conditions=source apps/roam/src/bin.ts` 操作当前用户的真实实例。前端在启动前构建；修改 React 后重新运行开发命令。测试停止和重启请新建专用实例，不要停止正在使用的 Pi。

```sh
npm run web -w apps/desktop
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
npm run desktop:build -w apps/desktop
```

在各目标系统上分别打包，产物在 `apps/desktop/src-tauri/target/release/bundle/`。安装包不含 Pi Roam 服务端。发布版需要先安装 CLI：Windows 默认 `%LOCALAPPDATA%\Pi\install\bin\pi-roam.cmd`，macOS/Linux 默认 `~/.local/bin/pi-roam`。两种版本都支持用 `PI_DESKTOP_CLI` 指定绝对路径；登录自启时也应能访问该路径。

## 系统运行环境

只使用系统已有的 Node.js、npm 和 Git，不安装或更新系统工具。管理面板的“运行环境”可检测工具和默认 CLI。选择可信仓库根目录（包含 `apps/roam/src/bin.ts`）后可检测该源码、安装依赖、构建或快进更新源码。每个操作单独确认，更新不会自动安装依赖、构建或重启服务。检测源码也会执行该目录的 CLI。

“新建实例”和“配置”里的源码目录是每个实例独立的设置，与数据目录不同。留空使用默认 CLI；保存后重启实例才会切换服务端代码。已打开实例时，管理面板作为独立的本地 WebView 浮在模糊的页面上，关闭面板不会卸载原页面。

## 使用

- 启动时显示管理面板。标题栏左侧“新建”打开另一个应用窗口。“打开”在当前窗口载入实例；右侧下拉菜单可改用默认浏览器或独立应用窗口。新登录链接会替代该实例之前尚未使用的所有者链接。
- 标题栏“管理”在实例和面板间切换，保留页面状态，不会重新查询列表。“刷新”只刷新当前页面或列表。双击标题栏空白区域最大化或还原，右侧全屏按钮切换全屏。
- 默认实例来自 `pi-roam list --json`。新建时可选择空目录或填写新的绝对路径。桌面端在应用配置目录的 `directories.json` 保存名称到目录的映射，使用 `--dir` 操作并通过 `status` 查询。请勿与命名实例重名。备注仅用于桌面端显示。
- 端口和“随桌面端启动”保存在管理窗口的本地存储，不覆盖服务端配置。留空时不传 `--port`；恢复默认端口请先停止再启动。重启或停止会让所有显示该实例的窗口返回管理面板。
- “登录系统后在后台启动”控制桌面端，默认不注册。单独勾选实例的“随桌面端启动”才会在桌面端载入时启动该实例。开发版和安装版不要同时注册登录启动。
- 关闭最后一个窗口会隐藏到托盘。通过托盘菜单或再次启动应用恢复。在托盘“运行中的实例”中点选“停止 名称 :端口”会停止该服务端。通过外部 CLI 改变运行状态后，请在托盘或面板手动刷新。退出桌面端不会停止实例。
