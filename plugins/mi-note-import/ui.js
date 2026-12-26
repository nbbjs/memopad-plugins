/**
 * 小米笔记导入 · 前端
 * ------------------------------------------------------------------
 * 说明：v1.2.0 起走内核的 UI 承载（api.ui.button / api.ui.modal / api.ui.css），
 * 不再自己往 body 上钉悬浮按钮 —— 那样会和 OPPO 导入插件的按钮完全重叠，
 * 而且 .mp-* 类名两边同名会互相覆盖。现在入口收在顶栏「扩展」里，样式由内核加作用域前缀。
 *
 * 分工：
 *   服务端 server.js  → 出网抓取 + 小米标签转 HTML（受白名单保护）
 *   前端 ui.js        → 展示、勾选、逐条调用 /api/notes 落库（标题与检索由核心生成）
 */

const CSS = `
/* 只有内容样式；外壳（遮罩/卡片/标题/关闭）由内核 modal 提供，颜色走主题变量 */
.mp-tip{color:var(--muted);line-height:1.7;margin:0 0 12px;font-size:13px}
.mp-tip b{color:var(--accent)}
.mp-tip code{background:var(--surface-2);border-radius:4px;padding:1px 5px;font-size:12px}
.mp-input{width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:10px;
  padding:10px 12px;font-family:ui-monospace,monospace;font-size:12px;min-height:76px;resize:vertical;
  background:var(--surface);color:var(--text)}
.mp-input:focus{outline:2px solid var(--focus-ring);outline-offset:1px;border-color:var(--accent)}
.mp-row{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.mp-btn{min-height:36px;padding:0 16px;border-radius:10px;border:1px solid var(--line);
  background:var(--surface-2);color:var(--text);cursor:pointer;font-size:13px}
.mp-btn:hover{background:var(--hover)}
.mp-btn.primary{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
.mp-btn:disabled{opacity:.5;cursor:not-allowed}
.mp-list{margin-top:12px;border:1px solid var(--line);border-radius:10px;max-height:260px;overflow:auto}
.mp-item{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-bottom:1px solid var(--line);font-size:13px}
.mp-item:last-child{border-bottom:0}
.mp-item:hover{background:var(--hover)}
.mp-item-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mp-status{margin-top:12px;font-size:13px;color:var(--muted);min-height:18px}
.mp-status.err{color:var(--danger)}
.mp-status.ok{color:var(--success)}

/* ---- v2.3.1 UI 统一：手机优先控件规格（高 44 / 圆角 12 / 正文 15），只用宿主主题 token ---- */
button, .btn { min-height: 44px; border-radius: 12px; font-size: 15px; }
input:not([type=checkbox]):not([type=radio]), select { height: 44px; border-radius: 12px; font-size: 15px; }
textarea { border-radius: 12px; font-size: 15px; }
.mini, .mini-btn, .tiny, .icon-btn, .seg-btn { min-height: 32px !important; height: auto; font-size: 13px !important; border-radius: 10px !important; }
@media (min-width: 640px) {
  button, .btn { min-height: 38px; font-size: 14px; }
  input:not([type=checkbox]):not([type=radio]), select, textarea { font-size: 14px; }
}

`

function el(tag, cls, text) {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

export function activate(api) {
  api.ui.css(CSS)

  // v1.2：入口进「扩展」面板，不再抢 body
  api.ui.button({
    id: 'import',
    label: '导入小米云笔记',
    icon: '⬇',
    hint: '需要粘贴浏览器 Cookie',
    onClick: () => openDialog(api),
  })
}

function openDialog(api) {
  const m = api.ui.modal({ title: '导入小米云笔记', width: 560 })
  const body = m.el
  const tip = el('p', 'mp-tip')
  tip.innerHTML = `
    在浏览器登录 <b>i.mi.com</b>，按 F12 打开控制台，切到 <b>Application → Cookies → https://i.mi.com</b>，
    把整段 Cookie（形如 <code>serviceToken=...; userId=...</code>）粘贴到下面。
    <br>Cookie 只提交给你自己的 NAS，不会外传；关掉窗口即从内存清除。`
  body.appendChild(tip)

  const cookie = el('textarea', 'mp-input')
  cookie.placeholder = 'serviceToken=xxxxx; userId=xxxxx; ...'
  cookie.value = api.storage.get('cookie') || ''
  body.appendChild(cookie)

  const row = el('div', 'mp-row')
  const btnVerify = el('button', 'mp-btn', '① 验证 Cookie')
  const btnList = el('button', 'mp-btn', '② 拉取列表')
  const btnImport = el('button', 'mp-btn primary', '③ 导入选中')
  btnImport.disabled = true
  row.append(btnVerify, btnList, btnImport)
  body.appendChild(row)

  const status = el('div', 'mp-status')
  body.appendChild(status)

  const listWrap = el('div', 'mp-list')
  listWrap.style.display = 'none'
  body.appendChild(listWrap)

  const remember = el('label')
  remember.style.cssText = 'display:flex;gap:6px;align-items:center;margin-top:10px;font-size:12px;color:#888'
  const cbRemember = document.createElement('input')
  cbRemember.type = 'checkbox'
  remember.append(cbRemember, document.createTextNode('记住 Cookie（存在本机浏览器，方便下次导入）'))
  body.appendChild(remember)


  let notes = []
  const selected = new Set()
  const setStatus = (msg, kind) => {
    status.textContent = msg
    status.className = 'mp-status' + (kind ? ' ' + kind : '')
  }
  const readCookie = () => {
    const v = cookie.value.trim()
    if (cbRemember.checked) api.storage.set('cookie', v)
    else api.storage.remove('cookie')
    return v
  }

  btnVerify.onclick = async () => {
    const ck = readCookie()
    if (!ck) return setStatus('先粘贴 Cookie', 'err')
    btnVerify.disabled = true
    setStatus('正在验证…')
    try {
      const r = await api.call('verify', { cookie: ck })
      setStatus(`Cookie 有效，随手取到 ${r.sample} 条记录`, 'ok')
      btnList.disabled = false
    } catch (err) {
      setStatus('验证失败：' + err.message, 'err')
    } finally {
      btnVerify.disabled = false
    }
  }

  btnList.onclick = async () => {
    const ck = readCookie()
    if (!ck) return setStatus('先粘贴 Cookie', 'err')
    btnList.disabled = true
    setStatus('正在拉取列表（分页中）…')
    try {
      const r = await api.call('list', { cookie: ck, maxPages: 10 })
      notes = r.notes || []
      selected.clear()
      notes.forEach((n) => selected.add(n.id))
      renderList()
      setStatus(`共 ${notes.length} 条${r.total === 0 ? '（云端是空的？）' : ''}`, 'ok')
      btnImport.disabled = notes.length === 0
    } catch (err) {
      setStatus('拉取失败：' + err.message, 'err')
    } finally {
      btnList.disabled = false
    }
  }

  function renderList() {
    listWrap.innerHTML = ''
    listWrap.style.display = 'block'
    for (const n of notes) {
      const item = el('div', 'mp-item')
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = true
      cb.onchange = () => {
        if (cb.checked) selected.add(n.id)
        else selected.delete(n.id)
        btnImport.textContent = `③ 导入选中（${selected.size}）`
      }
      const info = el('div')
      info.style.cssText = 'min-width:0;flex:1'
      info.appendChild(el('div', 't', n.title || '未命名'))
      const meta = [n.folder, n.modified ? n.modified.slice(0, 10) : ''].filter(Boolean).join(' · ')
      info.appendChild(el('div', 's', meta || n.snippet || ''))
      item.append(cb, info)
      listWrap.appendChild(item)
    }
    btnImport.textContent = `③ 导入选中（${selected.size}）`
  }

  btnImport.onclick = async () => {
    const ck = readCookie()
    const ids = [...selected]
    if (!ids.length) return setStatus('没有选中的笔记', 'err')
    btnImport.disabled = true
    btnList.disabled = true

    let done = 0
    let failed = 0
    let imgOk = 0
    let imgFailed = 0
    // 每条要逐张下图（单张最多 20 秒），所以一批放小一点，别让用户等太久没反馈
    const CHUNK = 2
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK)
      setStatus(`正在导入 ${i + 1} - ${Math.min(i + CHUNK, ids.length)} / ${ids.length}…（含图片下载）`)
      try {
        const r = await api.call('import', { cookie: ck, ids: chunk })
        for (const n of r.notes) {
          if (!n.ok) { failed++; continue }
          done++
          imgOk += n.images ? n.images.ok : 0
          imgFailed += n.images ? n.images.failed : 0
        }
      } catch (err) {
        failed += chunk.length
      }
    }

    const imgPart = imgOk + imgFailed
      ? `，图片 ${imgOk} 张成功${imgFailed ? ` / ${imgFailed} 张失败` : ''}`
      : ''
    setStatus(
      `导入完成：成功 ${done} 条${failed ? `，失败 ${failed} 条` : ''}${imgPart}。刷新页面即可看到。`,
      failed || imgFailed ? 'err' : 'ok',
    )
    api.ui.toast(`小米笔记导入完成 ${done} 条${imgOk ? `，带图 ${imgOk} 张` : ''}`)
    btnImport.disabled = false
    btnList.disabled = false
  }
}
