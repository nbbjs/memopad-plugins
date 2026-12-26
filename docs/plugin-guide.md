# MemoPad 插件开发指南

适用版本：MemoPad 2.3.x（本文与《[插件开发规范（AI 版）](./plugin-ai-spec.md)》均已按 MemoPad 2.3.11 源码核对）。

插件就是一个普通文件夹：**纯 JavaScript，不需要 TypeScript、不需要 npm 依赖、不需要打包构建**。

- 前端 `ui.js` 用 ES Module：`export function activate(api)`。
- 服务端 `server.js`（可选）用 CommonJS：`module.exports = { ... }`。
- 做好的插件压缩成 `.zip`，直接在 MemoPad **设置 → 插件 → 安装插件** 里上传即可，服务端运行时会自动重载，浏览器刷新后前端生效。

---

## 一、最小插件与 30 秒上手

```text
my-plugin/
├── manifest.json   # 必需
├── ui.js           # 可选：前端界面与工具栏入口
└── server.js       # 可选：服务端数据、联网、定时任务
```

`manifest.json`：

```json
{
  "id": "my-plugin",
  "name": "我的插件",
  "version": "0.1.0",
  "description": "一句话说明",
  "author": "you",
  "permissions": ["editor"]
}
```

`ui.js`：

```js
export function activate(api) {
  api.ui.addToolbarButton({
    id: 'my-plugin.hello',
    label: '打个招呼',
    icon: '👋',
    onClick: (editor) => {
      editor.insertText('你好，世界')
      api.ui.toast('已插入')
    },
  })
}
```

打包成可直接上传的 zip（压缩包根目录直接放 `manifest.json`）：

```bash
cd my-plugin
zip -r ../my-plugin-0.1.0.zip . -x '.*' -x '__MACOSX/*'
cd ..
```

安装方式有两种：

1. **网页上传（推荐）**：MemoPad「设置 → 插件 → 安装插件」拖入 `my-plugin-0.1.0.zip`（或点选文件）。新装默认启用；更新后服务端立即重载，刷新浏览器页面加载新 `ui.js`。
2. **手动放目录（调试用）**：把 `my-plugin/` 放进用户插件目录（官方 Compose 默认宿主机 `./plugins/` 映射到容器 `/app/plugins/`），刷新页面即可发现。若手动替换 `server.js`，需重启容器或在设置里关闭再打开插件。

> 随镜像附带的插件源码在 `/app/plugin-store`，启动时自动补齐到 `/app/plugins`。只想试用本仓库已有的插件，先看仓库首页说明：这 11 款大多已随 MemoPad 安装，无需重复安装同版本。

---

## 二、manifest.json 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | 匹配 `^[a-z0-9][a-z0-9-]*$`（小写字母/数字/连字符）。发布后不要改，KV、设置和文件都按 id 归属 |
| `name` | ✅ | 显示名，可用中文 |
| `version` | ✅ | 语义化版本。同 id 安装更高版本自动覆盖；相同或更低版本需用户在界面确认覆盖 |
| `description` / `author` / `icon` | | 展示元数据 |
| `main` | | 前端入口文件名，默认 `ui.js`（只能是当前目录文件名，不能含 `/`） |
| `server` | | 服务端入口文件名，默认 `server.js`（同上，只能是文件名） |
| `permissions` | | **只能**从这 10 个里选：`notes`、`search`、`files`、`http`、`storage`、`users`、`routes`、`editor`、`time`、`types` |
| `httpAllowlist` | | 服务端出网 URL **前缀白名单**（仅服务端生效）。要写带结尾斜杠的前缀，如 `"https://api.example.com/"`；不填则服务端禁止出网 |
| `public` | | 仅与 `ctx.routes` 配合：为 `true` 时 `/x/<id>/...` 路由免 token 公开；默认仍需 token |
| `settings` | | 自动设置表单数组（**manifest 里写 `settings`，不是 `settingsSchema`**）：`[{ key, label, type, default?, options?, hint? }]`，`type` 支持 `text / number / boolean / select / password`。示例见 [`plugins/tag-weekly/manifest.json`](../plugins/tag-weekly/manifest.json) |

注意：

- 写不认识的权限（例如旧资料里写过的 `notify`、`clipboard`）会**直接安装失败**。
- 用户填写的 `settings` 值在服务端通过 `ctx.settings` 读取；前端 `api.settings` 是激活时的快照。

---

## 三、前端 `ui.js` API 速查

前端 `api` 类型以主仓库 [`web/src/plugin/types.ts`](https://github.com/nbbjs/memopad/blob/main/web/src/plugin/types.ts) 为准。

```ts
api.id / api.version / api.settings     // 插件 id、版本、设置快照
api.t(key, fallback)                    // 插件自己的词条，自动加 id 前缀
api.i18n.add(lng, { key: '值' })        // 运行时追加多语言词条

// 编辑器
api.editor.getNoteId() / getHTML() / insertHTML(html) / insertText(text) / focus()

// 界面（推荐用 entry / modal / mount，都由内核算容器）
api.ui.entry({ id, label, icon?, hint?, surface: 'modal'|'page'|'slot', width?, render(host) })
api.ui.modal({ title, width?, render(m) })   // 只在用户点击回调里调用；句柄有 close/closed/body/setTitle
api.ui.mount('panel'|'settings'|'page', render) // 返回 { el, dispose }
api.ui.pushView(build, title) / back()        // 仅限 surface:'page' 的 render 调用链
api.ui.css(text)                             // 自动加插件作用域前缀，避免污染全局
api.ui.button({ id, label, icon?, onClick }) // 在扩展面板加入口
api.ui.addToolbarButton({ id, label, icon?, onClick(editor) })
api.ui.addMenuCommand({ id, label, hint?, run(editor) })
api.ui.addCardBadge(fn) / addCardCommand(...) // 卡片角标 / 卡片菜单命令
api.ui.addSettingsSection({ id, label, render })
api.ui.toast(msg) / confirm({ message, ... }) // confirm 返回 Promise<boolean>，别用 window.confirm

// 便签（驼峰字段：contentText / createdAt 等）
api.notes.list()                                  // Promise<Note[]>（轻量字段，上限以内）
api.notes.create({ title, content, color })       // Promise<Note>（返回对象含 id）
api.notes.update(id, patch)                       // Promise<Note>

// 本地 KV（存 localStorage，前缀 plugin:<id>:，不要存密码/Cookie 等机密）
api.storage.get(key) / set(key, value) / remove(key)

api.site.prefix                         // 当前挂载前缀，如 '/app/memopad'，直连时是 ''
api.site.here(path)                     // 补前缀：here('/x/blog/blog') → '/app/memopad/x/blog/blog'
api.time.now() / format(date, options)  // 跟随界面语言
api.http.fetch(url, init)               // 浏览器原生 fetch，受 CORS 限制（不受服务端白名单限制）
api.call(method, args)                  // Promise：调用本插件 server.js 的 onCall
```

**界面三条红线**：

1. 不要往 `document.body`、`document.head`、`document.documentElement` 直接 append/insert（会被 DOM 守卫拦截）；只往 `render(host)`、`modal.body` 或 `mount` 给的容器里画。
2. 颜色只用宿主主题变量：`var(--text)`、`var(--muted)`、`var(--surface)`、`var(--line)`、`var(--accent)`、`var(--radius)` 等，别写死颜色（暗色主题会看不清）。
3. **手机优先**：控件高度 44px 起、圆角 12px、正文 15px、间距 12px；一行放不下就换行或纵向堆叠，别靠横向滚动藏按钮。

插件静态资源（图片等）放在插件目录里，通过 `/api/plugins/<id>/assets/<相对路径>` 访问；前端拼接请用 `api.site.here('/api/plugins/<id>/assets/xxx.png')`。

---

## 四、服务端 `server.js` API

`server.js` 必须 CommonJS 导出（写顶层 `export` / `import` 会被安装器拒绝）：

```js
async function init(ctx) {
  // 可选：注册 ctx.routes / ctx.events / ctx.cron / ctx.types
}

async function onCall(ctx, method, args) {
  if (method === 'ping') return { pong: true, now: ctx.now() }
  throw new Error('未知方法: ' + method)
}

async function onEnable(ctx) {}
async function onDisable(ctx) {}
async function onRestore(ctx, info) {} // 备份恢复前触发，随后宿主重建插件运行时

module.exports = { init, onCall, onEnable, onDisable, onRestore }
```

沙箱里**没有** `require`、`process`、`fs`、全局 `fetch`、`Buffer`、`URL`、`setTimeout`；需要联网、文件、哈希等能力统一走 `ctx`。

`ctx` 主要能力（权限列指 `manifest.permissions` 必须声明的值）：

| 能力 | 方法与说明 | 权限 |
|---|---|---|
| 基础 | `ctx.plugin`（`{id,version}`）、`ctx.settings`（实时 getter）、`ctx.log(msg, level)` | — |
| 时间 | `ctx.now()`、`ctx.time.now/timestamp/timezone/format` | 无强制门槛 |
| 存储 | `ctx.storage.get/set/delete/clear/keys`（服务端 KV，按插件隔离） | `storage` |
| 网络 | `ctx.http.fetch(url, init)`（10s，返回 `{ok,status,headers,text}`）、`http.json`（10s）、`http.bytes`（20s、≤8MB，返回 base64/dataUrl） | `http` + `httpAllowlist` |
| 便签 | `ctx.notes.list/get/create/update/search`（返回 snake_case 原始行；`create` 返回新 id 字符串，并自动生成 `content_text` 与标题） | `notes` |
| 标签 / 批量 | `ctx.tags.*`（权限也是 `notes`）；`ctx.batch.update`（另需在「设置 → 高级功能 → 插件批量能力」手动开启） | `notes` |
| 检索 | `ctx.search.query(q, { limit?, type? })`（两字词自动降级 LIKE） | `search` |
| 附件 / 文件 | `ctx.files.attach({noteId,data,mime,name})`（base64 → 便签图片附件，≤20MB，返回可直接放 `<img src>` 的 `url`）；`files.save/get/list/remove/url`（插件私有文件） | `files`（`url` 不需要） |
| 加密 | `ctx.crypto.sha256/hmacSha256/randomUUID/randomToken/base64/timingSafeEqual` | — |
| 路由 | `ctx.routes.get/post(path, handler)`、`url(sub)`：挂在 `/x/<id>/<子路径>`，在 `init` 里注册 | `routes` |
| 事件 / 定时 | `ctx.events.on(name, (payload, event) => {})`；`ctx.cron.every/daily/expr/list`（`expr` 为 5 段标准 cron，`every` 最小 5 秒） | 无 |
| 类型 / 用户 | `ctx.types.register/list`；`ctx.users.list()`、`ctx.asUser(userId, fn)`（多用户定时任务用） | `types` / `users` |

图片导入的标准顺序（与现网 `plugins/mi-note-import/server.js` 一致）：

```js
const noteId = ctx.notes.create({ content: '<p>导入中…</p>', title })
const r = await ctx.http.bytes(imgUrl, { headers: { Cookie: cookie } })
if (!r.contentType.startsWith('image/')) throw new Error('下载到的不是图片')
const { url } = ctx.files.attach({ noteId, data: r.base64, mime: r.contentType })
ctx.notes.update(noteId, { content: `<p><img src="${url}"></p>` })
```

---

## 五、可以照抄的本仓库示例

| 插件目录 | 演示重点 |
|---|---|
| [`plugins/timestamp`](../plugins/timestamp) | 最小前后端闭环：`onCall`、`storage` 计数、时间格式化 |
| [`plugins/hitokoto`](../plugins/hitokoto) | 服务端联网 + `httpAllowlist` + 前端异步插入 HTML 转义 |
| [`plugins/md-import`](../plugins/md-import) | **纯前端**插件：零网络、本地 Markdown 文件解析与批量导入 |
| [`plugins/tag-weekly`](../plugins/tag-weekly) | manifest `settings` 自动表单 + 服务端存储 + 生成周报便签 |
| [`plugins/goal-tracker`](../plugins/goal-tracker) | 扩展面板入口 + 多页视图 + 数据备份导入导出 |
| [`plugins/blog`](../plugins/blog) | `public: true` + `ctx.routes` 对外只读博客与 RSS |
| [`plugins/mi-note-import`](../plugins/mi-note-import) | Cookie 头 + `http.bytes` + `files.attach` 导入正文图片 |

### 调试

```bash
# 看容器日志（ctx.log 也会同时写到插件日志缓冲）
docker logs -f memopad | grep plugin

# 登录后把 Cookie 存进 cookie.txt，直接调用插件服务端方法（默认直连端口 3000）
curl -b cookie.txt http://localhost:3000/api/plugins
curl -b cookie.txt -X POST http://localhost:3000/api/plugins/my-plugin/call \
  -H 'Content-Type: application/json' \
  -d '{"method":"ping","args":{}}'
```

浏览器打开「设置 → 插件 → 日志」也能直接查看和下载插件日志；DOM 越界警告打在浏览器控制台。

---

## 六、安装包限额与硬规矩

- zip 包 ≤20 MiB、文件条目 ≤800、单文件解压后 ≤5 MiB、总解压量 ≤60 MiB；仅支持 store/deflate。
- 允许后缀：`.js .mjs .cjs .json .css .md .txt .svg .png .jpg .jpeg .webp .gif .woff .woff2 .map`；**不允许** `.html`、`.sh`、`.py`、符号链接和 `../` 路径穿越。
- **不要在插件里明文存密钥到 localStorage**，尤其 Cookie/token：服务端敏感配置写进 manifest `settings`（用 `type:"password"`）并走服务端 `ctx.settings` 读取。
- 所有外部文本拼进正文 HTML 前必须转义（参考 `plugins/hitokoto/ui.js` 的 `esc`），禁止插入 `<script>`。
- `id` 一旦发布不要改；`onCall` 没有执行超时，长任务让前端分批调用，每批少量处理，单条失败不要炸掉整批。
- 更完整的 `ctx`、前端类型、安全红线和可整段喂给 AI 的任务模板，见 [《插件开发规范（AI 版）》](./plugin-ai-spec.md)。

---

## 许可与致谢

本仓库插件随 MemoPad 项目分发，适用根目录 [`LICENSE`](../LICENSE) 中的 MITNC-1.0（MIT + 限制 Claude 相关主体，除 Anthropic 旗下 AI 外均可自由使用与二次开发）。

其中「小米笔记导入」（`mi-note-import`）与「OPPO 便签导入」（`oppo-note-import`）在导入方案与解析逻辑上**参考了「弄文笔记」的相关代码**，在此特别致谢。二次修改或分发相关插件时，也请留意并遵守相关上游项目的许可要求。
