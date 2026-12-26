/**
 * 文件柜插件（前端）
 * ------------------------------------------------------------------
 * 一个整页 + 一个设置分区：
 *   整页：上传、列表、删除
 *   设置分区：容量统计、一键清空（v0.3 新增的 addSettingsSection 槽位）
 */

/* v1.2.1：不再往 innerHTML 里塞 <style>（那样等于全局样式，深色模式下还是一块白）。
   改用 api.ui.css()，内核自动加作用域前缀，颜色全部走主题变量。 */
const CSS = `
.fb-drop{border:1px dashed var(--line-strong);border-radius:12px;padding:26px;text-align:center;
  color:var(--muted);font-size:13px;background:var(--surface-2)}
.fb-drop.hot{border-color:var(--accent);background:var(--hover)}
.fb-list{list-style:none;padding:0;margin:16px 0 0}
.fb-list li{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line);font-size:13px}
.fb-list b{font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fb-list small{color:var(--muted);white-space:nowrap}
.fb-list a{color:var(--accent);text-decoration:none;font-size:12px}
.fb-btn{height:26px;padding:0 10px;border:1px solid var(--line-strong);background:var(--surface);
  color:var(--text);border-radius:6px;font-size:12px;cursor:pointer}
.fb-input{width:100%;height:34px;padding:0 12px;border:1px solid var(--line-strong);border-radius:8px;
  font-size:13px;background:var(--surface);color:var(--text);box-sizing:border-box;margin-bottom:12px}
.fb-input::placeholder{color:var(--placeholder)}

/* ---- v2.3.1 UI 统一：手机优先控件规格（高 44 / 圆角 12 / 正文 15），只用宿主主题 token ---- */
button, .btn { min-height: 44px; border-radius: 12px; font-size: 15px; }
input:not([type=checkbox]):not([type=radio]), select { height: 44px; border-radius: 12px; font-size: 15px; }
textarea { border-radius: 12px; font-size: 15px; }
.mini, .mini-btn, .tiny, .icon-btn, .seg-btn { min-height: 32px !important; height: auto; font-size: 13px !important; border-radius: 10px !important; }
@media (min-width: 640px) {
  button, .btn { min-height: 38px; font-size: 14px; }
  input:not([type=checkbox]):not([type=radio]), select, textarea { font-size: 14px; }
}
/* 列表行里的「删除」是小按钮，不能跟着吃 44 高（会把每行撑得很高、还挤压文件名） */
.fb-list .fb-btn { height: 32px; min-height: 32px; font-size: 13px; border-radius: 10px; padding: 0 10px; }

`

export function activate(api) {
  api.ui.css(CSS)

  /**
   * 「打开」的真实地址（v1.0.1 真机事故）
   * ------------------------------------------------------------------
   * 服务端 ctx.files.save 返回的 url 是站点根路径 `/files/p/<id>`。
   * 走飞牛统一网关时应用挂在 /app/memopad 下，直接点这个相对根地址会跳出应用，
   * 落到飞牛的站点根 → 用户看到的是飞牛自己的 404 页（"这里暂时没有装入页面"）。
   * 所以必须过一遍宿主给的 site.here() 把前缀补回去；端口直连时 here() 原样返回。
   * 注意：这个函数必须写在 activate 内部 —— api 是这里的参数，放到顶层就是
   * ReferenceError: api is not defined，整个插件当场挂掉。
   */
  const openUrl = (row) => {
    const raw = String((row && row.url) || '')
    if (!raw) return '#'
    const url = /^https?:/i.test(raw) ? raw : (api.site && api.site.here ? api.site.here(raw) : raw)
    // 2.3.9：esc() 只挡引号，不挡协议；这里兜住 javascript: 之类（服务端正常只会给 /files/p/xxx）
    return /^(https?:\/\/|\/)/i.test(url) ? url : '#'
  }

  api.ui.addPage({
    id: 'file-box',
    label: '文件柜',
    icon: '🗂',
    render: (el) => {
      el.innerHTML = `
        <input id="fb-q" class="fb-input" placeholder="搜相关便签（回车）" />
        <div id="fb-hits" style="font-size:13px;color:#666"></div>
        <div class="fb-drop" id="fb-drop">把文件拖到这里，或点击选择（单个 ≤ 8MB）</div>
        <ul class="fb-list" id="fb-list"><li>加载中…</li></ul>`

      const drop = el.querySelector('#fb-drop')
      const list = el.querySelector('#fb-list')

      async function refresh() {
        let rows = []
        try {
          rows = await api.call('list')
        } catch (err) {
          list.innerHTML = `<li style="color:#c0392b">读取失败：${esc(err.message)}</li>`
          return
        }
        if (!rows.length) {
          list.innerHTML = `<li style="color:#aaa">还没有文件</li>`
          return
        }
        list.innerHTML = rows
          .map(
            (r) => `<li>
              <b title="${esc(r.name)}">${esc(r.name)}</b>
              <small>${(r.size / 1024).toFixed(1)} KB · ${esc(r.createdAt.slice(0, 16).replace('T', ' '))}</small>
              <a href="${esc(openUrl(r))}" target="_blank" rel="noopener">打开</a>
              <button class="fb-btn" data-del="${esc(r.id)}">删除</button>
            </li>`,
          )
          .join('')
        list.querySelectorAll('[data-del]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            await api.call('remove', { id: btn.getAttribute('data-del') })
            refresh()
            api.ui.toast('已删除')
          })
        })
      }

      async function upload(file) {
        if (!file) return
        if (file.size > 8 * 1024 * 1024) return api.ui.toast('超过 8MB 上限')
        const base64 = await new Promise((resolve, reject) => {
          const fr = new FileReader()
          fr.onload = () => resolve(String(fr.result).split(',')[1] || '')
          fr.onerror = reject
          fr.readAsDataURL(file)
        })
        try {
          await api.call('save', { name: file.name, mime: file.type || 'application/octet-stream', base64 })
          api.ui.toast('已存入文件柜 ✓')
          refresh()
        } catch (err) {
          api.ui.toast('上传失败：' + err.message)
        }
      }

      // 点击选择
      drop.addEventListener('click', () => {
        const input = document.createElement('input')
        input.type = 'file'
        input.onchange = () => upload(input.files && input.files[0])
        input.click()
      })
      // 拖放上传
      drop.addEventListener('dragover', (e) => {
        e.preventDefault()
        drop.classList.add('hot')
      })
      drop.addEventListener('dragleave', () => drop.classList.remove('hot'))
      drop.addEventListener('drop', (e) => {
        e.preventDefault()
        drop.classList.remove('hot')
        upload(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0])
      })

      // 搜索：验证 ctx.search 通道（内核 FTS5 直接借给插件）
      const q = el.querySelector('#fb-q')
      const hits = el.querySelector('#fb-hits')
      q.addEventListener('keydown', async (e) => {
        if (e.key !== 'Enter') return
        const term = q.value.trim()
        if (!term) return (hits.innerHTML = '')
        const rows = await api.call('find', { q: term }).catch(() => [])
        hits.innerHTML = rows.length
          ? rows.map((r) => `<div style="padding:4px 0">· ${esc(r.title || '无标题')}</div>`).join('')
          : '<div style="color:#aaa">没有匹配的便签</div>'
      })

      refresh()
    },
  })

  // 设置页分区：容量与清空
  api.ui.addSettingsSection({
    id: 'file-box-storage',
    label: '文件柜',
    render: async (el) => {
      el.innerHTML = '<p style="color:#999;font-size:13px">统计中…</p>'
      let s
      try {
        s = await api.call('stats')
      } catch (err) {
        el.innerHTML = `<p style="color:#c0392b;font-size:13px">读取失败：${esc(err.message)}</p>`
        return
      }
      el.innerHTML = `<p style="font-size:13px;color:#666;margin:0 0 8px">
          已存 <b>${s.count}</b> 个文件，共 <b>${(s.bytes / 1024).toFixed(0)} KB</b>
          ${s.last ? `· 最近上传：${esc(s.last.name)}` : ''}
        </p>
        <button class="fb-btn" id="fb-clear">清空文件柜</button>`
      el.querySelector('#fb-clear').addEventListener('click', async () => {
        // v2.3.5：改走内核确认框。原来的原生 confirm 在手机 WebView 里是另一套皮，
        // 个别环境还会被直接拦掉，用户点完以为按钮坏了。
        const sure = await api.ui.confirm({
          title: '清空文件柜',
          message: '所有文件都会被删除，不可恢复。',
          okText: '清空',
          danger: true,
        })
        if (!sure) return
        const res = await api.call('clearAll')
        api.ui.toast(`已清空 ${res.removed} 个文件`)
        el.innerHTML = '<p style="font-size:13px;color:#666">已清空</p>'
      })
    },
  })
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}
