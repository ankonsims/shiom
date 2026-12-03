<p align="center">
  <img src="./docs/logo.svg" width="112" height="112" alt="SHIOM logo">
</p>

<h1 align="center">SHIOM</h1>

<p align="center">
  A Windows time tracker that records <b>which window</b> you spent time in, not just which app.<br>
  Windows 时间追踪：不只记录用了哪个软件，还记录在哪个项目、哪个网站、哪篇文档上花了时间。
</p>

<p align="center">
  <a href="https://github.com/ankonsims/shiom/releases/latest"><img src="https://img.shields.io/github/v/release/ankonsims/shiom?style=flat-square&label=download" alt="release"></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D6?style=flat-square" alt="Windows">
  <img src="https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?style=flat-square" alt="Tauri 2">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue?style=flat-square" alt="GPL-3.0"></a>
</p>

<p align="center">
  <img src="./docs/images/overview.png" width="860" alt="SHIOM overview dashboard">
  <br><sub>总览页：热力图、按项目和网站拆开的柱状图、近 7 天占比。截图为演示数据。</sub>
</p>

SHIOM 是开源时间追踪软件 [Shion](https://github.com/shion-app/shion) 的二次开发版本。Shion 能自动记录每个程序的使用时长，但到「VS Code 用了 6 小时」「浏览器用了 4 小时」就停了：这 6 小时花在哪个项目、4 小时里多少是查文献多少是刷视频，看不出来。上游从 v0.13.5 起不再活跃，SHIOM 从这里接着做，把记录粒度从「程序」细化到「窗口标题」，并补上了一套把标题整理干净的规则。

记录只存在本机的 SQLite 数据库里，没有账号，也不上传。联网只有两处：时间线里浏览器历史的网站小图标（向 icon.horse 或 Google 请求，只发送域名，可在设置里切换），以及「检查更新」时读取本仓库的 GitHub Releases。

## 和 Shion 相比多了什么

| 能力 | Shion v0.13.5 | SHIOM |
|---|---|---|
| 记录粒度 | 程序级：Chrome 4 h | 窗口级：`[B站]` 1.5 h、`[GitHub]` 1 h、`[知乎]` 40 min |
| 浏览器 | 只同步浏览器历史 | 窗口标题自动整理成 `[站点]标题`，内置 50 多个常用站点（含知网、IEEE、Springer、Elsevier 等学术站点），可选记录 URL、点击时间线直接打开原网页 |
| 编辑器 / 笔记 | 只有程序名 | VS Code 按工作区记录（附带扩展 `extensions/vscode-shion`），Obsidian、Word、Zotero 按文档名记录 |
| MATLAB | — | 读取 MATLAB 当前工作目录，按项目统计（设置 → 插件，一键复制 `startup.m`） |
| 标题规则 | — | 每个程序可单独配置 BLOCK / REPLACE / TITLE 规则，屏蔽或改写不想留下的标题 |
| 总览组件 | 年度热力图、单项柱状图、每日活动 | 另有合并热力图、自定义组合（按程序 + 窗口 + 网站前缀任意组合）柱状图和热力图、今日占比饼图，可翻页看历史 |
| 时间线 / 时间块 | 程序色块 | 悬停显示窗口标题，相邻同类片段自动合并，从总览点击直接定位到对应时段 |
| 空闲判定 | 固定 60 秒 | 可调，默认 5 分钟；短于设定时长（默认 5 秒）的片段不在悬停提示里出现 |
| 外观 | 主题色、浅色 / 深色 | 另可分别设置中英文字体、调整深色配色、组件间距与圆角、关闭图表动画 |
| 本机 API | 监听 `0.0.0.0` | 只监听本机回环地址，密钥每台电脑单独生成 |
| 更新 | 上游更新源（已停用） | 检查本仓库的 GitHub Releases |

<p align="center">
  <img src="./docs/images/timeline.png" width="860" alt="Timeline with window titles">
  <br><sub>时间线：每段记录带窗口标题，浏览器显示为 <code>[站点]标题</code>，Word 显示文档名，VS Code 显示项目名。</sub>
</p>

<p align="center">
  <img src="./docs/images/timeblock.png" width="860" alt="Week view of time blocks">
  <br><sub>时间块：一周按小时排开，悬停能看到窗口标题。</sub>
</p>

## 下载与安装

到 [Releases](https://github.com/ankonsims/shiom/releases/latest) 下载 `shiom_x.y.z_x64-setup.exe`，双击安装。需要 Windows 10/11（x64）和 WebView2（Windows 11 自带）。

安装包没有代码签名，首次运行 SmartScreen 可能提示「未知发布者」，点「更多信息 → 仍要运行」。介意的话可以按下文自己编译。

第一次打开后，到「数据集合 → 监听」里添加要统计的程序，之后切换窗口就会自动记录。VS Code 工作区追踪需要安装扩展：用 VS Code 打开 `extensions/vscode-shion`，按 `npm install && npm run compile` 后用 `vsce package` 打包安装。

从 Shion 迁移：Shion v0.13.5 导出的数据可以在「首选项 → 导入与导出」导入，旧数据库缺少的列会自动补齐。

## 已知局限

- 只支持 Windows。macOS / Linux 的窗口监听没有实现。
- 浏览器标题规则覆盖的是常见中文和学术站点，冷门网站会显示原始标题，可以用 REPLACE 规则自己整理。
- 网站名主要靠内置规则识别。按浏览器历史给记录补 URL 时，同名标题（例如不同网站都叫「历史记录」）可能绑错。
- 没有多设备同步，上游的同步功能也未启用。
- 安装包未签名；没有自动更新，有新版本时打开 Releases 页面手动下载。

## 从源码构建

需要 Node.js 20+、pnpm 10、Rust stable 和 [Tauri 2 的 Windows 依赖](https://tauri.app/start/prerequisites/)（MSVC 生成工具、WebView2）。

```powershell
pnpm install
pnpm tauri:dev      # 开发模式，数据目录与正式版分开（Sim.shiom.dev）
pnpm tauri:build    # 生成 src-tauri/target/release/bundle/nsis/*.exe
```

`docs/ci/build.yml` 是一个手动触发的 GitHub Actions 工作流，不需要任何密钥，放进 `.github/workflows/` 后可以在云端构建安装包。（`.github/workflows/release.yaml` 是上游留下的发布流程，依赖上游的密钥，本仓库不使用。）

目录速览：`src/` 前端（Vue 3 + Vuetify + ECharts），`src-tauri/` 后端（Rust，Tauri 2、SeaORM、actix-web），`plugins/watcher/` 窗口与输入监听插件，`extensions/vscode-shion/` VS Code 扩展，`prisma/migrations/` 数据库迁移，`docs/` 设计笔记。

## 与 Shion 的关系

SHIOM 基于 [shion-app/shion](https://github.com/shion-app/shion) v0.13.5（作者 [hanaTsuk1](https://github.com/hanaTsuk1)，GPL-3.0），仓库保留了上游的完整提交历史，`git diff v0.13.5 main` 可以看到全部改动。`plugins/watcher/` 改自 [shion-app/watcher](https://github.com/shion-app/watcher)，加了可配置的空闲超时。上游原 README 保存在 [docs/README-upstream.md](./docs/README-upstream.md)，各版本改动见 [changelog/](./changelog/zh-CN.md)。

感谢 hanaTsuk1 做出 Shion 并开源。SHIOM 与上游作者无关，问题请在本仓库提 issue。

## 许可

[GPL-3.0-only](./LICENSE)，与上游相同。基于本项目的修改版本发布时也需要以 GPL-3.0 开源。
