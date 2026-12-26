/**
 * 小米笔记导入 · 服务端
 * ------------------------------------------------------------------
 * 为什么必须有服务端：浏览器直连 i.mi.com 会被 CORS 拦，而且 Cookie 不该在
 * 页面上明文流转。所以"抓取 + 解析"放这里，"落库"仍交给前端插件
 * （前端走 /api/notes 建便签，标题和检索用文本才由核心自动生成）。
 *
 * 沙箱限制（写代码时必须知道）：
 *   - 没有 fetch / require / fs，网络只能走 ctx.http（强制白名单，单次 10 秒）
 *   - ctx.http 只返回文本，拿不到二进制 → 图片暂时无法落成附件，
 *     统一用「［图片］」占位，等核心补上二进制能力再升级
 *
 * 协议来源：小米云网页版（i.mi.com/note/h5）的私有接口，属于公开可观察的事实，
 * 代码为独立实现，未复制 GPL 项目的实现。
 */

// 小米云主域与图片/接口镜像域，主域 401 时切镜像重试
const HOSTS = ['https://i.mi.com', 'https://s010.i.mi.com']

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Referer: 'https://i.mi.com/note/h5',
  Accept: 'application/json, text/plain, */*',
}

/** 带 Cookie 请求小米云，返回 data 字段；401/403 自动换镜像域 */
async function miGet(ctx, path, cookie) {
  let lastStatus = 0
  for (const host of HOSTS) {
    const res = await ctx.http.json(host + path, { headers: { ...HEADERS, Cookie: cookie } })
    lastStatus = res.status
    if (res.ok && res.data && res.data.code === 0) return res.data.data
    // code 非 0 且给了解释，直接抛出更有用的信息
    if (res.ok && res.data && res.data.code !== undefined && res.data.code !== 0) {
      throw new Error(res.data.description || res.data.desc || `小米云返回 code=${res.data.code}`)
    }
    if (res.status === 401 || res.status === 403) continue
    if (res.status === 200 && !res.data) throw new Error('小米云返回了非 JSON 内容，Cookie 可能已失效')
    if (!res.ok) throw new Error(`小米云返回 HTTP ${res.status}`)
    return res.data && res.data.data
  }
  throw new Error(`Cookie 无效或已过期（HTTP ${lastStatus}）`)
}

/* ---------------- 内容解析 ---------------- */

const safeJson = (v) => {
  if (!v) return {}
  if (typeof v === 'object') return v
  try { return JSON.parse(v) } catch { return {} }
}

/** 图片附件 id 列表：不同版本小米把图片信息塞在不同字段里，逐个兜底 */
function imageIds(entry) {
  const extra = safeJson(entry.extraInfo)
  const setting = safeJson(entry.setting)
  const pools = [extra.imgs, extra.noteImgInfos, extra.images, extra.attachments, setting.data]
  const list = pools.find((p) => Array.isArray(p) && p.length > 0) || []
  return list
    .map((it) => (typeof it === 'string' ? it : (it && (it.fileId || it.fileid || it.id)) || ''))
    .filter((id) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{6,}$/.test(id))
}

/** 有效的小米 fileId：形如 `<userId>.<22位随机串>`，例 `1234567.A1b2C3d4E5f6G7h8I9j0K1` */
const isFileId = (s) => /^[A-Za-z0-9][A-Za-z0-9._-]{6,}$/.test(String(s || ''))

/** 图片哨兵：正文里先埋这个，落库时再换成真实附件地址（v0.2） */
const imgToken = (fileId) => `\u0001IMG:${fileId || ''}\u0001`
const IMG_TOKEN_RE = /\u0001IMG:([^\u0001]*)\u0001/g

/**
 * 把正文里所有图片位置统一成哨兵，并带上 fileId —— 这是 v0.2 的关键改动。
 * v0.1 把它换成了无属性的 `<i data-mi-img>`，fileId 当场丢失，后来想下载也找不回来。
 * 现在四种写法都保留 id：
 *   - `<img fileid="X" ...>`        ← 2024+ 的小米云（实测正文就是这个）
 *   - `☺<N/>`                       ← 老格式，N 是 extraInfo.imgs 的下标
 *   - `☺ 裸fileId`                  ← 更老的格式
 *   - `裸fileId<0/>`                ← 只有图片的笔记
 */
function normalizeImages(html, entry) {
  const ids = imageIds(entry)
  const used = new Set()

  // 1) 已经是 <img> 的：优先取 fileid 属性，其次从 src 里抽，最后才留空哨兵
  let out = html.replace(/<img\b[^>]*>/gi, (tag) => {
    const byAttr = tag.match(/\bfileid\s*=\s*["']([^"']+)["']/i)
    const bySrc = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)
    let fid = byAttr ? byAttr[1] : ''
    if (!fid && bySrc) {
      const q = String(bySrc[1]).match(/[?&]fileid=([^&]+)/i)
      if (q) fid = decodeURIComponent(q[1])
      else if (isFileId(bySrc[1])) fid = bySrc[1]
    }
    return imgToken(isFileId(fid) ? fid : '')
  })

  // 2) ☺<N/> → 取 imgs[N]
  out = out.replace(/[\u263A\u263B]\s*<(\d+)\s*\/>/g, (_m, n) => {
    const idx = Number(n)
    if (ids[idx]) used.add(idx)
    return imgToken(ids[idx] || '')
  })

  // 3) ☺ 后面跟一个裸 fileId（老版本格式）
  out = out.replace(/[\u263A\u263B][^A-Za-z0-9]{0,8}([A-Za-z0-9][A-Za-z0-9._-]{10,})/g, (_m, fid) => imgToken(fid))

  // 4) 裸露 fileId<N/> 短格式（只有图片的笔记常见）
  out = out.replace(/([A-Za-z0-9][A-Za-z0-9._-]{6,})\s*<\d+\s*\/>/g, (_m, id) => {
    if (!/[A-Za-z]/.test(id)) return _m
    return imgToken(id)
  })

  // 5) 剩下的裸 ☺：按序消费还没用过的 imgs
  let cursor = 0
  out = out.replace(/[\u263A\u263B]/g, () => {
    while (cursor < ids.length && used.has(cursor)) cursor++
    const fid = ids[cursor]
    if (fid) { used.add(cursor); cursor++ }
    return imgToken(fid || '')
  })

  // 6) 去掉孤儿段落索引 <0/> <12 />
  out = out.replace(/<\d+\s*\/>/g, '')

  return out
}

/**
 * 小米自定义标签 → 标准 HTML。
 * 用「标签映射表 + 逐个 replace」而不是写 AST 解析器：小米的标签是扁平结构，
 * 没有嵌套，正则替换足够，也更好维护。
 */
const BLOCK_MAP = [
  [/<size[^>]*>/gi, '<h1>'], [/<\/size>/gi, '</h1>'],
  [/<mid-size[^>]*>/gi, '<h2>'], [/<\/mid-size>/gi, '</h2>'],
  [/<h3-size[^>]*>/gi, '<h3>'], [/<\/h3-size>/gi, '</h3>'],
  [/<quote[^>]*>/gi, '<blockquote>'], [/<\/quote>/gi, '</blockquote>'],
  [/<line\s*\/?>/gi, '<hr>'],
  [/<center[^>]*>/gi, '<p style="text-align:center">'], [/<\/center>/gi, '</p>'],
  [/<right[^>]*>/gi, '<p style="text-align:right">'], [/<\/right>/gi, '</p>'],
  [/<left[^>]*>/gi, '<p>'], [/<\/left>/gi, '</p>'],
]

const INLINE_MAP = [
  [/<b(\s[^>]*)?>/gi, '<strong>'], [/<\/b>/gi, '</strong>'],
  [/<i(\s[^>]*)?>/gi, '<em>'], [/<\/i>/gi, '</em>'],
  [/<u(\s[^>]*)?>/gi, '<u>'], [/<\/u>/gi, '</u>'],
  [/<delete(\s[^>]*)?>/gi, '<s>'], [/<\/delete>/gi, '</s>'],
  [/<background[^>]*>/gi, '<mark>'], [/<\/background>/gi, '</mark>'],
  [/<fold[^>]*>/gi, ''], [/<\/fold>/gi, ''],
]

/** 任务清单：checked 属性决定勾选状态 */
function convertCheckboxes(html) {
  return html
    .replace(/<checkbox[^>]*checked\s*=\s*"true"[^>]*>([\s\S]*?)<\/checkbox>/gi,
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><div>$1</div></li></ul>')
    .replace(/<checkbox[^>]*checked\s*=\s*"false"[^>]*>([\s\S]*?)<\/checkbox>/gi,
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><div>$1</div></li></ul>')
    .replace(/<checkbox-on[^>]*>([\s\S]*?)<\/checkbox-on>/gi,
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><div>$1</div></li></ul>')
    .replace(/<checkbox-off[^>]*>([\s\S]*?)<\/checkbox-off>/gi,
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><div>$1</div></li></ul>')
}

const decodeEntities = (s) =>
  s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
   .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

const stripTags = (s) => decodeEntities(String(s || '').replace(/<[^>]+>/g, ''))

/** 正文转 HTML：小米用 \n 分段，没有 <p>，所以要自己包 */
function toHtml(content, entry) {
  if (!content) return '<p></p>'
  let html = normalizeImages(String(content), entry)
  html = convertCheckboxes(html)
  for (const [re, rep] of [...BLOCK_MAP, ...INLINE_MAP]) html = html.replace(re, rep)

  const blocks = []
  for (const raw of html.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (/^<(h[1-6]|p|ul|ol|li|blockquote|hr|div|mark|s\b|strong|em|u\b)/i.test(line) || /^<\//.test(line)) {
      blocks.push(line)
    } else {
      blocks.push(`<p>${line}</p>`)
    }
  }
  html = blocks.join('\n')

  // 哨兵保持原样 —— 由落库那一步换成真实附件地址（v0.2）。
  // 纯展示（detail / selftest）走 flattenTokens() 折成文字。

  // 清掉残留的自定义标签与空段落
  html = html.replace(/<\/?(?:text|color|checkbox|size|mid-size|h3-size)[^>]*>/gi, '')
  html = html.replace(/<p>\s*<\/p>/gi, '')
  return html.trim() || '<p></p>'
}

/** 哨兵折成可读文字：没有二进制能力的场景（纯预览/老前端）用 */
const flattenTokens = (html) => html.replace(IMG_TOKEN_RE, '<span>［图片］</span>')

/** 标题：优先 extraInfo.title，其次正文首个非图片行，最后 subject */
function pickTitle(entry, content) {
  const extra = safeJson(entry.extraInfo)
  if (extra.title && String(extra.title).trim()) return String(extra.title).trim().slice(0, 120)

  for (const line of String(content || '').split('\n')) {
    const plain = stripTags(line.replace(/[\u263A\u263B]/g, '')).trim()
    if (plain) return plain.slice(0, 120)
  }
  const subject = stripTags(entry.subject || '').trim()
  return subject ? subject.slice(0, 120) : '未命名笔记'
}

const tsToIso = (v) => {
  if (!v) return null
  const n = typeof v === 'number' ? v : parseInt(String(v), 10)
  if (!n) return null
  return new Date(n < 1e11 ? n * 1000 : n).toISOString()
}

/* ---------------- 图片落附件（v0.2） ---------------- */

/**
 * 小米云图片地址。实测（2026-12）：`/file/full?type=note_img&fileid=...` 会 302 到
 * `ali.xmssdn.micloud.mi.com/...`，那个地址自带签名，**不需要 Cookie 也能取到**；
 * `/note/file/<id>` 这条路对 note_img 返回 404，只留作兜底。
 */
const MI_IMG_URL = (fileId) =>
  `https://i.mi.com/file/full?type=note_img&fileid=${encodeURIComponent(fileId)}`

/** 内核按 mime 定扩展名，只有这四个能在正文里直接显示 */
const IMG_MIME_OK = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/**
 * 下载一张图并挂到便签上，返回 `{ url }`。
 * 三道闸门：contype 必须是图片（Cookie 失效时小米会回登录页 HTML）、格式必须可显示、
 * 大小由内核 8MB 兜底。任何一步不过就抛，由调用方降级成占位。
 */
async function attachImage(ctx, fileId, cookie, noteId) {
  const res = await ctx.http.bytes(MI_IMG_URL(fileId), {
    headers: { ...HEADERS, Cookie: cookie },
  })
  const mime = String(res.contentType || '').split(';')[0].trim().toLowerCase()
  if (!mime.startsWith('image/')) throw new Error(`返回的不是图片（${res.contentType || '空'}）`)
  if (!IMG_MIME_OK[mime]) throw new Error(`格式不支持（${mime}）`)
  const { url } = ctx.files.attach({ noteId, data: res.base64, mime })
  return { url, mime, size: res.size }
}

/* ---------------- 对外方法 ---------------- */

module.exports = {
  async onCall(ctx, method, args) {
    const a = args || {}
    const cookie = typeof a.cookie === 'string' ? a.cookie.trim() : ''

    // 1) 校验 Cookie：能拿到第一页就说明还活着
    if (method === 'verify') {
      if (!cookie) throw new Error('请先填写 Cookie')
      const page = await miGet(ctx, `/note/full/page/?ts=${Date.now()}&limit=1`, cookie)
      const total = page && page.entries ? page.entries.length : 0
      return { valid: true, sample: total, lastPage: !!(page && page.lastPage) }
    }

    // 2) 拉列表：分页直到 lastPage，最多 20 页（4000 条）防止跑飞
    if (method === 'list') {
      if (!cookie) throw new Error('请先填写 Cookie')
      const maxPages = Math.min(Number(a.maxPages) || 10, 20)
      const entries = []
      const folders = {}
      let syncTag = null
      for (let i = 0; i < maxPages; i++) {
        let path = `/note/full/page/?ts=${Date.now()}&limit=200`
        if (syncTag) path += `&syncTag=${encodeURIComponent(syncTag)}`
        const page = await miGet(ctx, path, cookie)
        if (page && Array.isArray(page.entries)) entries.push(...page.entries)
        if (page && Array.isArray(page.folders)) page.folders.forEach((f) => { folders[f.id] = f.subject })
        syncTag = page && page.syncTag
        if (!page || page.lastPage) break
      }

      ctx.log('拉取到', entries.length, '条笔记')
      return {
        total: entries.length,
        folders,
        notes: entries.map((e) => ({
          id: e.id,
          title: pickTitle(e, e.snippet || e.content),
          snippet: stripTags(String(e.snippet || '')).replace(/\s+/g, ' ').trim().slice(0, 80),
          folder: folders[e.folderId] || '',
          created: tsToIso(e.createDate),
          modified: tsToIso(e.modifyDate),
        })),
      }
    }

    // 3) 拉详情并转 HTML：前端一次传 5 个 id，避免超过 10 秒超时
    if (method === 'detail') {
      if (!cookie) throw new Error('请先填写 Cookie')
      const ids = Array.isArray(a.ids) ? a.ids.slice(0, 10) : []
      if (!ids.length) throw new Error('没有要抓取的笔记 id')
      const out = []
      for (const id of ids) {
        try {
          const data = await miGet(ctx, `/note/note/${encodeURIComponent(id)}/?ts=${Date.now()}`, cookie)
          const entry = (data && data.entry) || null
          if (!entry) { out.push({ id, ok: false, error: '笔记不存在' }); continue }
          out.push({
            id,
            ok: true,
            title: pickTitle(entry, entry.content),
            // 纯预览：图片折成可读文字（真正落库走 import，会把图挂成附件）
            html: flattenTokens(toHtml(entry.content || '', entry)),
            created: tsToIso(entry.createDate),
          })
        } catch (err) {
          out.push({ id, ok: false, error: err.message })
        }
      }
      return { notes: out }
    }

    // 4) 自检：不联网，验证标签转换是否符合预期（给开发者/排障用）
    if (method === 'selftest') {      const sample = a.entry || {
        extraInfo: JSON.stringify({ title: '自检标题', imgs: ['abcd1234EFGH'] }),
        content: '<size>自检标题</size>\n普通段落 ☺<0/>\n<checkbox checked="false">待办一件</checkbox>\n<line/>\n<b>加粗</b>和<delete>删除线</delete>',
      }
      return { title: pickTitle(sample, sample.content), html: flattenTokens(toHtml(sample.content, sample)) }
    }

    // 5) 真导入：服务端建便签 → 下载图 → 挂附件 → 回写正文
    //    为什么落库放服务端：ctx.files.attach() 要 noteId，而 noteId 只有建的时候拿得到。
    //    前端建完再去服务端挂，只能按时间反查，多条并发必然串。
    if (method === 'import') {
      if (!cookie) throw new Error('请先填写 Cookie')
      const ids = Array.isArray(a.ids) ? a.ids.slice(0, 20) : []
      if (!ids.length) throw new Error('没有要导入的笔记 id')

      const out = []
      for (const id of ids) {
        const item = { id, ok: false, images: { ok: 0, failed: 0 } }
        try {
          const data = await miGet(ctx, `/note/note/${encodeURIComponent(id)}/?ts=${Date.now()}`, cookie)
          const entry = (data && data.entry) || null
          if (!entry) throw new Error('笔记不存在')

          const title = pickTitle(entry, entry.content)
          const draft = toHtml(entry.content || '', entry)   // 图位置是哨兵，带 fileId

          // 建便签时先放没有哨兵的版本，免得 \u0001IMG:...\u0001 混进 content_text
          const noteId = ctx.notes.create({ title, content: flattenTokens(draft) })

          // 同一张图在正文里出现多次只下一次
          const fileIds = [...new Set([...draft.matchAll(IMG_TOKEN_RE)].map((m) => m[1]).filter(isFileId))]
          const urlByFileId = new Map()
          for (const fid of fileIds) {
            try {
              const r = await attachImage(ctx, fid, cookie, noteId)
              urlByFileId.set(fid, r.url)
              item.images.ok++
            } catch (err) {
              item.images.failed++
              ctx.log(`图 ${fid} 没挂上：${err.message}`, 'warn')
            }
          }

          if (fileIds.length) {
            // 挂上的换成真实地址，没挂上的留可读占位
            const finalHtml = draft.replace(IMG_TOKEN_RE, (_m, fid) => {
              const url = urlByFileId.get(fid)
              return url ? `<img src="${url}" />` : '<span>［图片］</span>'
            })
            ctx.notes.update(noteId, { content: finalHtml })
          }

          item.noteId = noteId
          item.title = title
          item.ok = true
        } catch (err) {
          item.error = err.message
        }
        out.push(item)
      }

      ctx.log(`导入 ${out.filter((x) => x.ok).length}/${out.length} 条，图片 ${out.reduce((s, x) => s + x.images.ok, 0)} 张`)
      return { notes: out }
    }

    throw new Error('未知方法: ' + method)
  },
}
