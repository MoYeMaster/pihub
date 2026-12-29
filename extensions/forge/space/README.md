# Forge Space

PigHub 的项目工作空间。安装本目录 `extensions/forge/space`（插件 ID `forge.space`）。同时启用 `forge.ui` 后，从项目「新建」菜单创建「项目看板」或「资源画布」；它们是独立的项目条目，可从项目树重新打开，各自占用一个标签。未安装 Forge UI 时仍可通过 Roam 的原生条目入口创建和打开。

## 项目看板

- 拖卡片手柄移动任务；放到卡片上插入该卡片之前，放到列上追加。也可用状态选择器和上移按钮操作。按优先级分组时只支持跨列拖动，不调整组内顺序。
- 「编辑列」支持重命名、追加列和移除末尾空列。前三列的工作流含义固定为待办、进行中、已完成。进度统计使用全板任务数，不随筛选变化。
- 详情支持 Markdown、优先级、标签、截止日期、子任务和关联会话。可按标题、详情及标签搜索、按优先级筛选与分组。

## 资源画布

资源画布参考了 [WhiteTowerAI/ohmygame](https://github.com/WhiteTowerAI/ohmygame) 的资源卡片、端口连线与分组框交互，未复用 `forge.project` 的画布实现。看板和资源画布在项目树与标签栏使用各自的图标。
选中单个节点或一条连线后按 Delete 可删除，并可撤销；不会删除源文件。

- 双击或右键空白处添加节点。所有节点都直接放在指针位置，可立即拖动；内容、文件和项目关联可稍后编辑。已有便签仍可查看和编辑；拖标题移动，拖右下角调整尺寸。拉框或 Shift 点击标题可多选；「组合」会画出分组框，拖动组名可整组移动。
- 从卡片右侧端口拖向另一卡片左侧端口，或依次点两个端口，即可连线。点击连线后可断开。
- 滚轮平移、Ctrl＋滚轮以指针为中心缩放。「平移」切换手形拖动模式，「适应内容」将所有节点纳入视野。旧笔迹保留在原数据中，但不显示，也不能新建。
- 支持 Markdown、便签、可勾选清单、文件、项目会话与项目条目。任务看板、Roam 白板和 Markdown 文档默认嵌入；其他条目可展开原生视图（若支持嵌套）或打开链接，画布不会递归嵌套。
- 可拖入 Forge 文件管理器里的文件引用，也可从系统文件管理器拖入单个文件后确认上传。资源节点保存机器和路径，不保存文件内容；移除节点不删除文件。预览接近可见区才加载，音视频按播放请求加载。3D 预览目前只支持小型 OBJ 线框，其他格式可下载。本机上传的图片可生成独立缩略图，画布只保存缩略图路径；已有的较大图片按需加载原图。
- 当前标签页内可撤销、重做最近 30 次操作，包括创建、删除、连线、位置、尺寸、内容和分组修改。存在并发修改时，撤销不会强行覆盖节点或删除新增连线。

## 权限与 Agent

内容用 Roam 的 Thing 持久化：Viewer 可读，Participant 可改，Editor 可创建。任务与节点修改检查版本，组合移动按批提交。关联 ID 和文件路径对能读取画布的人可见，但不授予额外权限；渲染 Thing、预览或读取源文件仍走 Roam 对该资源的授权。

Agent 工具命名空间为 `forge__space__board`（`make`、`list`、`add`、`change`、`move`）和 `forge__space__canvas`（`make`、`list`、`note`、`put`、`organize`、`connect`、`read-text-resource`）。`read-text-resource` 只读取已引用文件的前 32 KiB UTF-8 文本，且需要 Canvas 的读权限及 Agent 在目标机器的 Work 权限。其他关联内容仍用 Roam 原生工具。

旧 `forge.project` 仍独立存在，不自动迁移或改写其数据。看板仍可导入兼容的旧版 Forge 看板 JSON；资源画布不提供旧版画板图元导入。单看板最多 500 个任务，单画布最多 600 个节点。

## 验证

从源码 checkout 运行时，请使用根工作区的 Roam 和 Node 类型定义。如果安装过 `extensions` 的独立编辑器依赖，请用干净 checkout 验证，避免 `extensions/node_modules` 里的发行版 Roam 遮蔽根工作区的源码版本。

```sh
cd apps/roam
npm test -- ../../extensions/forge/space/test/server.test.ts ../../extensions/forge/space/test/features.test.ts ../../extensions/forge/space/test/worker.test.ts ../../extensions/forge/space/test/read-resource.test.ts ../../extensions/forge/space/test/graph-geometry.test.ts ../../extensions/forge/space/test/project-page.test.ts
```

浏览器用例需设置 `PI_ROAM_BROWSER_TESTS=1`，必要时通过 `CHROMIUM_BIN` 指定 Chromium 系浏览器。
