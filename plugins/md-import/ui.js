/**
 * Markdown 导入 · 前端（v0.17）
 * ------------------------------------------------------------------
 * 定位：这是**示范插件**，也是真实可用的工具。
 *
 * 三条设计原则（写给后面看代码的人）：
 *   1) **纯前端、零网络**。文件用 FileReader 在浏览器里读，解析也在浏览器里做，
 *      一个字节都不上传。导入别人导出的笔记时，这点比什么功能都重要。
 *   2) **只调公开接口**。落库走 POST /api/notes（和手动新建完全同一条路），
 *      不碰插件私有存储，也不假设内核里有任何"导入专用"的接口。
 *   3) **失败不吞**。每条失败都显示原因，用户能自己判断是哪一条的格式问题。
 *
 * 为什么不做 .zip（Obsidian 整个库）：解压要在浏览器里做（需要 JSZip 一类的库），
 * 会把这个"零依赖"的示范插件变成"带打包体积"的插件。真需要整库导入，
 * 用 Obsidian 自己的"导出为 Markdown 文件夹"，然后一次多选文件即可。
 */

const CSS = `
/* 只有内容样式；外壳由内核 modal 提供，颜色走主题变量，深色模式免适配 */
.mdi-tip{color:var(--muted);line-height:1.7;margin:0 0 12px;font-size:13px}
.mdi-tip b{color:var(--accent)}
.mdi-drop{border:2px dashed var(--line-strong);border-radius:12px;padding:22px 12px;text-align:center;
  color:var(--muted);font-size:13px;cursor:pointer;transition:border-color .15s,background .15s}
.mdi-drop.over{border-color:var(--accent);background:var(--accent-soft)}
.mdi-row{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.mdi-btn{min-height:36px;padding:0 16px;border-radius:10px;border:1px solid var(--line);
  background:var(--surface-2);color:var(--text);cursor:pointer;font-size:13px}
.mdi-btn:hover{background:var(--hover)}
.mdi-btn.primary{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
.mdi-btn:disabled{opacity:.5;cursor:not-allowed}
.mdi-list{margin-top:12px;border:1px solid var(--line);border-radius:10px;max-height:240px;overflow:auto}
.mdi-item{display:flex;gap:10px;padding:8px 12px;border-bottom:1px solid var(--line);align-items:center}
.mdi-item:last-child{border-bottom:none}
.mdi-item .t{flex:1;font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mdi-item .s{color:var(--muted);font-size:12px;white-space:nowrap}
.mdi-item .ok{color:var(--success);font-size:12px}
.mdi-item .err{color:var(--danger);font-size:12px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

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

/* ---------------- Markdown → HTML ---------------- */

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 行内：先转义，再替换。反引号里的内容不参与其它替换，所以单独处理 */
function inline(text) {
  const codes = []
  let s = text.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c)
    return `\u0000${codes.length - 1}\u0000`
  })
  s = esc(s)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1">')
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
  s = s.replace(/~~([^~]+)~~/g, '<s>$1</s>')
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`)
  return s
}

/**
 * 块级解析：够用就好，不追求 100% CommonMark。
 * 支持：# 标题、``` 代码、> 引用、- / 1. 列表（含任务清单）、--- 分隔线、空行分段。
 */
function mdToHtml(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let i = 0
  // 列表项先攒成 { text, kids }，渲染时再拼：这样"缩进的子项"能落到上一项的 li 里
  let list = null // { tag, items: [{ text, kids: string[] }] }

  const renderList = () => {
    if (!list) return ''
    const items = list.items
      .map((it) => `<li>${it.text}${it.kids.length ? `<ul>${it.kids.join('')}</ul>` : ''}</li>`)
      .join('')
    return `<${list.tag}>${items}</${list.tag}>`
  }

  const flushList = () => {
    if (!list) return
    out.push(renderList())
    list = null
  }

  /** 缩进的子项挂到上一项下面；没有上一项就当普通项 */
  const pushItem = (tag, text, nested) => {
    if (!list || list.tag !== tag) {
      flushList()
      list = { tag, items: [] }
    }
    if (nested && list.items.length) {
      list.items[list.items.length - 1].kids.push(`<li>${text}</li>`)
    } else {
      list.items.push({ text, kids: [] })
    }
  }

  while (i < lines.length) {
    const raw = lines[i]
    const line = raw.trimEnd()

    // 代码块
    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
      flushList()
      const lang = fence[1] || ''
      const buf = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i])
        i += 1
      }
      i += 1 // 吃掉结束围栏
      out.push(`<pre><code${lang ? ` class="language-${esc(lang)}"` : ''}>${esc(buf.join('\n'))}</code></pre>`)
      continue
    }

    // 空行：断段落、断列表
    if (!line.trim()) {
      flushList()
      i += 1
      continue
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushList()
      out.push('<hr>')
      i += 1
      continue
    }

    // 标题（# 到 ####）
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      flushList()
      const level = Math.min(3, Math.max(2, h[1].length === 1 ? 2 : h[1].length))
      // H1 退成 H2：便签正文里 H1 没意义（标题已经单独存了），H4 也压到 H3
      out.push(`<h${level}>${inline(h[2])}</h${level}>`)
      i += 1
      continue
    }

    // 引用（连续多行合并）
    if (/^>\s?/.test(line)) {
      flushList()
      const buf = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(inline(lines[i].replace(/^>\s?/, '')))
        i += 1
      }
      out.push(`<blockquote><p>${buf.join('<br>')}</p></blockquote>`)
      continue
    }

    // 任务清单：- [ ] / - [x]（先当普通列表项 + 勾选标记，导进来就能读）
    const task = line.match(/^(\s*)[-*+]\s+\[( |x|X)\]\s+(.*)$/)
    if (task) {
      const checked = task[2].toLowerCase() === 'x'
      pushItem('ul', `${checked ? '☑' : '☐'} ${inline(task[3])}`, task[1].length >= 2)
      i += 1
      continue
    }

    // 无序列表（两个空格以上的缩进视为子项）
    const ul = line.match(/^(\s*)[-*+]\s+(.*)$/)
    if (ul) {
      pushItem('ul', inline(ul[2]), ul[1].length >= 2)
      i += 1
      continue
    }

    // 有序列表
    const ol = line.match(/^(\s*)\d+[.)]\s+(.*)$/)
    if (ol) {
      pushItem('ol', inline(ol[2]), ol[1].length >= 2)
      i += 1
      continue
    }

    // 普通段落
    flushList()
    out.push(`<p>${inline(line)}</p>`)
    i += 1
  }
  flushList()

  // 任务清单刻意不做成 TipTap 的 taskList 结构（那需要 label/input/div 三层嵌套，
  // 老版本编辑器一升级就可能散架）。这里用 ☑/☐ 字符，任何编辑器都能正确显示。
  return out.join('\n')
}

/** 简单 frontmatter 解析：只认 key: value 与 key: [a, b] / - a 这两种写法 */
function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/)
  if (!m) return { meta: {}, body: text }
  const meta = {}
  let lastKey = null
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (kv) {
      const [, k, v] = kv
      lastKey = k.toLowerCase()
      const arr = v.match(/^\[(.*)\]$/)
      if (arr) meta[lastKey] = arr[1].split(',').map((s) => s.trim()).filter(Boolean)
      else meta[lastKey] = v.trim()
      continue
    }
    const item = line.match(/^\s*-\s+(.+)$/)
    if (item && lastKey) {
      if (!Array.isArray(meta[lastKey])) meta[lastKey] = meta[lastKey] ? [meta[lastKey]] : []
      meta[lastKey].push(item[1].trim())
    }
  }
  return { meta, body: text.slice(m[0].length) }
}

/** 从一段 markdown 里抽出"便签标题"与标签 */
function extract(text, fallbackTitle) {
  const { meta, body } = parseFrontmatter(text)
  let title = typeof meta.title === 'string' ? meta.title.trim() : ''
  let content = body

  // 正文第一个 H1 当标题，并从正文里摘掉（便签标题和正文不该重复）
  const h1 = body.match(/^\s*#\s+(.+?)\s*$/m)
  if (!title && h1) {
    title = h1[1].trim()
    content = body.replace(h1[0], '')
  } else if (h1 && h1[1].trim() === title) {
    // frontmatter 的 title 和正文 H1 一样时，H1 是重复的，摘掉
    content = body.replace(h1[0], '')
  }
  if (!title) title = fallbackTitle || '未命名笔记'

  const tags = []
  const rawTags = meta.tags || meta.tag || []
  if (Array.isArray(rawTags)) tags.push(...rawTags)
  else if (typeof rawTags === 'string' && rawTags.trim()) tags.push(...rawTags.split(/[,，]/))
  // Obsidian 习惯在正文里写 #标签
  for (const t of body.match(/(^|\s)#([\p{L}\p{N}_-]{1,24})/gu) || []) {
    const name = t.trim().slice(1)
    if (!/^\d+$/.test(name)) tags.push(name)
  }

  return {
    title: title.slice(0, 200),
    content: mdToHtml(content).trim(),
    tags: [...new Set(tags.map((s) => s.trim()).filter(Boolean))].slice(0, 20),
  }
}

/* ---------------- UI ---------------- */

export function activate(api) {
  // v1.2：样式交给内核注入（自动加 [data-plg-host="md-import"] 前缀）
  api.ui.css(CSS)

  // 入口注册到顶栏「扩展」面板，不再往 body 上钉一个 fixed 悬浮按钮
  api.ui.button({
    id: 'import',
    label: '导入 Markdown',
    icon: '⬇',
    hint: '本机解析，不上传',
    onClick: () => openModal(api),
  })
}

function openModal(api) {
  const m = api.ui.modal({ title: '导入 Markdown', width: 600 })
  const body = m.el
  body.innerHTML = `
    <p class="mdi-tip">
      支持 <b>.md / .markdown / .txt</b>，可多选。文件只在你的浏览器里解析，<b>不上传</b>。
      frontmatter 里的 <b>title / tags</b> 会被识别，正文里第一行 <b># 标题</b> 会自动变成便签标题。
    </p>
    <div class="mdi-drop">点这里选文件，或把文件拖进来</div>
    <input type="file" accept=".md,.markdown,.txt,text/markdown" multiple hidden>
    <div class="mdi-list" hidden></div>
    <div class="mdi-row">
      <button class="mdi-btn primary" data-act="go" disabled>开始导入</button>
      <button class="mdi-btn" data-act="close">取消</button>
    </div>`

  const drop = body.querySelector('.mdi-drop')
  const input = body.querySelector('input[type=file]')
  const listEl = body.querySelector('.mdi-list')
  const goBtn = body.querySelector('[data-act=go]')
  let files = []

  const close = () => m.close()
  body.querySelector('[data-act=close]').onclick = close

    const readFile = (file) => new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result || ''))
      r.onerror = () => reject(new Error('读取失败'))
      r.readAsText(file, 'utf-8')
    })

    const accept = async (fileList) => {
      files = Array.from(fileList).filter((f) => /\.(md|markdown|txt)$/i.test(f.name))
      if (!files.length) {
        alert('没有可导入的 .md / .markdown / .txt 文件')
        return
      }
      listEl.hidden = false
      listEl.innerHTML = ''
      for (const f of files) {
        let info = { title: f.name, size: f.size }
        try {
          info = { ...info, ...extract(await readFile(f), f.name.replace(/\.(md|markdown|txt)$/i, '')) }
          f.__parsed = info
        } catch (err) {
          f.__error = err.message
        }
        const row = document.createElement('div')
        row.className = 'mdi-item'
        row.innerHTML = `<span class="t">${escapeHtml(info.title)}</span>
          <span class="s">${(f.size / 1024).toFixed(1)} KB</span>
          <span class="${f.__error ? 'err' : 'ok'}">${f.__error ? '解析失败' : '就绪'}</span>`
        listEl.appendChild(row)
      }
      goBtn.disabled = false
    }

    drop.onclick = () => input.click()
    input.onchange = () => accept(input.files)
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over') }
    drop.ondragleave = () => drop.classList.remove('over')
    drop.ondrop = (e) => {
      e.preventDefault()
      drop.classList.remove('over')
      if (e.dataTransfer?.files?.length) accept(e.dataTransfer.files)
    }

    goBtn.onclick = async () => {
      goBtn.disabled = true
      goBtn.textContent = '导入中…'
      let ok = 0
      let fail = 0
      const rows = [...listEl.children]
      for (let idx = 0; idx < files.length; idx += 1) {
        const f = files[idx]
        const row = rows[idx]
        const badge = row?.querySelector('.ok, .err')
        try {
          if (f.__error) throw new Error(f.__error)
          const parsed = f.__parsed
          // 走公开接口，和手动新建同一条路：标题、检索文本、标签都由内核生成
          const res = await fetch('/api/notes', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: parsed.title, content: parsed.content, tags: parsed.tags }),
          })
          if (!res.ok) {
            const d = await res.json().catch(() => ({}))
            throw new Error(d.error || `HTTP ${res.status}`)
          }
          ok += 1
          if (badge) { badge.className = 'ok'; badge.textContent = '已导入' }
        } catch (err) {
          fail += 1
          if (badge) { badge.className = 'err'; badge.textContent = err.message.slice(0, 24) }
        }
      }
      goBtn.textContent = `完成：成功 ${ok}${fail ? ` · 失败 ${fail}` : ''}`
      // 导入完让主列表自己重拉（2.3.9）
      // 原来派发 memopad:reload 到 document（内核监听在 window 上，收到的是 0 个），
      // 真正生效的只有 window.location.reload()——整页刷新会重建 SW、丢掉所有插件内存态。
      setTimeout(() => {
        try { window.dispatchEvent(new Event('memopad:notes-changed')) } catch (e) { /* 老浏览器忽略 */ }
      }, 600)
    }
  }

/** 五字符转义（2.3.9）：属性与文本两个上下文都够用；只换 < 挡不住 " onmouseover=" 这种属性注入 */
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

// v1.2：改为内核驱动激活（export activate），不再在模块加载时自动挂 DOM。
// 自动挂载会绕过内存核的插件作用域，越界操作拦不住，也没法在卸载时回收。
