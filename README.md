# 萤光

一个不用服务器、不用账号的局域网聊天。房间开在某个人的手机里，同一个 wifi 的人填个地址就能进去聊。

## 下载

安装包在 [Releases](https://github.com/xingchuan-awa/yingguang/releases/latest) 里，文件名 `yingguang-0.08.apk`，150K。

安卓 5.0 以上。装好打开就是房主，不用装别的。

## 它是什么

聊天室不该需要一个中心服务器。萤光把房间直接开在房主的手机上：房主的手机跑一个小服务，其他人连过来。没有注册、没有云端存档，房主关掉 App，房间就没了。

- **安卓 App**：WebView 外壳 + 内置的 Java 服务端，装上就是房主，不用额外装任何东西
- **网页前端**：一套 HTML/JS，App 里那份和浏览器里那份是同一份代码
- **DSH 插件**：给 [DeepSeek Harness](https://github.com/deepseek-ai) 用的，装上以后房间里的 AI 是一个带记忆的真 agent，不是套壳模型

## 怎么用

**只想进别人的房**

1. 装 Releases 里那个 `yingguang-x.xx.apk`
2. 问房主要一个地址（形如 `192.168.1.20:8088`）
3. 填进去，点「连上」

不用注册，不用别的软件，不用懂命令。

**想自己开一间**

1. 装 App 打开
2. 往下拉「想自己开一间」，点「在这台手机上直接开」
3. 把页面上显示的地址发给别人

房间在 App 里跑，前台服务带一条通知，锁屏不容易被杀。

> 0.07 及更早的版本要在 Termux 里跑 Node 服务。0.08 起服务端已经用 Java 重写进了 App，Termux 那条只在 `服务端/` 目录里作为参考保留。

## 构建

不需要 Gradle，脚本直接调 `javac` / `d8` / `aapt`。

需要：JDK 8+、Android SDK 的 `build-tools`、`android-23` 平台的 `android.jar`、R8。

```
cd app
bash build.sh
```

出来的包在 `app/yingguang.apk`。

出包前把 R8 的 `r8.jar` 放到 `app/tools/`（这个文件 21M，没进仓库）。

改了网页要同步一份到 `app/assets/yg/public/`——App 里的网页是从 assets 读的，不是从下载目录读的。

## 目录

```
app/            安卓外壳
  src/            Java：外壳、服务端、前台服务、平台适配
  assets/         打进 APK 的网页 + 首次打开那页 + 插件包
  res/            图标
  AndroidManifest.xml
  build.sh        出包脚本
服务端/           Node 版服务端（完整版，AI 转发在这儿）+ 网页前端
插件/             DSH 插件，装上房间里的 AI 才是你的 agent
文档/             对外介绍、接入说明
```

`app/assets/yg/public/` 是 `服务端/public/` 的副本。改前端改后者，再拷过去。

## 限制

- 只在同一个局域网里能用（同一 wifi / 热点），不能跨网
- 房主的 App 被系统杀掉，房间就没了
- 没有云端存档，聊天记录只在内存里
- 房间里的 AI 需要 DSH + 插件，普通用户不装也能聊，只是没有 AI
- 服务端的 AI 转发目前只在 Node 版里；App 内置的 Java 版还没接

## 许可

MIT，见 [LICENSE](LICENSE)。
