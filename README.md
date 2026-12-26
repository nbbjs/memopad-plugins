# MemoPad 插件仓库

「量子空间」维护的 MemoPad 便签插件集合：收齐当前随 MemoPad 2.3.11 内置的 **11 款插件源码**、可直接上传安装的 **`.zip` 插件包**、插件开发指南和可整段喂给 AI 的开发规范，也欢迎社区开发者投稿自己的插件。

- 应用主页：[量子空间 · nbbjs](https://nbbjs.github.io/)
- MemoPad 主仓库：[nbbjs/memopad](https://github.com/nbbjs/memopad)
- 本仓库 Releases：[插件 zip 安装包下载](https://github.com/nbbjs/memopad-plugins/releases)

## 插件清单（11 款）

| 源码目录 | 名称 | 版本 | 形态 | 能做什么 | 安装包 |
|---|---|---|---|---|---|
| [`blog/`](plugins/blog/) | 微型博客 | `1.0.2` | 前后端 · 公开路由 | 把标记「文章」的便签发布成只读博客，支持首页、文章页与 RSS。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/blog-1.0.2.zip) |
| [`file-box/`](plugins/file-box/) | 文件柜 | `1.0.3` | 前后端 | 上传、预览、删除文件，统计容量并查看关联便签。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/file-box-1.0.3.zip) |
| [`goal-tracker/`](plugins/goal-tracker/) | 目标打卡 | `2.1.1` | 前后端 | 目标追踪、正/倒计时、连续天数统计、月历补卡与数据备份。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/goal-tracker-2.1.1.zip) |
| [`hitokoto/`](plugins/hitokoto/) | 一言 | `0.1.0` | 前后端 | 从一言 API 取一句话插入便签（演示服务端白名单联网的最小示例）。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/hitokoto-0.1.0.zip) |
| [`md-import/`](plugins/md-import/) | Markdown 导入 | `1.0.2` | 纯前端 | 本地 Markdown 批量导入便签（零网络、纯浏览器解析，支持 frontmatter、任务与代码块）。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/md-import-1.0.2.zip) |
| [`mi-note-import/`](plugins/mi-note-import/) | 小米笔记导入 | `0.2.0` | 前后端 | 粘贴浏览器 Cookie 拉取小米云笔记，导入富文本、任务与正文图片附件（需服务端出网白名单）。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/mi-note-import-0.2.0.zip) |
| [`nav/`](plugins/nav/) | 网页导航 | `2.0.0` | 前后端 | “便签即书签”：给便签标记网址后按分组浏览，形成个人导航页。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/nav-2.0.0.zip) |
| [`note-vault/`](plugins/note-vault/) | 便签加密 | `0.2.5` | 前后端 | 便签标题与正文加密存储（扩展面板里的「保险箱」），支持一次性恢复码找回。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/note-vault-0.2.5.zip) |
| [`oppo-note-import/`](plugins/oppo-note-import/) | OPPO 便签导入 | `0.1.0` | 纯前端 | OPPO / 一加 / realme 云便签导入：因云端端到端加密，需配合目录内 extract-console.js 在网页控制台导出文本再导入。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/oppo-note-import-0.1.0.zip) |
| [`tag-weekly/`](plugins/tag-weekly/) | 标签周报 | `0.1.1` | 前后端 | 按标签统计一周便签并生成周报（自带 manifest settings 自动表单与定时任务示例）。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/tag-weekly-0.1.1.zip) |
| [`timestamp/`](plugins/timestamp/) | 时间戳 | `0.1.0` | 前后端 | 一键插入当前时间，演示服务端 onCall、storage 计数与时区格式化。 | [下载 zip](https://github.com/nbbjs/memopad-plugins/releases/download/release-2026.12.26/timestamp-0.1.0.zip) |

> **普通用户需要重复安装吗？** 不必。上面这 11 款随 MemoPad 镜像附带（存放在容器 `/app/plugin-store`，首次/更新启动时自动补齐到 `/app/plugins`）。这里的 zip 包主要方便**单独提取、二次修改、离线分发，或把定制版装到别的环境**。如果装同版本，MemoPad 会提示确认覆盖，原启用状态保留。

## 怎么安装 `.zip` 插件包

1. 在上方清单或 [Releases](https://github.com/nbbjs/memopad-plugins/releases) 下载**单个插件**的 `.zip` 文件（例如 `tag-weekly-0.1.1.zip`），**不用解压**。
2. 打开 MemoPad → **设置 → 插件 → 安装插件**，把 zip 拖进去（或点击选择文件）上传。
3. 新装默认启用；同 id 更高版本直接更新，同版本或更低版本按提示确认覆盖。上传后服务端自动重载，**刷新一下浏览器页面**即可加载新版前端界面。

想手动部署源码也可以：把 `plugins/<id>/` 整个目录复制到 Compose 宿主机挂载目录 `./plugins/<id>/`（对应容器内 `/app/plugins/<id>/`），再刷新页面。手动改 `server.js` 后需重启容器或切换插件开关。

几个使用提醒：

- **小米笔记导入**：Cookie 等同于登录凭证，只在你自己的 NAS 内使用，不要把 Cookie 发给别人或提交到 Issue。插件依赖服务端访问 `i.mi.com`，已内置 `httpAllowlist`。
- **OPPO 便签导入**：OPPO 云便签为端到端加密，网页列表直接抓不到完整明文。导入时按插件弹窗提示操作；源码目录里的 [`extract-console.js`](plugins/oppo-note-import/extract-console.js) 也随 zip 一并打包，便于复制使用。
- **博客公开访问**：`blog` 声明了 `public: true`，开启后 `/x/blog/blog` 对任何拿到地址的人可见。不想公开就别启用，或改 manifest 的 `public` 后用插件列表接口返回的 `routeToken` 访问。

## 开发自己的插件

- **人看的快速上手**：[《插件开发指南》](docs/plugin-guide.md) —— 目录结构、manifest 字段、前后端 API、打包安装与调试。
- **AI 直接执行版**：[《插件开发规范（AI 版）》](docs/plugin-ai-spec.md) —— 文末自带一段完整的 AI 任务模板，复制给 AI 只改最后一句需求即可让它写插件；也适合直接配合 MemoPad 主仓库代码工作。
- **可参考的真实代码**：最简单服务端看 [`plugins/timestamp`](plugins/timestamp)，纯前端批量导入看 [`plugins/md-import`](plugins/md-import)，联网白名单看 [`plugins/hitokoto`](plugins/hitokoto)，定时与设置表单看 [`plugins/tag-weekly`](plugins/tag-weekly)。

插件包规则（由 2.3.11 安装器强制执行）：

- `manifest.json` 推荐放在 zip 根目录；权限只能写 `notes / search / files / http / storage / users / routes / editor / time / types` 这 10 个。
- `ui.js` 是 ES Module；`server.js` 是 CommonJS。`.html`、`.sh`、`.py` 不允许打进 zip。
- manifest 里自动设置表单的字段名是 **`settings`**（不是 `settingsSchema`）。

### 自己打包与校验

仓库提供一个零依赖的 Python 脚本，按 2.3.11 `installer.ts` 的规则预检每个插件并输出到本地 `dist/`（`dist/` 不会提交进 git）：

```bash
python3 scripts/package_plugins.py
```

脚本会检查 id 正则、权限白名单、`httpAllowlist`、文件后缀、符号链接、单文件/总包体积、`server.js` 非 ESM 等，并校验打出来的 zip CRC。开发者发新版前，把 `manifest.version` 调高再打包，用户上传时才不会每次弹同版本确认。

## 欢迎社区投稿插件

想让自己的插件出现在这里或推荐给其他 MemoPad 用户：

1. 用上面的开发文档做出插件，跑通 `python3 scripts/package_plugins.py` 并通过真机安装测试。
2. 直接在本仓库提 **Issue**（附插件功能介绍、所需权限、是否联网及白名单域名、zip 下载地址），或 fork 后提 **Pull Request**（把源码放在 `plugins/<你的-id>/`）。
3. 投稿前请自查：
   - 权限只申请真正用到的，`httpAllowlist` 域名前缀以 `/` 结尾，别随意写 `public: true`。
   - 界面用 `api.ui.entry/modal/mount` 的容器，别往 `document.body` 挂 DOM；颜色用主题变量，暗色模式可读。
   - 外部文本进 HTML 前转义；不在前端 localStorage 存 Cookie/密钥；日志里别打印账号和 Cookie。
   - README 或 PR 里写清楚代码来源与许可，第三方代码/接口按对应开源协议标注。

后续这里会慢慢积累第三方开发的插件，形成 MemoPad 的公开插件目录。

## 仓库结构

```text
plugins/            11 款内置插件完整源码（与 MemoPad v2.3.11 源码一致）
docs/               插件开发指南 + AI 开发规范（已按 2.3.11 代码核对修订）
scripts/            package_plugins.py：校验并打包可上传的插件 zip
LICENSE             MITNC-1.0 协议全文
```

## 许可与致谢

- 本仓库插件代码随 MemoPad 分发，协议为 [`LICENSE`](LICENSE)（**MITNC-1.0** = MIT + NO CLAUDE，除 Anthropic 旗下 AI 外均可自由使用与二次开发）。
- **感谢「弄文笔记」**：小米便签/云笔记导入（`mi-note-import`）与 OPPO 便签导入（`oppo-note-import`）参考了「弄文笔记」的相关代码；正文框架与 MemoPad 内核适配由本项目管理。二次分发这两个插件时，也请一并留意上游项目的许可要求。
- 各插件通过公开接口访问的第三方云服务（小米云、一言 API 等）归各自服务方所有，接口变动或账号风控风险请自行留意。
