# 项目文件

请在本地可信项目内创建条目。使用项目默认 Machine 和目录，要求本人持有 Machine Use 权限。

`project-files.ts` 提供独立的 `ProjectFileWrites` v1 RPC（创建、重命名、复制/移动、删除）。需要项目编辑权限及 Machine Use。Forge UI 仅在 Explorer 已启用并在原生 Components 注册表提供能力时调用；未启用时列表和预览由 Roam Files 提供。
