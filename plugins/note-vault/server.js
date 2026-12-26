/**
 * 便签保险箱 · 服务端
 * ------------------------------------------------------------------
 * 这里**不做任何密码学**，只当仓库和清单：
 *   - 存凭据包（密码/恢复码包出来的密钥，服务端解不开）
 *   - 存每条便签的密文
 *   - 存索引（哪条便签被锁了、序号、时间）
 *   - 给前端列"还能上锁的便签"
 *
 * 为什么密码学一定在前端：服务端沙箱只有 console，没有 require / crypto / Buffer
 * （实测 typeof 全是 undefined），根本算不了；而且一旦放服务端，密码就得进来。
 *
 * 存储键（plugin_kv，跟插件同生共死，但随数据库备份走）：
 *   vault/meta        { saltP, wrapP, saltR, wrapR, verify, hint, createdAt }
 *   vault/index       { "<noteId>": { seq, at } }
 *   vault/i/<noteId>  { p: 正文密文包, t: 标题密文包, seq, at }
 */

const META_KEY = 'vault/meta'
const INDEX_KEY = 'vault/index'
const ITEM_PREFIX = 'vault/i/'
/** 一次最多列这么多条候补，太多了页面滚不动，也没人真会一次锁几百条 */
const MAX_CANDIDATES = 500

const readIndex = (ctx) => ctx.storage.get(INDEX_KEY) || {}

/**
 * 已加密便签的正文占位标记。
 * 两个用途：① 认出"索引丢了但其实锁着"的便签；② 给这条便签留一个非空正文，
 * 免得编辑器和列表把它当空便签处理。
 */
const PLACEHOLDER_MARK = 'data-vault-note'

function isPlaceholder(html) {
  return typeof html === 'string' && html.indexOf(PLACEHOLDER_MARK) >= 0
}

/**
 * 生成占位正文：**只有标记，没有文字**。
 * 0.1.0 曾在这里写两行提示（"已加密…打开扩展查看"），用户在卡片上看到的是
 * 标题「🔒 保险箱 01」+ 同样意思的两行字，纯属重复。锁标记交给标题就够了。
 */
function placeholderHtml() {
  return `<p ${PLACEHOLDER_MARK}="1"></p>`
}

module.exports = {
  /** 占位正文由前端 api.notes.update 写入，这里只提供统一文案，避免两边写岔 */
  placeholderHtml,

  async onCall(ctx, method, args) {
    const a = args || {}
    switch (method) {
      /* ---------------- 状态与凭据 ---------------- */
      case 'status': {
        const meta = ctx.storage.get(META_KEY)
        const idx = readIndex(ctx)
        const ids = Object.keys(idx)
        return {
          inited: !!meta,
          hint: (meta && meta.hint) || '',
          createdAt: (meta && meta.createdAt) || '',
          count: ids.length,
          // 凭据包原样下发，前端拿去解；服务端不知道密码，也解不开
          cred: meta
            ? {
                saltP: meta.saltP, wrapP: meta.wrapP, saltR: meta.saltR, wrapR: meta.wrapR,
                verify: meta.verify, iterP: meta.iterP || 0, iterR: meta.iterR || 0,
              }
            : null,
        }
      }

      /** 首次设密码。已存在时拒绝，除非明确 force（重置保险箱） */
      case 'setup': {
        const old = ctx.storage.get(META_KEY)
        if (old && !a.force) throw new Error('保险箱已经初始化过了')
        if (!a.saltP || !a.wrapP || !a.saltR || !a.wrapR || !a.verify) throw new Error('凭据包不完整')
        ctx.storage.set(META_KEY, {
          saltP: a.saltP,
          wrapP: a.wrapP,
          saltR: a.saltR,
          wrapR: a.wrapR,
          verify: a.verify,
          // 迭代次数跟着凭据一起存：将来调高默认值，老数据仍按当初的次数解
          iterP: Number(a.iterP) || 0,
          iterR: Number(a.iterR) || 0,
          hint: String(a.hint || '').slice(0, 60),
          createdAt: new Date().toISOString(),
        })
        return { ok: true }
      }

      /** 改密码 / 换恢复码：前端用已解锁的密钥算好新凭据再传上来 */
      case 'rekey': {
        const meta = ctx.storage.get(META_KEY)
        if (!meta) throw new Error('保险箱还没初始化')
        if (!a.saltP || !a.wrapP || !a.verify) throw new Error('凭据包不完整')
        ctx.storage.set(META_KEY, {
          ...meta,
          saltP: a.saltP,
          wrapP: a.wrapP,
          saltR: a.saltR || meta.saltR,
          wrapR: a.wrapR || meta.wrapR,
          verify: a.verify,
          iterP: Number(a.iterP) || meta.iterP || 0,
          iterR: Number(a.iterR) || meta.iterR || 0,
          hint: a.hint !== undefined ? String(a.hint).slice(0, 60) : meta.hint,
          updatedAt: new Date().toISOString(),
        })
        return { ok: true }
      }

      case 'setHint': {
        const meta = ctx.storage.get(META_KEY)
        if (!meta) throw new Error('保险箱还没初始化')
        meta.hint = String(a.hint || '').slice(0, 60)
        ctx.storage.set(META_KEY, meta)
        return { ok: true }
      }

      /* ---------------- 密文条目的读写 ---------------- */
      /** 列表：只给标题密文，正文等点开再取，省流量 */
      case 'list': {
        const idx = readIndex(ctx)
        const out = []
        for (const id of Object.keys(idx)) {
          const item = ctx.storage.get(ITEM_PREFIX + id)
          if (!item) continue
          out.push({ id, seq: item.seq, at: item.at, t: item.t })
        }
        out.sort((x, y) => (x.seq || 0) - (y.seq || 0))
        return out
      }

      case 'get': {
        if (!a.id) throw new Error('缺少 id')
        const item = ctx.storage.get(ITEM_PREFIX + a.id)
        if (!item) throw new Error('这条便签的密文不在了')
        return item
      }

      /**
       * 存一条密文。
       * **调用顺序很重要**：前端必须先把密文存进来、再改便签正文。
       * 反过来的话，中途失败会得到"便签只剩占位、密文没存"= 内容永久丢失。
       */
      case 'put': {
        if (!a.id || !a.p || !a.t) throw new Error('密文不完整')
        const at = new Date().toISOString()
        const idx = readIndex(ctx)
        // 序号由服务端分配（已有条目的序号保持不变）：前端自己算会在并发或清单
        // 未加载完时算出重号，标题就撞车了
        let seq = idx[a.id] && idx[a.id].seq
        if (!seq) {
          let max = 0
          for (const k of Object.keys(idx)) {
            const v = idx[k]
            if (v && v.seq > max) max = v.seq
          }
          seq = max + 1
        }
        ctx.storage.set(ITEM_PREFIX + a.id, { p: a.p, t: a.t, seq, at })
        idx[a.id] = { seq, at }
        ctx.storage.set(INDEX_KEY, idx)
        return { ok: true, seq, ph: placeholderHtml() }
      }

      case 'drop': {
        if (!a.id) throw new Error('缺少 id')
        ctx.storage.delete(ITEM_PREFIX + a.id)
        const idx = readIndex(ctx)
        delete idx[a.id]
        ctx.storage.set(INDEX_KEY, idx)
        return { ok: true }
      }

      /* ---------------- 候补清单 ---------------- */
      /**
       * 还能上锁的便签（未删除、还没锁、正文不是占位）。
       * 走 ctx.notes.list 拿全量，不受前端 api.notes.list 的 500 上限影响。
       */
      case 'candidates': {
        const idx = readIndex(ctx)
        const rows = ctx.notes.list({ limit: MAX_CANDIDATES })
        return rows
          .filter((n) => !idx[n.id] && !isPlaceholder(n.content))
          .map((n) => ({
            id: n.id,
            title: n.title || '',
            updated_at: n.updated_at,
            type: n.type || 'note',
            // 摘要：列表里显示前 60 字，正文等上锁时按 id 再取全文
            excerpt: String(n.content_text || '').replace(/\s+/g, ' ').slice(0, 60),
          }))
      }

      /** 取全量正文（上锁要加密它）：按 id 逐个取，避免一次把几百条正文全传上去 */
      case 'bodies': {
        const rows = ctx.notes.list({ limit: MAX_CANDIDATES })
        const want = Array.isArray(a.ids) ? a.ids : []
        const out = {}
        for (const n of rows) {
          if (want.indexOf(n.id) >= 0) out[n.id] = { title: n.title || '', content: n.content || '' }
        }
        return out
      }

      case 'stats': {
        const idx = readIndex(ctx)
        let bytes = 0
        for (const id of Object.keys(idx)) {
          const item = ctx.storage.get(ITEM_PREFIX + id)
          if (item && item.p && item.p.c) bytes += item.p.c.length
        }
        return { count: Object.keys(idx).length, bytes }
      }

      default:
        throw new Error(`未知方法：${method}`)
    }
  },
}
