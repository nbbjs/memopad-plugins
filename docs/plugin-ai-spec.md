# MemoPad 插件开发规范（AI 可直接执行版）

> **对应版本：MemoPad 2.3.11（已按 2.3.11 代码逐条核对修订）**
> 本文是唯一口径。每条规则后面标了实现位置，有疑问时**以代码为准**，不要以本文措辞为准。
> 不再按「第 N 章 / vX.Y 增量」组织——历史增量已合并进对应小节。
> 本文托管在独立仓库 [`nbbjs/memopad-plugins`](https://github.com/nbbjs/memopad-plugins)。下文“实现位置”里的 `server/...`、`web/...` 均指 **MemoPad 主程序仓库** [`nbbjs/memopad`](https://github.com/nbbjs/memopad) 内的路径。

**实现位置速查**

| 内容 | 文件 |
|---|---|
| 服务端 `ctx` 全集、权限校验、沙箱 | `server/src/plugins/host.ts` |
| 安装校验、包限制、权限白名单 | `server/src/plugins/installer.ts` |
| 前端 `api` 全集 | `web/src/plugin/types.ts`（类型定义最权威） |
| 前端承载、弹窗、视图栈 | `web/src/plugin/host.ts` |
| DOM 越界拦截 | `web/src/plugin/dom-guard.ts` |
| CSS 作用域前缀 | `web/src/plugin/css-scope.ts` |
| 缩略图 | `server/src/lib/thumbs.ts` |
| 主题变量定义 | `server/themes/*.json` |

---

## 0. 一句话模型

插件 = **一个文件夹**：`manifest.json` 声明自己是谁、要什么权限；`ui.js`（ESM）在浏览器主页面里画界面；`server.js`（CommonJS）在 `node:vm` 里跑，只能通过内核给的 `ctx` 摸数据。

前端负责「界面与交互」，服务端负责「联网与落库」。两者通过 `api.call(method, args)` 单向通信，服务端不能主动推给前端。

---

## 1. 运行时边界

| 事实 | 说明 |
|---|---|
| 语言 | 纯 JS（ES2022），无构建、无 npm 依赖、无打包步骤 |
| 前端模块制 | **ES module**：`export async function activate(api) {}` |
| 服务端模块制 | **CommonJS**：`module.exports = { ... }`。写 `export` / `import` 会被安装器直接拒 |
| 前端运行环境 | 浏览器主页面，**同源、同 DOM、同 localStorage 域** |
| 服务端运行环境 | `node:vm` 新建上下文，**全局只有 `console` 一个注入** |
| 服务端可用 | `Promise` / `async-await` / `JSON` / `Date` / `Math` / `RegExp` / `Intl` / 标准内置对象 |
| 服务端不可用 | `require` / `import` / `process` / `fs` / `fetch` / `Response` / `setTimeout` / `setInterval` / `crypto`（全局）/ `Buffer` / `URL` |

> `Buffer` 不可用不是障碍：`ctx.http.bytes()` 直接给 **base64 字符串**，`ctx.files.attach()` 直接吃 base64 字符串，全程不需要 `Buffer`。
> `node:vm` **不是安全沙箱**，只防手滑不防恶意。插件定位是「可信代码」。

---

## 2. 目录与文件

```
plugins/
  my-plugin/
    manifest.json      必填
    ui.js              前端入口（manifest.main，默认 ui.js）
    server.js          服务端入口（manifest.server，默认 server.js）
    style.css          可选，前端自己 fetch 后交给 api.ui.css()
    *.png / *.svg      可选，图标等静态资源
```

静态资源通过资源接口访问：`/api/plugins/<id>/assets/<相对路径>`。走飞牛统一网关时需带挂载前缀；前端代码里用 `api.site.here()` 拼站内地址，例如 `api.site.here('/api/plugins/my-plugin/assets/icon.svg')`。

**插件目录与安装位置**（`host.ts` / `installer.ts`）：

- 官方镜像设置 `MEMOPAD_PLUGINS=/app/plugins`；官方 Compose 默认把宿主机 `./plugins` 挂载到容器 `/app/plugins`，所以装进 `/app/plugins/<id>/` 的插件随挂载目录持久保存，重建容器不丢。
- `MEMOPAD_PLUGINS` 也可配置冒号分隔的多个目录，`scanPlugins()` 按顺序扫描，**同 id 前者优先**，后面的忽略并写 warn 日志。`resolveInstallRoot()` 会把 zip 安装目标选在第一个存在且可写的用户目录。

**镜像附带插件与第三方插件**：

| 位置 / 来源 | 真实行为（2.3.11） |
|---|---|
| `/app/plugin-store`（`MEMOPAD_PLUGIN_STORE`） | 镜像附带的插件源目录，**不参与 `scanPlugins` 直接扫描**，不会直接作为已安装项出现 |
| 启动时的 `seedPluginsFromStore()`（`store.ts`） | 每次启动做增量补齐：缺失的从 store 复制进 `/app/plugins` 并默认启用；包内版本更高或代码指纹变化时更新同名插件（只覆盖代码文件，不动 KV/数据）；被用户主动卸载过的 id 记入 `plugin_store_removed`，不会重新装回 |
| 用户上传 `.zip` 或手动放进 `/app/plugins` 的插件 | 新装默认启用；同 id 更高版本直接更新，相同或更低版本需前端二次确认后带 `force=1`；更新后保留原启用开关并由 `reloadPlugin` 自动重载服务端运行时 |

卸载时，`uninstallPlugin()` 只拒绝删除直接父目录名为 `builtin-plugins` 的旧式只读内置目录；普通 `/app/plugins/<id>/` 可正常卸载。卸载默认保留插件 KV 与附件（`?purge=1` 才一并清理）。API 返回的 `builtin` 字段是按扫描目录推导的标识，不要把它当作“能否卸载”的判断依据。

**允许的文件后缀**（`installer.ts:42`）：`.js .mjs .cjs .json .css .md .txt .svg .png .jpg .jpeg .webp .gif .woff .woff2 .map`

`.html` / `.sh` / `.py` / `.exe` 一律装不上。不允许符号链接，不允许 `../` 路径穿越。

---

## 3. manifest.json

```json
{
  "id": "my-plugin",
  "name": "我的插件",
  "version": "0.1.0",
  "description": "一句话说明，显示在设置页",
  "author": "you",
  "main": "ui.js",
  "server": "server.js",
  "permissions": ["notes", "http"],
  "httpAllowlist": ["https://api.example.com/"],
  "settings": [
    { "key": "apiKey", "label": "API Key", "type": "password", "hint": "留空则不联网" }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | 必须匹配 `^[a-z0-9][a-z0-9-]*$`（`installer.ts:240`）。**发布后不可改**：`plugin_kv`、`plugin_state`、附件归属都按 id 存，改了等于清空数据 |
| `name` | ✅ | 展示名，可用中文 |
| `version` | ✅ | 语义化版本。同 id 装**更高**版本才自动覆盖；相同或更低要用户在界面上二次确认 |
| `description` | | 设置页副标题 |
| `author` | | 展示用 |
| `icon` | | 字段已支持，当前 UI 未渲染 |
| `main` | | 前端入口，默认 `ui.js` |
| `server` | | 服务端入口，默认 `server.js`。没有它就是纯前端插件 |
| `permissions` | | 见第 6 节。**未知权限 = 安装失败**，不是「无效声明」 |
| `httpAllowlist` | | 出网白名单，**字符串前缀匹配**。必须带结尾：写 `https://api.example.com/`，写 `https://api.example.com` 会连 `https://api.example.comevil.com` 一起放行 |
| `settings` | | **manifest 里的字段名是 `settings`**（不是 `settingsSchema`）。声明后内核自动渲染设置表单，接口再把它作为 `settingsSchema` 返回给前端。每项：`{ key, label, type, default?, options?, hint? }`；`type` 取 `text` / `number` / `boolean` / `select` / `password`；`select` 必须配 `options: [{ value, label }]`。参考本仓库 `plugins/tag-weekly/manifest.json`。完整类型见 `host.ts` 的 `PluginManifest.settings` |
| `public` | | 声明对外路由不校验登录（配合 `ctx.routes`），慎用 |
| `i18n` | | **声明了不生效**。多语言用 `api.i18n.add()` |

---

## 4. 服务端 `server.js`

### 4.1 导出契约

```js
// 可选：注册类型 / 路由 / 事件 / 定时，插件启用时调用一次
async function init(ctx) {}

// 必填：前端 api.call(method, args) 的入口
async function onCall(ctx, method, args) {
  if (method === 'ping') return 'pong'
  throw new Error('未知方法: ' + method)
}

// 可选：开关插件时触发
async function onEnable(ctx) {}
async function onDisable(ctx) {}

module.exports = { init, onCall, onEnable, onDisable }
```

`ctx.types` / `ctx.routes` / `ctx.events` / `ctx.cron` **必须在 `init` 里注册**，运行时临时注册无效。

**`onCall` 没有执行时长上限**：内核不会中断你的 Promise，`await` 多久就占多久。所以没有 `while(true)` 兜底，也没有超时保护——长任务自己切片，把「一批」做小，让前端分批调；不要在 `onCall` 里写死循环或无限 `await` 外部接口。

### 4.2 `ctx.notes`（权限 `notes`）

| 方法 | 说明 |
|---|---|
| `list({ type?, limit? })` | 返回**数据库原始行**（snake_case：`content_text` / `created_at` / `deleted_at`）。默认 200，上限 2000。已排除回收站 |
| `get(id)` | 单条原始行，不存在返回 `null` |
| `create({ title?, content?, color?, type?, meta? })` | 返回新便签 id。**会用 `htmlToText()` 生成 `content_text`、推导标题**（`host.ts` 的 `ctx.notes.create`）。`type` 不是 `note` 时必须先 `ctx.types.register` |
| `update(id, { content?, title?, meta? })` | 改正文会同步重算 `content_text` |
| `search(q, limit?)` | 便签表内 LIKE 检索，返回原始行 |

### 4.3 `ctx.files`（权限 `files`）—— 图片 / 附件唯一入口

| 方法 | 说明 |
|---|---|
| `attach({ noteId, data, mime?, name? })` | **图片进正文的唯一正路**。`data` 传 **base64 字符串**或 `data:image/...;base64,...` 形式的 dataURL（内核内部能吃 Buffer，但沙箱里没有 `Buffer`，别写 `Buffer.from()`）。上限 20MB。返回 `{ filename, url: '/api/files/<name>', mime, size }`，`url` 直接写进正文 `<img src>` 就能显示 |
| `save({ name, data, mime?, noteId? })` | 存插件自己的文件（`plugin_files` 表），只有插件能取，正文不认。上限 8MB。返回 `{ id, url: '/files/p/<id>', size, mime }` |
| `get(id)` | 取回 `save` 的文件：`{ meta, base64, dataUrl }` |
| `list({ noteId?, limit? })` | 列出本插件 `save` 的文件 |
| `remove(id)` | 删 `save` 的文件 |
| `url(id)` | 纯字符串拼接 `/files/p/<id>`，不校验权限 |

**两个必须知道的事实**

1. `attach` 写进的图，**正文立刻能显示**。缩略图（`makeThumb()`，640px / 质量 72 / webp）的生成时机分两种：
   - **2.1.2 起**：`attach` 内部异步补，写完就 `UPDATE attachments SET thumb`，几秒内卡片就走缩略图（481KB 原图 → 约 9KB webp，实测）；
   - **2.1.1 及以前**：只有界面上传（`routes/attachments.ts:48`）和容器启动 3 秒后的回填（`index.ts:204`）会生成，插件批量导入的图在本次运行期间直接拉原图。
   → **两种情况下都建议插件自己先压到长边 1600px / 300KB 以内再 `attach`**：缩略图只省卡片流量，原图本身仍是全尺寸下载；而且这样在 2.1.1 上也不会让卡片拉 8MB。
2. **不要绕过 `ctx.files` 往数据目录写文件**。用量统计、孤儿清理、级联删除都不认你的私货。

### 4.4 `ctx.http`（权限 `http` + `httpAllowlist`）

| 方法 | 超时 | 返回 |
|---|---|---|
| `fetch(url, init?)` | 10s | **普通对象** `{ ok, status, headers, text }`，不是 `Response`，没有 `.arrayBuffer()` |
| `json(url, init?)` | 10s | `{ ok, status, data }`（解析失败 `data` 为 `null`） |
| `bytes(url, init?)` | 20s | `{ ok, status, contentType, size, base64, dataUrl }`，单文件上限 **8MB** |

`init` 原样透传给 `fetch`，可带 `method` / `headers` / `body`。**没有 cookie jar**，每次请求各带各的头。

**出网规则**：只校验初始 URL 的前缀是否命中 `httpAllowlist`，命中才发。

**三个真实坑**（`host.ts` 的 `ctx.http.bytes` 实测行为，2026-12 全量验证）：

1. **跨域重定向会丢你手写的 `Cookie` 头**（Node 原生 fetch 的安全策略，跳到另一个域就剥掉）。
   但**这不代表拿不到图**：很多站点 302 到的 CDN 地址是**自带签名的免鉴权地址**，不带 Cookie 也能 200 拿到真图。
   小米云（`i.mi.com/file/full` → `ali.xmssdn.micloud.mi.com`）实测就是这种情况，`bytes()` 直接跟随后跳转即可成功下载。
   → 判断方法：先手搓一次看看跳转后的地址不带 Cookie 能不能出图；能就不用改内核，不能才需要考虑别的路线。
2. **不能自己接管重定向。** 传 `redirect: 'manual'` 会撞上 `if (!res.ok) throw`，直接抛「下载失败 HTTP 302」。跟随后跳转是唯一可用姿势。
3. **`bytes()` 不校验 `contentType`。** 对方返回登录页 HTML 时它会「成功」返回 `data:text/html;base64,...`。**必须自己检查** `contentType.startsWith('image/')`，否则正文里会出现坏图。

**正确姿势**：

```js
const r = await ctx.http.bytes(imgUrl, { headers: { Cookie: cookie, Referer: 'https://i.mi.com/note/h5' } })
if (!r.contentType.startsWith('image/')) throw new Error('不是图片，可能是登录页')
const { url } = ctx.files.attach({ noteId, data: r.base64, mime: r.contentType })
```

### 4.5 `ctx.storage` / `ctx.crypto` / `ctx.time`

`ctx.storage`（权限 `storage`）—— 按插件隔离的 KV，值是 JSON：

| 服务端 | 前端 `api.storage` |
|---|---|
| `get(key, fallback?)` | `get(key)` |
| `set(key, value)` | `set(key, value)` |
| `delete(key)` | `remove(key)` ← **名字不同** |
| `clear()` | — |
| `keys()` | — |

`ctx.crypto`（无权限要求，因为全局 `crypto` 在沙箱里不可用）：

- `sha256(input, 'hex' | 'base64')`、`hmacSha256(secret, input)`
- `randomUUID()`、`randomToken(bytes?)`
- `base64.encode(s)` / `base64.decode(s)`
- `timingSafeEqual(a, b)`

`ctx.time`（无权限要求）：`now()` 返回 ISO 字符串，`timestamp()` 毫秒数，`timezone()` IANA 名，`format(date, locale?, options?)`。也有简写 `ctx.now()`。

### 4.6 `ctx.search` / `ctx.tags` / `ctx.batch`

`ctx.search.query(q, { limit?, type? })`（权限 `search`）—— 全文检索，返回**数据库原始行**（snake_case）。两字词自动降级成 LIKE（trigram 分词器要求 ≥3 字符）。上限 200。

`ctx.tags`（权限 **`notes`**，没有独立权限）：`list()` / `ensure(name)` / `set(noteId, names[])` / `byNote(noteId)` / `merge(fromId, intoId)`。

`ctx.batch.update({ ids?, tag?, action, color? })`（权限 `notes`）—— 批量操作。`action` 取值：`archive` / `unarchive` / `trash` / `restore` / `color`（用 `color` 时才读 `opts.color`）。

**前置开关**：这个能力默认关闭，要在「设置 → 高级功能 → 插件批量能力」里打开，否则抛「插件批量能力未开启」。**没有探测方法**（不存在 `ctx.batch.isEnabled()`），只能 `try/catch` 接住这条报错、降级成前端逐条调用。不传 `ids` 而传 `tag` 时，会先按标签查出目标。

### 4.7 `ctx.types` / `ctx.routes` / `ctx.events` / `ctx.cron`

`ctx.types`（无需权限，必须 `init` 里注册）：`register({ name, label, icon? })`，`name` 匹配 `^[a-z][a-z0-9-]{1,31}$`，不能占用 `note`；`list()`。

`ctx.routes`（权限 `routes`，必须 `init` 里注册）：

- `get(path, handler)` / `post(path, handler)`
- `url(sub?)` → `/x/<插件id>/<sub>`
- 路径支持 `:param`；handler 收到 `{ method, path, params, query, headers, body, raw }`
- 对外路径挂在 `/x/<插件id>/<子路径>`；经过网关时浏览器侧要拼 `api.site.here()` 或完整挂载前缀
- **谁能访问由 manifest 决定**：manifest 写 `"public": true` 才免鉴权；否则调用方必须带 token（`?token=` 或 `x-memopad-token` 头），token 取自插件列表接口返回的 `routeToken`。写 `public: true` 前想清楚——那是把这个接口暴露给任何能访问网的人。

---

**`ctx.events`**（无需权限）：`on(event, fn)`，代码里实际触发的事件有 `note.created` / `note.updated` / `note.deleted` / `restore.applied`，`'*'` 监听全部。**回调签名是 `fn(payload, event)` 两个参数**（第二个参数是事件名，监听 `'*'` 时靠它区分事件）。

**`ctx.cron`**（无需权限）：`every(seconds, fn, id?)` **最小 5 秒** / `daily('HH:MM', fn, id?)` / `expr(expr, fn, id?)` / `list()`。

`expr` 走的是标准 cron，**必须正好 5 段：分 时 日 月 周**（`parseCron` 段数不对直接抛错，不支持秒级、不支持 `@daily` 这类别名）。调度器 15 秒心跳，所以「每 5 秒」的实际精度约 ±15 秒。

### 4.8 其它

| 能力 | 说明 |
|---|---|
| `ctx.plugin` | `{ id, version }` |
| `ctx.settings` | **getter**，每次读都取最新值，用户改完立刻生效。是普通对象，不是函数 |
| `ctx.log(msg, level?)` | `info` / `warn` / `error`，同时写 stdout 和插件日志缓冲（设置页可见） |
| `ctx.users.list()`（权限 `users`） | `{ id, username, role }[]` |
| `ctx.asUser(userId, fn)` | 以某个用户身份执行一段代码，如定时任务里遍历用户 |

---

## 5. 前端 `ui.js`

### 5.1 激活

```js
export async function activate(api) {
  api.ui.button({
    id: 'open',
    label: '我的插件',
    icon: '✨',
    onClick() { openList(api) },
  })
}
```

`activate` 只在页面加载时执行一次，**只对 `enabled` 且 `hasUI` 的插件执行**。整个执行过程包在插件作用域里（`withPlugin`），作用域内的 DOM 越界操作会被拦截。

### 5.2 `api.ui` 全集

| 方法 | 用途 |
|---|---|
| `entry(opts)` | **首选入口**，带承载面声明，见 5.3 |
| `button({ id, label, icon?, hint?, onClick(host) })` | 老式入口，只往顶栏「扩展」面板加一格，宽度不可控。新代码用 `entry` |
| `modal({ title, width?, render(m) })` | 内核弹窗：遮罩、关闭、ESC、焦点都归内核管 |
| `mount(slot, render)` | 往槽位挂一块 UI，返回 `{ el, dispose }` |
| `pushView(build, title?)` / `back()` | 整页视图的视图栈，见 5.4 |
| `css(text)` | 注入样式，内核自动加 `[data-plg-host="<id>"]` 前缀 |
| `el(tag, cls?, text?)` | 建元素，省掉 `createElement` 样板 |
| `addToolbarButton({ id, label, icon?, onClick(editor) })` | 编辑器工具栏按钮 |
| `addMenuCommand({ id, label, hint?, run(editor) })` | 编辑器菜单命令 |
| `addCardBadge(fn)` | 便签卡片角标，`fn(note) => string \| null` |
| `addPage({ id, label, icon?, render(el, api) })` | 老式整页，走左侧导航。新代码用 `entry({ surface: 'page' })` |
| `addSettingsSection({ id, label, render(el, api) })` | 在设置里给插件开一块 UI（复杂设置用这个，简单设置用 manifest 的 `settings`） |
| `toast(msg)` | 轻提示 |
| `confirm({ title?, message, okText?, cancelText?, danger? })` | 应用内确认框，返回 `Promise<boolean>`（v2.3.5）。**别用原生 `window.confirm`**：手机 WebView 里是另一套皮，个别环境直接被拦掉，用户会以为按钮坏了 |

### 5.3 承载面

```js
api.ui.entry({
  id: 'list',
  label: '我的插件',
  surface: 'page',        // 'modal' | 'page' | 'slot'
  width: 520,             // 仅 modal 有用
  render(host) { /* 往 host 里画 */ },
})
```

| surface | 内核给什么 | 什么时候用 |
|---|---|---|
| `modal` | 弹窗正文区，标题按 `label` 渲染，可用 `m.setTitle()` 改 | 办完就关的（选文件、确认、填表单） |
| `page` | 整页正文区 + 返回按钮 + 视图栈 | 有层级的（列表 → 详情） |
| `slot` | 扩展面板里的一格，尺寸由内核定 | 小挂件 |

`render` 拿到的是**内核给的空容器**，只往里画，不要碰外面。

弹窗句柄 `{ el, body, close(), setTitle(s), closed() }`：

```js
const m = api.ui.modal({ title: '导入中', render(m) { m.body.textContent = '0%' } })
const res = await api.call('import', {})
if (m.closed()) return          // ← 异步期间用户可能关了，回来先判
m.close()
```

**`ui.modal()` 必须在用户点击时调用**，不能在 `activate` 里直接调——那时弹窗层还没挂载，会抛「弹窗层还没准备好」。

### 5.4 视图栈

```js
export async function activate(api) {
  api.ui.entry({
    id: 'list', label: '便签导入', surface: 'page',
    render: (host) => renderList(api, host),   // api 必须传进去
  })
}

// ⚠ 不要在这里直接写 api.xxx —— 模块作用域里没有 api，只有 activate 的形参有
function renderList(api, host) {
  const btn = api.ui.el('button', 'row', '点我看详情')
  btn.onclick = () => {
    api.ui.pushView((h) => { h.textContent = '详情内容' }, '详情')
  }
  host.append(btn)
}
```

规则：

- `pushView` / `back()` **只能在 `surface: 'page'` 的 render 调用链里用**，否则抛「当前不在整页视图里」
- 返回按钮和 ESC 由内核管，**不要自己写路由、不要监听 popstate**
- 每层 `build` 拿到的都是新容器，旧层 DOM 保留在栈里（不销毁），别在 `build` 里做重活

### 5.5 样式与主题

```js
api.ui.css(`
  .row { display: flex; gap: 8px; padding: 12px; border-radius: var(--radius-sm); }
  .row:hover { background: var(--hover); }
  .title { color: var(--text); font-size: 15px; }
  .muted { color: var(--muted); font-size: 12px; }
`)
```

- 类名自动限定在 `[data-plg-host="<id>"]` 下，不会外泄，但仍建议加自己的前缀
- **颜色一律用变量**，写死色值在暗色模式下会瞎
- 变量名就是 token 名加 `--`，完整列表见第 8 节

### 5.6 其它前端 API

| API | 说明 |
|---|---|
| `api.id` / `api.version` | 插件 id / 版本 |
| `api.settings` | 设置值**快照**（激活时的），用户改完要刷新页面才更新。需要实时值走 `api.call` 拿服务端 `ctx.settings` |
| `api.t(key, fallback?)` / `api.i18n.add(lng, resources)` | 多语言 |
| `api.editor` | `getNoteId()` / `getHTML()` / `insertHTML(html)` / `insertText(text)` / `focus()` |
| `api.notes.list()` | `Note[]`，驼峰字段（`contentText` / `createdAt`） |
| `api.notes.create({ title?, content?, color?, type?, meta? })` | 走 `POST /api/notes`，服务端自动生成 `content_text` |
| `api.notes.update(id, patch)` | 部分更新 |
| `api.storage.get/set/remove` | 前端 KV（存在 localStorage 域） |
| `api.time.now()` / `api.time.format(date, opts)` | 时间 |
| `api.http.fetch(url, init?)` | **浏览器原生 fetch**，返回真正的 `Response`。不受 `httpAllowlist` 约束（前端无法隔离），但受 CORS 限制 |
| `api.call(method, args?)` | 调本插件 `server.js` 的 `onCall`，失败抛错 |

**前后端字段命名不同，最容易错**：

| 前端（驼峰） | 服务端（snake_case） |
|---|---|
| `contentText` | `content_text` |
| `createdAt` | `created_at` |
| `updatedAt` | `updated_at` |
| `deletedAt` | `deleted_at` |

---

## 6. 权限（唯一口径）

白名单来源：`server/src/plugins/installer.ts:58` 的 `KNOWN_PERMISSIONS`。**不在这个集合里的名字会让安装直接失败**，报错「未知权限 "xxx"，可用：…」。

| 权限 | 覆盖的能力 | 谁校验 |
|---|---|---|
| `notes` | `ctx.notes.*`、`ctx.tags.*`、`ctx.batch.*` | 服务端逐个方法 |
| `search` | `ctx.search.query` | 服务端 |
| `files` | `ctx.files.*`（除 `url`） | 服务端 |
| `http` | `ctx.http.*` | 服务端 + `httpAllowlist` |
| `storage` | `ctx.storage.*` | 服务端 |
| `users` | `ctx.users.list` | 服务端 |
| `routes` | `ctx.routes.*` | 服务端 |
| `editor` | 编辑器读写（`api.editor`） | **不校验**，声明式 |
| `time` | 时间（`ctx.time` 实际不需要声明） | **不校验**，声明式 |
| `types` | 注册自定义便签类型 | **不校验**，声明式 |

不需要声明就能用：`ctx.plugin` / `ctx.settings` / `ctx.log` / `ctx.now` / `ctx.time.*` / `ctx.crypto.*` / `ctx.events.*` / `ctx.cron.*` / `ctx.asUser` / `ctx.files.url`。

**前端 API 一律不校验权限**（同一页面无法隔离）。审核重点在 `ui.js`。

---

## 7. 落库与附件（导入类必读）

### 7.1 两种落库路径，别选错

| | 服务端 `ctx.notes.create()` | 前端 `api.notes.create()` |
|---|---|---|
| 生成 `content_text` 与标题 | ✅（`host.ts` 的 `ctx.notes.create`） | ✅ |
| 拿到 id | ✅ 直接返回新便签 id 字符串 | ✅ 返回 `Note` 对象（`note.id`） |
| 适合 | **导入、生成、批量类** | 用户在界面上点「新建」 |

**导入类插件一律走服务端**：`create` → 下载图 → `attach` → `update` 正文，一条龙，`noteId` 一直在手上。

前端 `api.notes.create` 也返回含 `id` 的 `Note`，前台单条交互可以直接拿 id；但批量导入（几十上百条、还要下载图片）放在服务端一条闭环里做更稳，页面关掉或刷新也不会中断，且可直接调 `ctx.http.bytes` / `ctx.files.attach`。

### 7.2 图片导入的正确顺序

```js
// 1. 先建便签（哪怕正文还没图）
const noteId = ctx.notes.create({ content: htmlWithoutImages, title })

// 2. 逐张下载 + 落附件
for (const img of images) {
  try {
    // 目标图若 302 跳到签名 CDN（小米云就是这样），bytes() 跟随即可拿到，见 4.4 第 1 条
    const r = await ctx.http.bytes(img.url, { headers: { Cookie } })
    if (!r.contentType.startsWith('image/')) continue      // 登录页 / 错误页
    const { url } = ctx.files.attach({ noteId, data: r.base64, mime: r.contentType })
    html = html.replace(img.placeholder, `<img src="${url}">`)
  } catch (e) {
    ctx.log(`图 ${img.id} 失败：${e.message}`, 'warn')      // 单张失败不影响整条
    html = html.replace(img.placeholder, '<span>[图片缺失]</span>')
  }
}

// 3. 回写正文（会重算 content_text）
ctx.notes.update(noteId, { content: html })
```

要点：

- **先 create 再 attach**，`attach` 会校验 `noteId` 存在
- 一张图失败不要抛整批，记日志 + 占位，最后告诉用户「N 张成功 / M 张失败」
- `attach` 的 `mime` 传 `image/jpeg` / `image/png` / `image/webp` / `image/gif`，内核按它定扩展名
- 正文里的地址用返回的 `url`（`/api/files/xxx.jpg`），不要自己拼
- **`attach` 现在会顺手生成缩略图**（v2.1.2 起，异步补 `thumb` 列）。在此之前插件批量导入的图要等容器重启后的启动回填才有缩略图，期间卡片直接拉原图
- **302 到 CDN 不等于拿不到**：只要跳转后的地址自带签名、免鉴权（小米云就是这样），`bytes()` 跟随即可。开工前手测一次跳转后的地址

### 7.3 正文格式

正文是 **HTML**（编辑器是 TipTap）。块级元素用 `<p>` / `<h1>` / `<ul><li>` / `<blockquote>` / `<hr>`。

- 一切外来文本必须转义（`& < > " '`）
- 不要塞 `<script>` / `<style>` / `<iframe>`
- 空便签正文给 `<p></p>`，不要给空串

---

## 8. 主题变量

`server/themes/<id>.json` 定义，前端 `applyTokens` 写到 `:root` 上，变量名 = token 名加 `--`。

| 分组 | 变量 |
|---|---|
| 底色 | `--bg` `--surface` `--surface-2` `--surface-3` |
| 文字 | `--text` `--text-2` `--muted` `--placeholder` |
| 描边 | `--line` `--line-strong` `--focus-ring` `--hover` |
| 主色 | `--accent` `--accent-fg`（主色上的字） `--accent-soft` |
| 语义 | `--danger` `--danger-soft` `--warn` `--warn-soft` `--success` `--success-soft` `--info` `--info-soft` |
| 便签卡 | `--card-default` `--card-yellow` `--card-green` `--card-blue` `--card-pink` `--card-purple` `--card-orange` |
| 标签字色 | `--tag-yellow` `--tag-green` `--tag-blue` `--tag-pink` `--tag-purple` |
| 形状 | `--radius` `--radius-sm` `--radius-lg` `--shadow` `--shadow-lg` `--scrim` |

共 41 个 token × 2 套（亮 / 暗）。插件只用常量，不要自己算色阶；需要半透明就用 `color-mix(in srgb, var(--accent) 12%, transparent)`。

---

## 9. 生命周期

| 操作 | 生效方式 |
|---|---|
| 新增插件文件夹 | 服务端下次扫描即发现；前端刷新页面 |
| 改 `ui.js` | 刷新页面（必要时硬刷新绕缓存） |
| 改 `manifest.json` | 服务端刷新即可；前端刷新页面 |
| 通过「设置 → 插件」上传新版 zip 更新 `server.js` | **无需重启容器**：安装器自动停旧运行时并 `reloadPlugin`；浏览器刷新页面加载新 `ui.js` |
| 手动在宿主机改挂载目录里的 `server.js` | **需重启容器**，或在「设置 → 插件」里关闭再打开该插件以触发运行时重载 |
| 开关插件 | 服务端立刻；前端刷新页面 |
| 关掉后调 `api.call` | 403 `plugin disabled` |

开发期推荐直接上传 zip 包：改 `ui.js` 刷页面，改 `server.js` 重新打 zip 上传即自动重载；只有手动直接改宿主机目录文件时才需要重启容器或切换开关。

---

## 10. 限额与超时

| 项 | 限制 | 位置（按符号名 grep，不写死行号） |
|---|---|---|
| `ctx.http.fetch` / `json` | 10 秒 | `host.ts` 的 `ctx.http.fetch` |
| `ctx.http.bytes` | 20 秒，单文件 8MB | `host.ts` 的 `ctx.http.bytes` |
| `ctx.files.attach` | 20MB | `host.ts` 的 `ctx.files.attach` |
| `ctx.files.save` | 8MB | `host.ts` 的 `ctx.files.save` |
| `ctx.notes.list` | 默认 200，上限 2000 | `host.ts` 的 `ctx.notes.list` |
| `ctx.search.query` | 默认 30，上限 200 | `host.ts` 的 `ctx.search.query` |
| `ctx.cron.every` | 最小 5 秒 | `host.ts` 的 `ctx.cron.every` |
| 安装包 | ≤20MB | `installer.ts:31` |
| 单文件解压后 | ≤5MB | `installer.ts:33` |
| 解压总量 | ≤60MB | `installer.ts:34` |
| 包内文件数 | ≤800 | `installer.ts:32` |

---

## 11. 安全红线

1. **不要往 `document.body` / `head` / `documentElement` 上挂东西。** `appendChild` / `insertBefore` / `replaceChild` / `append` / `prepend` / `before` / `after` / `replaceWith` 这 8 个方法在插件作用域内**直接抛错**；`innerHTML` / `outerHTML` 的赋值会被**静默吞掉**（连错都不报，只记一条违规）。用 `api.ui.*`。
2. **不要用 `api.http.fetch` 把用户数据转发到 `httpAllowlist` 之外的域。** 前端不受白名单约束，但审核会看。
3. **外来文本一律转义**再进 `innerHTML` 或正文。
4. **不要自己维护附件文件**，走 `ctx.files`。
5. **不要写 `while(true)`**——没有超时保护，会卡死主进程。

---

## 12. 调试

```bash
# 1) 插件是否被发现（返回数组，每项含 enabled / hasUI / hasServer / uiUrl）
curl -b cookie.txt http://localhost:3000/api/plugins

# 2) 启用 / 停用
curl -b cookie.txt -X PATCH http://localhost:3000/api/plugins/<id> \
  -H 'content-type: application/json' -d '{"enabled":true}'

# 3) 直接调服务端方法（绕过 UI，最快定位）
curl -b cookie.txt -X POST http://localhost:3000/api/plugins/<id>/call \
  -H 'content-type: application/json' -d '{"method":"ping","args":{}}'

# 4) 看日志（含 ctx.log 输出）
docker logs -f memopad | grep "\[plugin:<id>\]"

# 5) 静态资源是否可访问
curl -I -b cookie.txt http://localhost:3000/api/plugins/<id>/assets/ui.js
```

DOM 越界违规会打到浏览器控制台。

---

## 13. 打包与安装校验

```bash
cd plugins/my-plugin
zip -r ../my-plugin-0.1.0.zip . -x '.*' -x '__MACOSX/*'
```

**推荐把 `manifest.json` 放在压缩包根目录**（zip 里直接是 `manifest.json`、`ui.js` 等文件）。安装器也兼容只包了一层外层文件夹的情况（会自动剥掉唯一一层目录），但不要多套几层目录。

安装时会被拒的情况（`installer.ts`）：

| 情况 | 报错 |
|---|---|
| 找不到 `manifest.json` | 「压缩包里找不到 manifest.json」 |
| id 含大写 / 下划线 / 空格 | 「id "X" 不合法」 |
| 缺 `version` | 「manifest 缺少 version」 |
| 未知权限 | 「未知权限 "xxx"，可用：notes / search / …」 |
| `server.js` 用了 `export` / `import` | 「用了 ES Module 语法…必须是 CommonJS」 |
| 含 `.html` / `.sh` 等 | 「不允许的文件类型」 |
| 含 `../` 或符号链接 | 「向上穿越」/「不允许符号链接」 |
| 超体积 / 文件数 | 对应提示 |

**容易漏看的一条**：`server.js` 的 ESM 检查只看**行首**有没有 `export` / `import`（缩进的不查，避免误报字符串模板）。`ui.js` 写成 CommonJS 不会被拦，但页面加载时白屏。

---

## 14. 两个可抄的范例

| 目录 | 演示什么 | 注意 |
|---|---|---|
| `plugins/mi-note-import/`（当前 0.2.0） | 服务端 Cookie 拉取 + `ctx.http.bytes` 下载正文图片 + `ctx.files.attach` 挂附件回写正文 + 前端进度展示 | 演示 `http` + `httpAllowlist` + `files` + `notes` 组合。注意先检查 `contentType` 以 `image/` 开头；小米/OPPO 相关实现参考了弄文笔记代码 |
| `plugins/oppo-note-import/` | 纯前端插件：配合 `extract-console.js` 在 OPPO 云端网页控制台抓出已解密数据，再在插件页导入本地解析结果落库 | 没有 `server.js`，适合「数据在浏览器本地就能拿到」的场景 |

其它可参考：`timestamp`（最简单的服务端插件）、`hitokoto`（联网取文本）、`tag-weekly`（定时任务）、`file-box`（附件）、`blog`（对外路由）。

---

## 15. 给 AI 的任务模板

> 整段复制，只改最后一句的「我要的插件」。

```
你在为 MemoPad（自托管便签，Node 22 + Hono + SQLite + React，当前 2.3.11）写插件。

先读本仓库 docs/plugin-ai-spec.md 全文。若在 MemoPad 主仓库工作，再对照源码：
server/src/plugins/host.ts（ctx 与权限）、server/src/plugins/installer.ts（安装校验）、
web/src/plugin/types.ts（前端 api），文档与代码冲突时以代码为准。

硬约束（违反就废）：
1. 纯 JS，无依赖。ui.js 是 ES module（export async function activate(api)）；
   server.js 是 CommonJS（module.exports = { init, onCall }），写 export 会被拒装。
2. 服务端沙箱只有 console 一个全局。没有 require / fs / fetch / Buffer / URL / process /
   setTimeout / crypto。网络走 ctx.http，数据走 ctx.notes / ctx.storage / ctx.files。
3. 权限只能取：notes / search / files / http / storage / users / routes / editor / time / types。
   写别的会安装失败。出网必须配 httpAllowlist，前缀要带结尾斜杠。
   manifest 里设置表单字段名写 settings（不是 settingsSchema）。
4. 落库用服务端 ctx.notes.create()（它会生成 content_text 和标题）。
   要挂图片就必须先拿到 noteId，所以导入类插件一律服务端建、服务端挂附件。
5. 图片走 ctx.files.attach({ noteId, data: base64, mime })，返回的 url 写进正文 <img src>。
   单张失败只占位 + 记日志，不要抛整批。
6. 界面只能用 api.ui.entry / modal / mount / pushView / css / el。
   严禁在 document.body / head / documentElement 上挂任何东西（会抛错）。
7. 样式走 api.ui.css()，颜色只用主题变量（--text / --muted / --surface / --accent / --line / --radius…），
   不许写死色值。
8. 有层级用 surface: 'page' + api.ui.pushView()，返回键内核管，不要自己写路由。
9. 异步回来先判 m.closed()；mount 句柄用完 dispose()。
10. 批量任务在前端分片（每批 ≤5），逐条统计成败；所有 api.call 套 try/catch；
    外来文本一律转义。

交付：
- plugins/<id>/ 含 manifest.json + ui.js（+ 需要时 server.js）
- server.js 里一个不联网的 selftest 方法（或前端一个自检按钮）
- 30 行以内的使用说明
- 打包命令 zip -r <id>-<version>.zip . -x '.*'

我要的插件是：<这里写需求>
```

---

## 16. 提交前检查清单

**能装上**

- [ ] `manifest.json` 在压缩包根目录，`id` 全小写连字符，`version` 有值
- [ ] `permissions` 里没有白名单外的名字（尤其别写 `notify`）
- [ ] 要联网的域都在 `httpAllowlist` 里，且以 `/` 结尾
- [ ] `server.js` 没有 `export` / `import`
- [ ] 包内没有 `.html` / `.sh` / `.py`，没有符号链接

**能跑起来**

- [ ] `ui.js` 导出 `activate`，`server.js` 导出 `onCall`
- [ ] 用到的 `ctx.*` 都在 `permissions` 里声明了
- [ ] `ctx.types.register` / `ctx.routes` / `ctx.cron` 都在 `init` 里注册
- [ ] 没有往 `body` / `head` / `html` 上挂任何东西
- [ ] `api.ui.modal()` 只在点击回调里调

**数据正确**

- [ ] 服务端返回的 snake_case 字段没被当前端驼峰用
- [ ] 建便签后 `content_text` 有值（卡片有摘要、能搜到）
- [ ] 图片经 `ctx.files.attach` 落了附件，正文用的是返回的 `url`
- [ ] 单条失败不影响整批，最后有成功 / 失败计数

**界面合格**

- [ ] 只用主题变量，暗色模式下不瞎
- [ ] 有层级的界面用 `pushView`，返回键能用
- [ ] 异步回填前判了 `m.closed()`

**收尾**

- [ ] 涨了 `version`（否则用户每次都要手动确认覆盖）
- [ ] 写了使用说明
- [ ] `ctx.log` 里没有打账号、Cookie、token
