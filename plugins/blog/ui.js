/**
 * 微型博客插件（前端）
 * ------------------------------------------------------------------
 * 前端只干两件事：
 *   1. 编辑器工具栏加一个「发布为文章 / 取消发布」按钮
 *   2. 顶栏加一个「博客」整页，列出文章并给出对外地址
 * 真正的页面渲染在 server.js 里，通过 ctx.routes 暴露出去。
 */

export function activate(api) {
  // —— 工具栏：把当前便签在 note / article 之间切换 ——
  /**
   * v2.3.2：按钮文案随状态变。
   * 原来 label 是死字符串"📄 发布为文章"，点了也不会变 —— 用户点完完全看不出
   * 到底发布成功没有（日志里看得到接口 200，界面纹丝不动）。
   * 现在 label 是函数，内核渲染时把「当前便签」传进来；刚点过的那一条用本地
   * 集合兜住（note 对象要等下一次拉列表才带新 type），再让内核重绘一次。
   */
  const flipped = new Set()
  const isArticle = (note) => !!note && (note.type === 'article' || flipped.has(note.id))
  api.ui.addToolbarButton({
    id: 'toggle-article',
    label: (note) => (isArticle(note) ? '🔄 取消发布' : '📄 发布为文章'),
    onClick: async (ctx) => {
      const id = ctx?.getNoteId?.() || api.editor.getNoteId?.()
      if (!id) return api.ui.toast('请先打开一条便签')
      let cur = null
      try { cur = await api.notes.get(id) } catch { /* 老内核没有 get，退回 list */ }
      if (!cur) {
        const notes = await api.notes.list()
        cur = notes.find((n) => n.id === id)
      }
      const next = isArticle(cur) ? 'note' : 'article'
      await api.notes.update(id, { type: next })
      if (next === 'article') flipped.add(id)
      else flipped.delete(id)
      api.ui.toast(next === 'article' ? '已发布到博客 ✓' : '已从博客下线')
      api.ui.rerender?.()
      // 地址随部署（端口直连 / 飞牛网关）变化，统一由 api.site.here 补前缀
      if (next === 'article') console.log('[blog] 文章地址：', siteUrl(api, `/blog/${id}`))
    },
  })


  /** 拉清单并重绘（v1.0.1：提成函数，下线后原地刷新） */
  async function paint(el) {
    el.innerHTML = '<p style="color:#999">加载中…</p>'
    let rows = []
    try {
      rows = await api.call('articles')
    } catch (err) {
      el.innerHTML = `<p style="color:#c0392b">读取失败：${escapeHtml(err.message)}</p>`
      return
    }
    // 已加密的便签（hidden 或标题带 🔒）不对外发文
    rows = rows.filter((n) => !isSealed(n))
    if (!rows.length) {
      el.innerHTML = `<p style="color:#aaa;padding:40px 0;text-align:center">
        还没有文章。<br>打开任意便签，点工具栏「📄 发布为文章」。</p>`
      return
    }
    const tip = `<p style="font-size:13px;color:#888;margin:0 0 16px">
      博客地址：<code>${escapeHtml(siteUrl(api, '/blog'))}</code>
     　订阅：<code>${escapeHtml(siteUrl(api, '/rss.xml'))}</code></p>`
    const list = rows.map((n) => `
      <li class="bl-item" data-id="${escapeHtml(n.id)}" style="padding:14px 0;border-bottom:1px solid #eee;display:flex;align-items:center;gap:8px">
        <div style="flex:1;min-width:0">
          <a href="${escapeHtml(siteUrl(api, `/blog/${n.id}`))}" target="_blank"
             style="color:#1a1a1a;font-weight:600;text-decoration:none">${escapeHtml(n.title || '无标题')}</a>
          <div style="color:#999;font-size:12px;margin-top:4px">${escapeHtml((n.content_text || '').slice(0, 60))}</div>
        </div>
        <button class="bl-open" data-id="${escapeHtml(n.id)}" style="flex:none;height:32px;padding:0 10px;font-size:13px;border-radius:9px;border:1px solid #e3e3e6;background:#fff">打开</button>
        <button class="bl-off" data-id="${escapeHtml(n.id)}" style="flex:none;height:32px;padding:0 10px;font-size:13px;border-radius:9px;border:1px solid #f3c9c9;background:#fff;color:#c0392b">下线</button>
      </li>`).join('')
    el.innerHTML = `${tip}<ul style="list-style:none;padding:0;margin:0">${list}</ul>`
  }

  function isSealed(n) {
    if (n && (n.hidden === true || n.hidden === 1)) return true
    return /^\s*🔒/.test(String((n && n.title) || ''))
  }

  // —— 整页：文章清单 + 对外地址 ——
  api.ui.addPage({
    id: 'blog',
    label: '博客',
    icon: '📰',
    render: async (el) => {
      // 事件只绑一次：整页每次重绘复用同一个 el，重复绑会叠加监听
      if (!el.dataset.blBound) {
        el.dataset.blBound = '1'
        el.addEventListener('click', async (e) => {
          const openBtn = e.target.closest('.bl-open')
          const offBtn = e.target.closest('.bl-off')
          if (openBtn) {
            const u = siteUrl(api, `/blog/${openBtn.dataset.id}`)
            if (api.ui.openExternal) api.ui.openExternal(u)
            else window.open(u, '_blank')
            return
          }
          if (!offBtn) return
          const id = offBtn.dataset.id
          offBtn.disabled = true
          try {
            await api.notes.update(id, { type: 'note' })
            api.ui.toast('已下线，不再是文章')
            await paint(el)
          } catch (err) {
            offBtn.disabled = false
            api.ui.toast('下线失败：' + (err && err.message ? err.message : '未知错误'))
          }
        })
      }
      await paint(el)
    },
  })
}

/**
 * 拼出可以复制到浏览器的完整地址（v1.1.0 修）
 * ------------------------------------------------------------------
 * 以前写的是 `location.origin + '/x/blog/blog'`：端口直连没问题，
 * 走飞牛统一网关时真实地址是 `/app/memopad/x/blog/blog`，少了前缀 → 打开 404。
 * 前缀由宿主通过 api.site.here() 给出；老宿主没这个能力时退回原写法。
 */
function siteUrl(api, sub) {
  const path = `/x/blog${sub}`
  const full = api.site && api.site.here ? api.site.here(path) : path
  const origin = typeof location !== 'undefined' ? location.origin : ''
  // here() 已经带前缀，直接拼 origin 就是完整可复制地址
  return origin + full
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}
