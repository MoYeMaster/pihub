# Forge Preview

只读预览，无需 Office 服务。仓库根目录运行 `npm --prefix extensions/forge/preview ci --ignore-scripts --omit=dev`，在 Pi Roam 的 Plugins → Add plugin 选择 `extensions/forge/preview` 的绝对路径。已经安装的 Forge UI 需要重新应用变更。会话文件面板不依赖 Forge UI 或 Editor。

Forge 项目标签和会话文件面板都通过 `pi.files` 检查读取权限。项目标签复用原生图片（PNG、JPEG、GIF、WebP、AVIF、BMP、ICO）、音频（MP3、M4A、AAC、WAV、FLAC、OGG、OGA、Opus）、视频（MP4、M4V、MOV、WebM、OGV）和 PDF 查看器；能否播放取决于浏览器解码支持。即使不安装 Preview，更新后的 Forge UI 也可以显示这些原生预览。

本插件向两个入口增加以下预览，均在浏览器中处理。单文件上限 24 MiB。加载失败时可下载原件。

- DOCX：正文、表格和内嵌 PNG/JPEG。
- XLSX：选择工作表，显示单元格原始值和公式缓存，不重新计算。每表最多 300 个有记录的行、前 52 列，每个单元格最多 512 个字符。日期可能显示为数字。
- PPTX：按演示顺序选择幻灯片，查看文本、表格和内嵌 PNG/JPEG。
- Office 为内容提取，不保留精确排版、图表、动画或批注。不支持旧版 DOC/XLS/PPT 或加密文档。最多读取 100 张表或幻灯片，解压内容预算 32 MiB，单个 XML 上限 8 MiB。
- GLB、glTF、OBJ、STL：Three.js 静态模型，可旋转、平移、缩放、重置视角。需要 WebGL 2。只读取当前文件；不拉取外部纹理、材质或缓冲区，不支持 Draco 压缩。OBJ 和 glTF 可切换到源码，预览读取的是磁盘版本。

开发：类型检查需要 `@types/three`。使用仓库根目录的宿主和 TypeScript，执行 `node_modules/.bin/tsc -p extensions/forge/preview`。浏览器测试从 `apps/roam` 运行 `npm test -- ../../extensions/forge/preview/test/preview.test.tsx`。
