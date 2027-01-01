# PigHub Android 测试版

轻量系统 WebView，Android 8+。请先更新 Android System WebView，需支持 Navigation API。手机只打开电脑上的 Roam，Agent、插件和会话仍由电脑托管。手机布局来自服务端的 `extensions/forge/ui`，只更新 APK 不会更新工作台。

## 首次连接

1. 电脑端安装本分支的 Forge UI 文件夹源，已安装时更新源并在 Roam 确认已启用。没有 Forge UI 时仍可用原生页面。
2. 如果已有受信任的 HTTPS 反向代理和可达的 Roam 地址，直接用该地址。局域网示例：让手机通过局域网 DNS 将 `pi.home.arpa` 解析到电脑。电脑上同机代理到默认的回环监听端口，保留 Host 和 /chord 的 WebSocket 升级。只允许可信内网访问代理端口。无需给裸 Roam 端口开入站规则。
3. 在电脑 Roam 的 Public address 添加主机名 `pi.home.arpa`。新实例也可 `pi-roam start --public-host pi.home.arpa` 临时允许。以实际实例的端口和名称为准。若使用非默认 HTTPS 端口，主机名和地址都要带端口。
4. 同机 Caddy 示例（电脑上另行配置）。手机必须信任证书，内部 CA 只安装核对过指纹的根证书，绝不分享私钥。App 使用系统和用户安装的 CA，拒绝明文 HTTP 和错误证书。

```Caddyfile
pi.home.arpa {
    tls internal
    reverse_proxy 127.0.0.1:8799
}
```

5. 电脑在 Forge 工作台左下「设置 → 连接我的其他设备（扫码）」打开 Roam 原生设备链接和二维码（或使用 Your settings → Sign-ins and security → Sign in another device）。检查二维码的站点为手机可达的 HTTPS 站点，在 10 分钟内用 App 的「扫描配对二维码」扫码，确认服务器地址；也可粘贴完整链接。相机仅在扫码界面使用，不保存照片。邀请其他用户仍需从 Roam 原生邀请入口创建用户邀请，不要与个人设备链接混用。链接相当于本人权限，勿转发。以后用站点地址连接。登录状态由 Roam 在 WebView 站点存储中维护，连接设置只记住最近的源。需要撤销时在电脑 Sign-ins 中结束该登录。
6. App 限制主窗口跨站跳转，跨站 OAuth 流程请改用上述设备链接。网络中断后工作台由 Roam 恢复连接，首屏加载失败可点重连。切换实例会关闭当前页面，请先保存修改。

## 工作台

在 Coding 应用中，小于 48rem 的窗口使用横滑底栏。点击活动展开全宽面板。项目内文件、条目和会话复用项目标签，在列表与标签间切换。跨项目对话沿用 Roam 原生路由。系统返回关闭当前抽屉或回到上一个页面。较宽窗口继续显示桌面分区。Usage 等快捷项按已启用的插件和用户权限显示。

## 构建

Linux 构建机安装 JDK 17 或 21、curl、zip、unzip、Android SDK platform 35 和 build-tools 35.0.0，设置 ANDROID_HOME，在仓库根目录运行 `bash apps/android/build.sh`。输出 `apps/android/build/PigHub-test.apk`。构建会下载并验证固定版本 ZXing Core 3.5.3（Apache-2.0）用于本地扫码。每次测试构建使用临时签名，换包须卸载旧版并重新登录。卸载会清空本机的站点存储，先保存草稿。
