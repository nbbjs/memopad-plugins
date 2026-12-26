/**
 * 网页导航插件（前端）v2.0.0
 * ------------------------------------------------------------------
 * 还是"便签即书签"：type=bookmark，meta.url 存地址、meta.group 存分组。
 * 数据层一个字没改，老书签全部直接可用；这一版只换交互与外观：
 *   · 顶部搜索（本地过滤，不发请求）+ 添加按钮
 *   · 分组 chip，点一下滚到对应分组
 *   · 卡片网格：首字母图标块 + 名称 + 域名，右上角「⋯」出编辑/复制/删除
 *   · 空状态给 4 个常用站，点一下即建书签
 *   · 编辑器工具栏「存为书签」原样保留
 *
 * 安全：所有用户数据走 escapeHtml；href 只放行 http(s)（v1.0.1 起的规则）。
 * 样式：只用主题 token；手机 390 宽 2 列，≥640 自适应。
 */

const STYLE = `
.nav-bar{position:sticky;top:0;z-index:3;background:var(--bg);padding:2px 0 10px;
  display:flex;gap:8px;align-items:center}
.nav-search{flex:1;min-width:0;height:44px;padding:0 12px;font-size:15px;
  border:1px solid var(--line);border-radius:12px;background:var(--surface);color:var(--text)}
.nav-search:focus{outline:none;border-color:var(--accent);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 16%,transparent)}
.nav-addbtn{height:44px;padding:0 16px;border:0;border-radius:12px;background:var(--accent);
  color:var(--accent-fg);font-size:15px;font-weight:600;cursor:pointer;white-space:nowrap}
.nav-addbtn:active{opacity:.85}

.nav-chips{display:flex;gap:8px;overflow-x:auto;padding:0 0 10px;scrollbar-width:none}
.nav-chips::-webkit-scrollbar{display:none}
.nav-chip{height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--line);
  background:var(--surface);color:var(--muted);font-size:13px;white-space:nowrap;cursor:pointer}
.nav-chip.on{border-color:var(--accent);color:var(--accent);
  background:color-mix(in srgb,var(--accent) 10%,var(--surface))}

.nav-sec{margin-top:14px;scroll-margin-top:112px}
.nav-sec h3{font-size:13px;color:var(--muted);margin:0 0 8px;font-weight:500;letter-spacing:.02em}

.nav-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
.nav-cell{position:relative}
.nav-tile{display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-height:96px;
  padding:12px;border:1px solid var(--line);border-radius:14px;background:var(--surface);
  text-decoration:none;color:var(--text);transition:border-color .15s}
.nav-tile:hover{border-color:var(--line-strong)}
.nav-ico{width:32px;height:32px;border-radius:10px;display:grid;place-items:center;
  background:color-mix(in srgb,var(--accent) 12%,var(--surface));color:var(--accent);
  font-size:15px;font-weight:700;text-transform:uppercase}
.nav-tile b{font-size:14px;font-weight:600;line-height:1.3;word-break:break-word;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;padding-right:20px}
.nav-host{font-size:12px;color:var(--muted);word-break:break-all;
  display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}
.nav-more{position:absolute;top:4px;right:4px;width:32px;height:32px;border:0;
  background:transparent;color:var(--muted);font-size:18px;line-height:1;border-radius:10px;cursor:pointer}
.nav-more:active{background:var(--hover)}

.nav-empty{color:var(--muted);text-align:center;padding:36px 0 12px;font-size:13.5px;line-height:1.8}
.nav-quick{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:14px}
.nav-quick button{height:36px;padding:0 14px;border-radius:999px;border:1px solid var(--line);
  background:var(--surface);color:var(--text);font-size:13.5px;cursor:pointer}

/* 表单（弹窗里）*/
.nav-form{display:grid;gap:12px}
.nav-field{display:grid;gap:6px;font-size:13px;color:var(--muted)}
.nav-field input{height:44px;min-width:0;padding:0 12px;font-size:15px;color:var(--text);
  border:1px solid var(--line);border-radius:12px;background:var(--surface)}
.nav-field input:focus{outline:none;border-color:var(--accent);
  box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 16%,transparent)}
.nav-ok{height:44px;border:0;border-radius:12px;background:var(--accent);color:var(--accent-fg);
  font-size:15px;font-weight:600;cursor:pointer;margin-top:2px}
.nav-ok:active{opacity:.85}
.nav-menu{display:grid;gap:8px}
.nav-menu button{height:44px;border-radius:12px;border:1px solid var(--line);background:var(--surface);
  color:var(--text);font-size:15px;cursor:pointer;text-align:left;padding:0 14px}
.nav-menu button.danger{color:var(--danger,var(--accent));border-color:var(--line)}
.nav-menu .nav-link{font-size:12.5px;color:var(--muted);word-break:break-all;padding:0 2px 4px}

@media (min-width:640px){
  .nav-grid{grid-template-columns:repeat(auto-fill,minmax(180px,1fr))}
}
`

/** 空状态推荐站，点一下直接建书签 */
const QUICK = [
  { t: '飞牛论坛', u: 'https://club.fnnas.com' },
  { t: 'GitHub', u: 'https://github.com' },
  { t: '哔哩哔哩', u: 'https://www.bilibili.com' },
  { t: '百度', u: 'https://www.baidu.com' },
]

export function activate(api) {
  api.ui.css(STYLE)

  api.ui.addPage({
    id: 'nav',
    label: '导航',
    icon: '🧭',
    render: async (el) => {
      el.innerHTML = `
        <div class="nav-bar">
          <input class="nav-search" type="search" placeholder="搜索名称 / 网址 / 分组" />
          <button class="nav-addbtn">＋ 添加</button>
        </div>
        <div class="nav-chips" hidden></div>
        <div class="nav-body"><p class="nav-empty">加载中…</p></div>`

      const bar = el.querySelector('.nav-bar')
      const search = el.querySelector('.nav-search')
      const chips = el.querySelector('.nav-chips')
      const body = el.querySelector('.nav-body')

      let all = []        // [{id,title,url,group}]
      let q = ''
      let group = ''      // '' = 全部

      async function refresh() {
        const rows = await api.call('list').catch(() => [])
        all = (rows || []).map((n) => {
          const meta = n.meta || {}
          return {
            id: n.id,
            title: n.title || meta.url || '未命名',
            url: String(meta.url || ''),
            group: String(meta.group || ''),
          }
        })
        paint()
      }

      function visible() {
        const kw = q.trim().toLowerCase()
        return all.filter((it) => {
          if (group && (it.group || '未分组') !== group) return false
          if (!kw) return true
          return it.title.toLowerCase().includes(kw)
            || it.url.toLowerCase().includes(kw)
            || it.group.toLowerCase().includes(kw)
        })
      }

      function paint() {
        // 分组条
        const groups = [...new Set(all.map((it) => it.group || '未分组'))]
        const chipList = ['全部', ...groups]
        if (group && !chipList.includes(group)) group = ''
        chips.hidden = all.length === 0
        chips.innerHTML = chipList.map((g) =>
          `<button class="nav-chip${((g === '全部' && !group) || g === group) ? ' on' : ''}" data-g="${escapeHtml(g)}">${escapeHtml(g)}</button>`,
        ).join('')

        const items = visible()
        if (!items.length) {
          body.innerHTML = all.length
            ? `<p class="nav-empty">没有匹配「${escapeHtml(q || group)}」的书签。</p>`
            : `<p class="nav-empty">还没有书签。<br>点右上「＋ 添加」，或在便签工具栏点「🔖 存为书签」。</p>
               <div class="nav-quick">${QUICK.map((s) =>
                 `<button data-quick="${escapeHtml(s.u)}" data-name="${escapeHtml(s.t)}">${escapeHtml(s.t)}</button>`).join('')}</div>`
          return
        }

        // 按分组输出，保持首次出现的顺序
        const map = new Map()
        for (const it of items) {
          const g = it.group || '未分组'
          if (!map.has(g)) map.set(g, [])
          map.get(g).push(it)
        }
        body.innerHTML = [...map.entries()].map(([g, list]) => `
          <section class="nav-sec" data-g="${escapeHtml(g)}">
            <h3>${escapeHtml(g)} · ${list.length}</h3>
            <div class="nav-grid">
              ${list.map((it) => `
                <div class="nav-cell">
                  <a class="nav-tile" href="${escapeHtml(safeUrl(it.url) || '#')}" target="_blank" rel="noopener noreferrer">
                    <span class="nav-ico">${escapeHtml(logoOf(it.url, it.title))}</span>
                    <b>${escapeHtml(it.title)}</b>
                    <span class="nav-host">${escapeHtml(hostOf(it.url))}</span>
                  </a>
                  <button class="nav-more" data-id="${escapeHtml(it.id)}" aria-label="更多">⋯</button>
                </div>`).join('')}
            </div>
          </section>`).join('')
      }

      // ── 添加 / 编辑表单 ─────────────────────────────
      function openForm(item) {
        const m = api.ui.modal({
          title: item ? '编辑书签' : '添加书签',
          width: 420,
          render(m) {
            const wrap = document.createElement('div')
            wrap.className = 'nav-form'
            const mk = (label, ph, val, type) => {
              const f = document.createElement('label')
              f.className = 'nav-field'
              f.appendChild(document.createTextNode(label))
              const i = document.createElement('input')
              i.type = type || 'text'
              i.placeholder = ph
              i.value = val || ''
              f.appendChild(i)
              wrap.appendChild(f)
              return i
            }
            const iUrl = mk('网址', 'https://example.com', item ? item.url : '', 'url')
            const iTitle = mk('名称（可留空）', '', item ? item.title : '')
            const iGroup = mk('分组（可留空）', '', item ? item.group : '')
            // 已有分组给个候选，手输也行
            const groups = [...new Set(all.map((x) => x.group).filter(Boolean))]
            if (groups.length) {
              const dl = document.createElement('datalist')
              dl.id = 'nav-groups'
              dl.innerHTML = groups.map((g) => `<option value="${escapeHtml(g)}"></option>`).join('')
              iGroup.setAttribute('list', 'nav-groups')
              wrap.appendChild(dl)
            }
            const ok = document.createElement('button')
            ok.className = 'nav-ok'
            ok.textContent = item ? '保存' : '添加'
            wrap.appendChild(ok)
            m.body.appendChild(wrap)

            const submit = async () => {
              let url = iUrl.value.trim()
              if (!url) return api.ui.toast('先填网址')
              if (!/^https?:\/\//i.test(url)) url = 'https://' + url
              if (!/^https?:\/\/[^\s]+$/i.test(url)) return api.ui.toast('网址格式不对')
              const title = iTitle.value.trim() || hostOf(url)
              const meta = { url }
              const g = iGroup.value.trim()
              if (g) meta.group = g
              ok.disabled = true
              try {
                if (item) await api.notes.update(item.id, { title, type: 'bookmark', meta })
                else await api.notes.create({
                  title,
                  content: `<p><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a></p>`,
                  type: 'bookmark',
                  meta,
                })
                m.close()
                api.ui.toast(item ? '已保存 ✓' : '已添加 ✓')
                refresh()
              } catch (e) {
                ok.disabled = false
                api.ui.toast('保存失败：' + (e && e.message ? e.message : e))
              }
            }
            ok.addEventListener('click', submit)
            iUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit() })
          },
        })
        return m
      }

      // ── 卡片菜单 ──────────────────────────────────
      function openMenu(item) {
        api.ui.modal({
          title: item.title,
          width: 360,
          render(m) {
            const box = document.createElement('div')
            box.className = 'nav-menu'
            const link = document.createElement('div')
            link.className = 'nav-link'
            link.textContent = item.url
            box.appendChild(link)

            const btn = (text, cls, fn) => {
              const b = document.createElement('button')
              b.textContent = text
              if (cls) b.className = cls
              b.addEventListener('click', fn)
              box.appendChild(b)
            }
            btn('编辑信息', '', () => { m.close(); openForm(item) })
            btn('复制链接', '', async () => {
              try {
                await navigator.clipboard.writeText(item.url)
                api.ui.toast('链接已复制 ✓')
                m.close()
              } catch {
                api.ui.toast('复制失败，长按上方链接手动复制')
              }
            })
            btn('删除', 'danger', async () => {
              m.close()
              const yes = await api.ui.confirm({
                title: '删除书签',
                message: `「${item.title}」会移进回收站，需要时还能恢复。`,
                okText: '删除',
                danger: true,
              })
              if (!yes) return
              try {
                // 走回收站（不加 hard=1），误删能从「回收站」还原
                const res = await api.http.fetch(`/api/notes/${encodeURIComponent(item.id)}`, {
                  method: 'DELETE',
                  credentials: 'same-origin',
                })
                if (!res.ok) throw new Error('HTTP ' + res.status)
                api.ui.toast('已删除')
                refresh()
              } catch (e) {
                api.ui.toast('删除失败：' + (e && e.message ? e.message : e))
              }
            })
            m.body.appendChild(box)
          },
        })
      }

      // ── 事件（委托，重绘不用重绑）──────────────────
      bar.querySelector('.nav-addbtn').addEventListener('click', () => openForm(null))

      let timer = 0
      search.addEventListener('input', () => {
        clearTimeout(timer)
        timer = setTimeout(() => { q = search.value; paint() }, 120)
      })

      chips.addEventListener('click', (e) => {
        const b = e.target.closest('.nav-chip')
        if (!b) return
        const g = b.dataset.g
        group = g === '全部' ? '' : g
        q = ''
        search.value = ''
        paint()
        if (group) {
          const sec = body.querySelector(`.nav-sec[data-g="${cssEsc(group)}"]`)
          if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      })

      body.addEventListener('click', async (e) => {
        const more = e.target.closest('.nav-more')
        if (more) {
          const it = all.find((x) => x.id === more.dataset.id)
          if (it) openMenu(it)
          return
        }
        const quick = e.target.closest('[data-quick]')
        if (quick) {
          const url = quick.dataset.quick
          const name = quick.dataset.name || hostOf(url)
          try {
            await api.notes.create({
              title: name,
              content: `<p><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a></p>`,
              type: 'bookmark',
              meta: { url, group: '常用' },
            })
            api.ui.toast('已添加 ✓')
            refresh()
          } catch (err) {
            api.ui.toast('添加失败：' + (err && err.message ? err.message : err))
          }
        }
      })

      refresh()
    },
  })

  // 编辑器里把当前便签一键变成书签：取正文里的第一个链接（保持 1.0.x 行为）
  api.ui.addToolbarButton({
    id: 'save-bookmark',
    label: '🔖 存为书签',
    onClick: async () => {
      const id = api.editor.getNoteId?.()
      if (!id) return api.ui.toast('请先打开一条便签')
      const html = api.editor.getHTML()
      const m = html.match(/href="([^"]+)"/i) || html.match(/https?:\/\/[^\s"'<]+/i)
      const url = m ? (m[1] || m[0]) : ''
      if (!url) return api.ui.toast('正文里没找到链接')
      // 2.3.9：正文里的 <a href> 可能是 javascript:，escapeHtml 不拦协议
      if (!/^https?:\/\//i.test(url)) return api.ui.toast('只支持 http / https 链接')
      await api.notes.update(id, { type: 'bookmark', meta: { url } })
      api.ui.toast('已存成书签 ✓')
    },
  })
}

/**
 * 只放行 http(s)（2.3.9）
 * 书签的 url 来自便签正文（编辑器里粘进来的 HTML 也算），以前只过 escapeHtml 就进 href，
 * 于是正文里一个 javascript: 链接可以被做成"点一下就执行"的书签卡片。
 * 不合法的一律渲染成 #，不至于让整张卡片消失。
 */
function safeUrl(url) {
  const u = String(url == null ? '' : url).trim()
  return /^https?:\/\//i.test(u) ? u : ''
}

function hostOf(url) {
  try { return new URL(url).host } catch { return String(url || '') }
}

/** 图标字：域名首字母（取不出就用标题首字） */
function logoOf(url, title) {
  const h = hostOf(url).replace(/^www\./i, '')
  const c = (h.match(/[a-z0-9\u4e00-\u9fa5]/i) || [title ? String(title)[0] : '?'])[0]
  return c || '?'
}

/** 用于选择器里拼 data-g 的分组名（CSS.escape 不在老 WebView 里） */
function cssEsc(s) {
  return String(s).replace(/["\\]/g, '\\$&')
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}
