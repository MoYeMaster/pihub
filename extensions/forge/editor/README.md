# Forge Editor

Forge Editor 用 CodeMirror 6 替代本地项目中可编辑文件的静态文本预览，并用 Milkdown Crepe 提供 Markdown 可视编辑。媒体、二进制、超出 512 KiB 的文本、远程机器及权限不足的文件继续使用原生预览。

## 安装

在仓库根目录执行 `npm --prefix extensions ci --ignore-scripts --omit=dev`。在 Roam 的 **Plugins → Add plugin** 选择 `D:\pihub\extensions`；也可以用 CLI 安装这个目录。该来源包含 `forge.editor` 和可以独立开关的 Pigdev 语言插件：`pigdev.csharp`、`pigdev.godot`、`pigdev.godotscript`、`pigdev.json`、`pigdev.yaml`、`pigdev.html-css` 和 `pigdev.javascript-typescript`。不要单独添加这些子目录。不需要 `forge.ui`；如果已启用它，Forge 的项目文件标签也会使用编辑器。

## 编辑

从项目文件树或会话的文件链接打开 UTF-8 文件。需要当前工作区的编辑权限和 **This device** 的 **Use** 权限；只可编辑项目目录内的文件。切换多个文件标签会保留各自的编辑和撤销历史。在原生 Files 面板，双击临时标签可将它固定，避免下次打开文件时替换该标签。用标签右侧的保存图标或 `Ctrl+S` / `Cmd+S` 保存；快捷键可在设置中修改。撤销、重做和 Diff 在编辑区的右键菜单中。Diff 比较缓冲区与磁盘版本，不替代 Forge Git 的提交或暂存 Diff。

源码区顶部显示文件路径，右侧缩略图可点击或拖动滚动，并标出当前可见范围。将鼠标停在符号上可查看语言服务器提供的类型和文档；没有悬停支持的语言不会显示卡片。用 `Tab` 增加缩进，`Shift+Tab` 减少缩进；缩进导线本身不改动文件内容。

Markdown 默认在可视模式打开，也可以切换到源码模式。两种模式共用同一个文件缓冲区和保存规则，磁盘上仍是普通 `.md`。含有可视模式不能可靠保留的结构（例如 YAML front matter 或原始 HTML）的文件使用源码模式。

编辑器在切回标签、窗口获得焦点和标签可见时检测外部修改。文件没有本地编辑时自动加载新版本；有本地编辑时保留它们并显示冲突。可以查看 Diff、采用磁盘版本，或确认用当前缓冲区覆盖已看到的磁盘版本。保存时服务端再次检查原始字节的版本，并用同目录临时文件替换目标；不支持原子比较并替换的文件系统仍有最后一次检查到替换之间的短窗口。未保存内容不跨刷新、重启或插件切换保留。

## Roam 文档

启用 Forge Editor 后，有编辑权限的 Roam「文档」默认打开同一个可视 Markdown 编辑器，也可切换到源码。修改仍通过原有的协作会话自动保存，不写入项目文件。点「完成」返回原有阅读和评论界面；仅有阅读权限时直接显示阅读界面。

## 语言服务器

启用对应的 Pigdev 插件后，插件可在首次需要语言服务时，通过 npm 把固定版本工具安装到当前 Pi 的数据目录。本过程不运行 npm 生命周期脚本、不修改项目的依赖清单。服务器进程按需启动，空闲文档关闭后退出。可用的语义补全、诊断和定义跳转取决于语言服务器。支持定义的语言可以跳转（`Ctrl` / `Cmd` + 点击、`F12`，或编辑区底部的按钮）；跳转只打开本项目内的文件。设置 `FORGE_EDITOR_AUTO_INSTALL=0` 可关闭自动下载，已安装的语言服务器仍可复用。

其他可信 Roam 插件可通过 `contract.server.ts` 的 `lspProvider` 注册语言：按扩展名选择，解析项目根目录，返回 stdio 或 IPv4 回环 TCP 启动描述。宿主不会执行从网页提供的命令或连接网页提供的端口。`contract.web.ts` 的 `EditorLanguages` 接受解析器名称或声明式高亮规则，不要求贡献者安装另一份 CodeMirror。完整示例见 `extensions/pigdev/godotscript`。

### C# 和 Godot C#

启用 `pigdev.csharp` 后，`.cs` 文件可直接高亮。语义功能需要 .NET 10 SDK。首次使用时插件从 NuGet 自动安装固定版本的 Roslyn Language Server 到 Pi 数据目录的 `forge-editor` 缓存，不需要全局安装。`FORGE_EDITOR_AUTO_INSTALL=0` 禁止下载；也可用 `PIGDEV_ROSLYN_PATH` 指定自己的服务器可执行文件或 DLL 绝对路径。Roslyn 使用 MSBuild 加载项目，只在可信项目中启用。

从当前文件向上查找到工作区边界，优先加载目录中唯一的 `.sln` 或 `.slnx`，否则加载最近的 `.csproj`。额外启用 `pigdev.godot` 后，最近的 C# 项目目录同时含 `project.godot` 时，优先加载该目录的 `.csproj`。请先用 Godot .NET 版生成项目并还原依赖。GDScript 仍由 `pigdev.godotscript` 提供。
