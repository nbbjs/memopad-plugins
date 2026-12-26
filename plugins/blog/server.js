/**
 * 微型博客插件（服务端）
 * ------------------------------------------------------------------
 * 这个插件是"内核只提供原语"的证明：博客功能一行没进内核，
 * 全部靠 ctx 的三样能力拼出来——
 *   ctx.types.register()  注册 article 类型
 *   ctx.notes.list()      取文章
 *   ctx.routes.get()      对外暴露页面（manifest.public = true 才免令牌）
 * 产出：/x/blog/blog（首页）、/x/blog/blog/:id（文章页）、/x/blog/rss.xml（订阅源）
 */

const SITE_TITLE = 'MemoPad 博客'

/** HTML 转义，插件渲染字符串时必备 */
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

function fmtDate(iso) {
  const d = new Date(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * 站点前缀（v1.1.0 修）
 * ------------------------------------------------------------------
 * 走飞牛统一网关时，博客的真实地址是 /app/memopad/x/blog/blog。
 * 内核在剥前缀那一层会塞一个 `x-memopad-prefix` 头（见 server/src/lib/gateway.ts），
 * 插件这边照着拼就够了；端口直连时这个头不存在，前缀就是空串。
 *
 * 以前这里用的是 `./文章id` 这种相对链接 —— 首页在 /x/blog/blog，
 * 相对解析成 /x/blog/文章id，而文章路由是 /x/blog/blog/:id，点开必定 404。
 */
/** 已加密的便签不算文章：hidden 或标题带 🔒 的，一律不对外发（v1.0.1） */
function isSealed(n) {
  if (!n) return true
  if (n.hidden === true || n.hidden === 1) return true
  return /^\s*🔒/.test(String(n.title || ''))
}

/** 取所有可外发文章（统一入口，避免首页 / RSS / 计数三处口径不一） */
function articleRows(ctx, limit) {
  return ctx.notes.list({ type: 'article', limit }).filter((n) => !isSealed(n))
}

function siteBase(req) {
  const h = (req && req.headers) || {}
  const pre = String(h['x-memopad-prefix'] || '').replace(/\/+$/, '')
  // 注意是「本插件的路由根」而不是站点根：important，漏掉 /x/blog 会拼出 /blog/xxx
  return pre + '/x/blog'
}

/** RSS 里的 <link> 必须是绝对地址，阅读器才认；拿不到 Host 时退回站内路径 */
function absUrl(req, path) {
  const base = siteBase(req)
  const h = (req && req.headers) || {}
  const host = h['x-forwarded-host'] || h.host || ''
  if (!host) return base + path
  const proto = h['x-forwarded-proto'] || 'http'
  return `${proto}://${host}${base}${path}`
}

/** 全站共用的样式：博客的观感由插件自己决定，内核不掺和 */
const CSS = `
:root{color-scheme:light}
body{margin:0;background:#f2f5fa;color:#1f2430;
  font:16px/1.75 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:720px;margin:0 auto;padding:48px 20px 80px}
.site-title{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#646e82;
  text-decoration:none;display:inline-block;margin-bottom:32px;font-weight:600}
h1{font-size:28px;line-height:1.35;margin:0 0 8px;color:#1f2430}
.meta{color:#8a93a3;font-size:13px;margin-bottom:28px}
.list{list-style:none;padding:0;margin:0}
.list li{padding:20px 0;border-bottom:1px solid #e3e8f0}
.list a{color:#1f2430;text-decoration:none;font-size:19px;font-weight:600}
.list a:hover{color:#ff7151}
.excerpt{color:#6b7280;font-size:14px;margin:6px 0 0}
article img{max-width:100%;border-radius:14px}
article p{margin:0 0 16px}
.back{color:#646e82;font-size:15px;text-decoration:none;display:inline-flex;align-items:center;
  min-height:44px;padding:0 14px;border:1px solid #e3e8f0;border-radius:12px;background:#fff}
.empty{color:#8a93a3;padding:60px 0;text-align:center}
@media (max-width:640px){
  .wrap{padding:28px 16px 64px}
  h1{font-size:23px}
  .list a{font-size:17px}
}
`

function layout(base, title, body) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(SITE_TITLE)}</title>
<style>${CSS}</style></head>
<body><div class="wrap">
<a class="site-title" href="${esc(base)}/blog">${esc(SITE_TITLE)}</a>
${body}
</div></body></html>`
}

exports.init = (ctx) => {
  // 1) 注册便签类型：只有 type=article 的便签才会被博客收录
  ctx.types.register({ name: 'article', label: '文章', icon: '📄' })

  // 2) 首页：文章列表
  ctx.routes.get('/blog', (req) => {
    const base = siteBase(req)
    const rows = articleRows(ctx, 100)
    if (!rows.length) {
      return layout(base, '首页', `<div class="empty">还没有文章。在 MemoPad 里新建便签，点工具栏的「📄 发布为文章」即可。</div>`)
    }
    const items = rows.map((n) => `
      <li>
        <a href="${esc(base)}/blog/${esc(n.id)}">${esc(n.title || '无标题')}</a>
        <div class="meta">${fmtDate(n.updated_at)}</div>
        <p class="excerpt">${esc((n.content_text || '').slice(0, 90))}</p>
      </li>`).join('')
    return layout(base, '首页', `<ul class="list">${items}</ul>`)
  })

  // 3) 文章页：:id 由宿主解析后放进 req.params
  ctx.routes.get('/blog/:id', (req) => {
    const base = siteBase(req)
    const note = ctx.notes.get(req.params.id)
    if (!note || note.deleted_at || note.type !== 'article') {
      return {
        status: 404,
        contentType: 'text/html; charset=utf-8',
        body: layout(base, '未找到', `<div class="empty">
          这篇文章不存在、已被下线，或不在当前账号的库里。<br>
          编号：<code>${esc(String(req.params.id || ''))}</code><br>
          （公开页面按未登录访客的身份读主账号的库；想看自己的文章，请从应用内「博客」页打开，那里带登录态。）<br>
          <a href="${esc(base)}/blog">← 回博客首页</a></div>`),
      }
    }
    return layout(base, note.title || '无标题', `
      <a class="back" href="${esc(base)}/blog">← 返回列表</a>
      <h1>${esc(note.title || '无标题')}</h1>
      <div class="meta">${fmtDate(note.created_at)}</div>
      <article>${note.content || ''}</article>`)
  })

  // 4) RSS：给阅读器订阅用（同一个插件里再挂一条路由）
  ctx.routes.get('/rss.xml', (req) => {
    const rows = articleRows(ctx, 30)
    const items = rows.map((n) => `
    <item>
      <title>${esc(n.title || '无标题')}</title>
      <link>${esc(absUrl(req, `/blog/${n.id}`))}</link>
      <guid>${esc(n.id)}</guid>
      <pubDate>${new Date(n.updated_at).toUTCString()}</pubDate>
      <description>${esc((n.content_text || '').slice(0, 200))}</description>
    </item>`).join('')
    return {
      contentType: 'application/rss+xml; charset=utf-8',
      body: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>${esc(SITE_TITLE)}</title>
  <link>${esc(absUrl(req, '/blog'))}</link>
  <description>MemoPad 便签里标记为「文章」的内容</description>
  ${items}
</channel></rss>`,
    }
  })

  // 5) 定时任务：每天凌晨 3 点做一次"文章体检"，证明 cron 通道可用
  ctx.cron.daily('03:00', () => {
    const n = articleRows(ctx, 1000).length
    ctx.log('每日巡检：当前文章 ' + n + ' 篇')
  }, 'daily-audit')

  // 6) 便签更新时打一行日志，证明事件广播真的在跑
  ctx.events.on('note.updated', (payload) => {
    if (payload && payload.id) ctx.log('文章更新：' + payload.id)
  })
}

/** 前端 api.call('articles') 的入口：整页视图里列文章用 */
exports.onCall = (ctx, method) => {
  if (method !== 'articles') throw new Error('未知方法：' + method)
  return articleRows(ctx, 200)
}
