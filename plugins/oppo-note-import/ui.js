/**
 * OPPO 云便签导入 · 前端
 * ------------------------------------------------------------------
 * 为什么没有服务端：OPPO 便签正文端到端加密，接口只返回密文，服务端拿不到明文。
 * 所以流程是"网页控制台抠明文 → 粘贴 JSON → 本地转 HTML 落库"。
 * 数据全程不经过任何第三方，只在浏览器内存里转一圈。
 *
 * 配套脚本：同目录 extract-console.js（在 OPPO 网页控制台里粘贴运行）
 */

/*
 * 只写"内容"的样式。外层弹窗（遮罩、卡片、标题栏、关闭按钮、ESC）由内核提供，
 * 颜色全部走主题变量，深色模式下不用另写一套。
 * 类名仍然是通用的 .mp-*，但内核注入时会自动加 [data-plg-host="oppo-note-import"] 前缀，
 * 不会再和 mi-note-import 的同名类互相覆盖。
 */
const CSS = `
.mp-tip{color:var(--muted);line-height:1.75;margin:0 0 12px;font-size:13px}
.mp-tip b{color:var(--accent)}
.mp-tip ol{margin:8px 0 0 18px;padding:0}
.mp-tip code{background:var(--surface-2);border-radius:4px;padding:1px 5px;font-size:12px}
.mp-input{width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:10px;
  padding:10px 12px;font-family:ui-monospace,monospace;font-size:12px;min-height:120px;resize:vertical;
  background:var(--surface);color:var(--text)}
.mp-input:focus{outline:2px solid var(--focus-ring);outline-offset:1px;border-color:var(--accent)}
.mp-row{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.mp-btn{min-height:36px;padding:0 16px;border-radius:10px;border:1px solid var(--line);
  background:var(--surface-2);color:var(--text);cursor:pointer;font-size:13px}
.mp-btn:hover{background:var(--hover)}
.mp-btn.primary{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
.mp-btn:disabled{opacity:.5;cursor:not-allowed}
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

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text != null) n.textContent = text
  return n
}

const escapeHtml = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * 纯文本 → HTML。
 * OPPO 那边只能拿到 innerText，所以按行拆：以 ☐/□/☑/✓/• 开头的行当任务清单，
 * 其它行当普通段落。宁可朴素，也不猜结构。
 */
function textToHtml(text) {
  const lines = String(text || '').split(/\r?\n/)
  const html = []
  let taskBuffer = []

  const flushTasks = () => {
    if (!taskBuffer.length) return
    html.push(
      '<ul data-type="taskList">' +
        taskBuffer
          .map(
            (t) =>
              `<li data-type="taskItem" data-checked="${t.done}"><div><p>${escapeHtml(t.text)}</p></div></li>`,
          )
          .join('') +
        '</ul>',
    )
    taskBuffer = []
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const m = line.match(/^([☐□☑✓✅])\s*(.*)$/)
    if (m) {
      taskBuffer.push({ done: /[☑✓✅]/.test(m[1]), text: m[2] || '(空)' })
      continue
    }
    flushTasks()
    html.push(`<p>${escapeHtml(line)}</p>`)
  }
  flushTasks()
  return html.join('') || '<p></p>'
}

/** 兼容几种可能的粘贴形态：数组、{notes:[]}、{data:[]} */
function parsePayload(raw) {
  const data = JSON.parse(raw)
  const arr = Array.isArray(data) ? data : data.notes || data.data || data.items
  if (!Array.isArray(arr)) throw new Error('JSON 里没有便签数组')
  return arr.map((n) => ({
    title: String(n.title || '').trim().slice(0, 120),
    text: String(n.text ?? n.content ?? n.body ?? ''),
    time: n.time || n.date || n.createdAt || '',
  }))
}

export function activate(api) {
  // 样式交给内核注入（自动加作用域前缀，不会污染别的插件）
  api.ui.css(CSS)

  // v1.2：入口注册到顶栏「扩展」面板，不再自己往 body 上钉一个 fixed 悬浮按钮
  api.ui.button({
    id: 'import',
    label: '导入 OPPO 云便签',
    icon: '⬇',
    hint: '粘贴控制台导出的 JSON',
    onClick: () => openDialog(api),
  })
}

function openDialog(api) {
  // 内核托管的弹窗：遮罩、关闭、ESC、焦点都归内核，这里只管内容
  const m = api.ui.modal({ title: '导入 OPPO 云便签', width: 600 })
  const body = m.el
  const tip = el('p', 'mp-tip')
  tip.innerHTML = `
    OPPO 便签正文是<b>端到端加密</b>的，服务端拿不到明文，只能在已登录的网页里取渲染结果：
    <ol>
      <li>电脑浏览器打开 <b>cloud.heytap.com</b> 云便签并登录</li>
      <li>F12 → Console，粘贴插件目录里 <b>extract-console.js</b> 的内容并回车</li>
      <li>等脚本跑完（会自动复制 JSON），回到这里粘贴</li>
    </ol>`
  body.appendChild(tip)

  const input = el('textarea', 'mp-input')
  input.placeholder = '把脚本复制出来的 JSON 粘贴到这里…'
  body.appendChild(input)

  const row = el('div', 'mp-row')
  const btnPaste = el('button', 'mp-btn', '从剪贴板读取')
  const btnImport = el('button', 'mp-btn primary', '开始导入')
  row.append(btnPaste, btnImport)
  body.appendChild(row)

  const status = el('div', 'mp-status')
  body.appendChild(status)

  const setStatus = (msg, kind) => {
    status.textContent = msg
    status.className = 'mp-status' + (kind ? ' ' + kind : '')
  }

  btnPaste.onclick = async () => {
    try {
      input.value = await navigator.clipboard.readText()
      setStatus('已从剪贴板读取', 'ok')
    } catch {
      setStatus('浏览器不允许读剪贴板，请手动 Ctrl+V', 'err')
    }
  }

  btnImport.onclick = async () => {
    let notes
    try {
      notes = parsePayload(input.value)
    } catch (err) {
      return setStatus('解析失败：' + err.message, 'err')
    }
    if (!notes.length) return setStatus('没有可导入的便签', 'err')

    btnImport.disabled = true
    let done = 0
    let failed = 0
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i]
      setStatus(`正在导入 ${i + 1} / ${notes.length}…`)
      try {
        const html = n.text.includes('<') && /<\/?[a-z]/i.test(n.text) ? n.text : textToHtml(n.text)
        await api.notes.create({ title: n.title, content: html })
        done++
      } catch {
        failed++
      }
    }
    setStatus(`导入完成：成功 ${done} 条${failed ? `，失败 ${failed} 条` : ''}。刷新页面即可看到。`, failed ? 'err' : 'ok')
    api.ui.toast(`OPPO 便签导入完成 ${done} 条`)
    btnImport.disabled = false
  }
}

// 导出给单测：不依赖 DOM，纯函数
export { parsePayload, textToHtml }
