# Pi Roam Desktop

独立的 Tauri 2 桌面客户端。React 管理本机命名实例，Rust 调用 `pi-roam`，不替换现有原生客户端，也不直接读写实例数据库。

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

## 使用

- 列表来自 `pi-roam list --json`。打开运行中的实例时，Rust 通过 `start --pi <name>` 获取一次性登录链接；该实例之前尚未使用的所有者链接会失效。重复打开会聚焦已有窗口。
- 端口和“随桌面端启动”保存在管理窗口的本地存储，不覆盖服务端配置。留空时不传 `--port`；恢复默认端口请先停止再启动。重启或停止会关闭对应的 Web 窗口。
- “登录系统后在后台启动”控制桌面端，默认不注册。单独勾选实例的“随桌面端启动”才会在桌面端载入时启动该实例。开发版和安装版不要同时注册登录启动。
- 关闭管理窗口会隐藏到托盘。通过托盘菜单或再次启动应用恢复。退出桌面端不会停止实例；要停止服务，请在管理窗口显式停止。
