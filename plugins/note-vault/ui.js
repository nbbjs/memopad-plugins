/**
 * 便签保险箱（前端）
 * ------------------------------------------------------------------
 * 一个整页：设密码 → 解锁 → 保险箱（列表/只读/复制/转明）→ 批量上锁。
 *
 * 设计上的三个硬约束，都来自实测：
 *   1. 密码学只能在前端且只能纯 JS：插件服务端沙箱没有 crypto，浏览器在 http:// 下
 *      也没有 crypto.subtle（非安全上下文）。见 lib/crypto.mjs 顶部注释。
 *   2. 密文只存服务端 plugin_kv，便签正文只留占位。这样用户在编辑器里不小心改了
 *      这条便签，密文也毫发无伤。
 *   3. 顺序不可颠倒：先存密文、再改便签；转明时先还原便签、再删密文。
 *      任何一种反序，中途失败都会造成内容永久丢失。
 */
import {
  PBKDF2_ITER, deriveKeysAsync, fromB64, makeRecoveryCode, normalizeRecoveryCode,
  open, randomBytes, seal, toB64,
} from './lib/crypto.mjs'

const VERIFY_PLAIN = 'memopad-vault-v1'
/** 恢复码熵足够高（148 bit），不需要慢 KDF 拖时间 */
const ITER_RECOVERY = 5000
/** 解锁后多久没操作自动重新上锁 */
const SESSION_MS = 10 * 60 * 1000

const CSS = `
.nv-wrap{max-width:760px;margin:0 auto;padding:4px 0 40px}
.nv-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:18px}
.nv-h{font-size:16px;font-weight:600;margin:0 0 6px;color:var(--text)}
.nv-sub{font-size:13px;color:var(--muted);line-height:1.65;margin:0 0 16px}
.nv-label{display:block;font-size:12px;color:var(--muted);margin:14px 0 6px}
.nv-input{width:100%;height:44px;padding:0 12px;border:1px solid var(--line-strong);border-radius:10px;
  font-size:15px;background:var(--surface);color:var(--text);box-sizing:border-box}
.nv-input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--focus-ring)}
.nv-btn{height:44px;padding:0 16px;border:1px solid var(--line-strong);background:var(--surface);
  color:var(--text);border-radius:10px;font-size:14px;cursor:pointer;box-sizing:border-box}
.nv-btn:active{background:var(--hover)}
.nv-btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg);font-weight:600}
.nv-btn.primary:disabled{opacity:.5;cursor:default}
.nv-btn.danger{color:var(--danger,#c0392b);border-color:var(--line-strong)}
.nv-row{display:flex;gap:10px;align-items:center;margin-top:16px;flex-wrap:wrap}
.nv-row.end{justify-content:flex-end}
.nv-bar{height:4px;background:var(--line);border-radius:2px;overflow:hidden;margin:0 0 10px}
.nv-bar i{display:block;height:100%;width:0;background:var(--accent);transition:width .18s}
.nv-foot{position:sticky;bottom:0;z-index:6;margin:16px -18px -18px;
  padding:10px 18px calc(10px + env(safe-area-inset-bottom,0px));
  background:var(--surface);border-top:1px solid var(--line);border-radius:0 0 14px 14px;
  box-shadow:0 -10px 18px -14px rgba(0,0,0,.35)}
.nv-foot-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.nv-foot-row + .nv-foot-row{margin-top:8px}
.nv-foot-row .nv-btn{flex:1 1 0;min-width:0;padding:0 10px;white-space:nowrap}
.nv-foot-row .nv-btn.wide{flex:1 1 100%}
.nv-all{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--text);
  cursor:pointer;user-select:none;padding:2px 0}
.nv-all .chk{width:20px;height:20px;accent-color:var(--accent);margin:0}
.nv-count{margin-left:auto;font-size:12px;color:var(--muted)}
.nv-msg{font-size:13px;margin-top:12px;line-height:1.6}
.nv-msg.err{color:var(--danger,#c0392b)}
.nv-msg.ok{color:var(--ok,#1a7f37)}
.nv-note{background:var(--surface-2);border-radius:10px;padding:12px 14px;font-size:12px;
  color:var(--muted);line-height:1.7;margin-top:14px}
.nv-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:17px;letter-spacing:1px;
  background:var(--surface-2);border:1px dashed var(--line-strong);border-radius:10px;
  padding:16px 12px;text-align:center;line-height:2;word-break:break-all;color:var(--text);user-select:all}
.nv-list{list-style:none;padding:0;margin:14px 0 0}
.nv-item{display:flex;align-items:center;gap:12px;min-height:52px;padding:8px 2px;
  border-bottom:1px solid var(--line);font-size:14px}
.nv-item:last-child{border-bottom:none}
.nv-item .chk{width:20px;height:20px;flex:0 0 20px;accent-color:var(--accent)}
.nv-item .main{flex:1;min-width:0;cursor:pointer}
.nv-item .t{display:block;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nv-item .m{display:block;font-size:11px;color:var(--muted);margin-top:2px}
.nv-head{display:flex;align-items:center;gap:12px;padding:10px 2px;border-bottom:1px solid var(--line-strong);
  font-size:12px;color:var(--muted)}
.nv-head .chk{width:20px;height:20px;flex:0 0 20px;accent-color:var(--accent)}
.nv-head .grow{flex:1}
.nv-empty{text-align:center;color:var(--muted);font-size:13px;padding:34px 0}
.nv-body{font-size:15px;line-height:1.85;color:var(--text);word-break:break-word;
  max-height:56vh;overflow:auto;padding:2px 0}
.nv-body img{max-width:100%;height:auto;border-radius:8px}
.nv-body h1,.nv-body h2,.nv-body h3{font-size:16px;margin:14px 0 8px}
.nv-body p{margin:0 0 10px}
.nv-body ul,.nv-body ol{padding-left:20px;margin:0 0 10px}
.nv-body code{background:var(--surface-2);padding:1px 5px;border-radius:4px;font-size:13px}
.nv-body pre{background:var(--surface-2);padding:10px;border-radius:8px;overflow:auto}
.nv-body a{color:var(--accent)}
.nv-tag{display:inline-block;font-size:11px;color:var(--muted);border:1px solid var(--line-strong);
  border-radius:999px;padding:1px 8px;margin-left:6px}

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

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

const pad2 = (n) => String(n).padStart(2, '0')

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 便签正文是用户自己的内容，但插件渲染时仍要去掉可执行的东西 */
function sanitize(html) {
  const box = document.createElement('div')
  box.innerHTML = String(html || '')
  box.querySelectorAll('script,iframe,object,embed,link,style,form,input,button').forEach((n) => n.remove())
  box.querySelectorAll('*').forEach((n) => {
    for (const attr of Array.from(n.attributes)) {
      if (/^on/i.test(attr.name)) n.removeAttribute(attr.name)
      else if ((attr.name === 'href' || attr.name === 'src') && /^\s*javascript:/i.test(attr.value)) {
        n.removeAttribute(attr.name)
      }
    }
  })
  return box.innerHTML
}

/** 明文转纯文本（复制用）：渲染后取 textContent，保留换行感 */
function toPlainText(html) {
  const box = document.createElement('div')
  box.innerHTML = String(html || '')
  box.querySelectorAll('p,div,li,h1,h2,h3,br,tr').forEach((n) => n.append('\n'))
  return (box.textContent || '').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 复制到剪贴板。
 * http:// 打开的页面上 navigator.clipboard 不存在（非安全上下文），
 * 所以必须留 execCommand 这条退路；textarea 塞进插件自己的容器，不碰 body。
 */
async function copyText(text, host) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* 掉到下面 */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:absolute;left:-9999px;top:0;opacity:0'
    ;(host || document.body).appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, text.length)
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

/** 弱密码拦截：纯 JS 的 KDF 慢不到哪去，强度只能靠这条 */
function checkStrength(pw) {
  if (!pw || pw.length < 8) return '至少 8 位'
  if (/^\d+$/.test(pw)) return '不能是纯数字'
  if (/^[a-zA-Z]+$/.test(pw)) return '不能是纯字母'
  if (/^(.)\1+$/.test(pw)) return '不能是同一个字符重复'
  const weak = ['12345678', 'password', '88888888', '11111111', 'abc12345', 'qwertyui', 'admin123']
  if (weak.indexOf(pw.toLowerCase()) >= 0) return '这个密码太常见了'
  return ''
}

/* ------------------------------------------------------------------ */
/* 插件本体                                                            */
/* ------------------------------------------------------------------ */

/** v0.2.1：「从外面点加密」带进来的目标便签 id（卡片菜单 / 编辑器工具栏都会写它） */
const PENDING_KEY = 'note-vault.pending-lock'

export function activate(api) {
  api.ui.css(CSS)

  /** 会话密钥：只活在内存里，页面刷新即失效 */
  let keys = null
  let lastTouch = 0

  const isUnlocked = () => !!keys && Date.now() - lastTouch < SESSION_MS
  const touch = () => { lastTouch = Date.now() }
  const lockNow = () => { keys = null }

  let root = null
  let view = 'boot'         // boot | setup | recovery | unlock | vault | pick | note
  let status = null         // 服务端 status 缓存
  let items = []            // [{id, seq, at, title}]（title 已解密）
  let candidates = []       // [{id, title, excerpt, updated_at}]
  let picked = new Set()    // 选中的 id
  let current = null        // 当前查看的 {id, title, html}
  let pendingRecovery = ''  // 刚生成的恢复码（只显示一次）
  let codeOpen = false      // 解锁页是否展开"用恢复码"
  let codeDraft = ''        // 恢复码草稿（输错重绘后不用重粘）
  let busy = false
  let msg = { text: '', kind: '' }

  const say = (text, kind = 'err') => { msg = { text, kind }; paint() }

  /** 内核只给了 ui.modal，没有 ui.confirm；原生 confirm 在手机上是另一套皮 */
  function askConfirm(title, text, okLabel = '确定') {
    return new Promise((resolve) => {
      let answered = false
      const m = api.ui.modal({
        title,
        width: 380,
        render: (m) => {
          const h = m.body
          h.innerHTML = `<p class="nv-sub" style="white-space:pre-line">${esc(text)}</p>
            <div class="nv-row end">
              <button class="nv-btn" data-no>取消</button>
              <button class="nv-btn primary" data-yes>${esc(okLabel)}</button>
            </div>`
          h.querySelector('[data-yes]').addEventListener('click', () => {
            answered = true; m.close(); resolve(true)
          })
          h.querySelector('[data-no]').addEventListener('click', () => {
            answered = true; m.close(); resolve(false)
          })
        },
      })
      // 200ms 轮询 m.closed()：modal 没有 onClose 回调可用。
      // 加硬上限兜底（30 秒）——内核异常回收 modal 时 m.close() 不会被调用，
      // 这个 interval 会永远跑着（2.3.9）。
      let ticks = 0
      const timer = setInterval(() => {
        if (m.closed()) {
          clearInterval(timer)
          if (!answered) resolve(false)
          return
        }
        if (++ticks > 150) {
          clearInterval(timer)
          if (!answered) resolve(false)
        }
      }, 200)
    })
  }

  /* ---------------- 视图绘制 ---------------- */

  function paint() {
    if (!root) return
    if (!isUnlocked() && keys) { keys = null }   // 超时兜底
    const html =
      view === 'setup' ? viewSetup()
      : view === 'recovery' ? viewRecovery()
      : view === 'unlock' ? viewUnlock()
      : view === 'vault' ? viewVault()
      : view === 'pick' ? viewPick()
      : view === 'note' ? viewNote()
      : `<div class="nv-card"><p class="nv-sub">正在读取保险箱状态…</p></div>`
    root.innerHTML = `<div class="nv-wrap">${html}</div>`
    bind()
  }

  function msgHtml() {
    if (!msg.text) return '<p class="nv-msg" id="nv-msg-slot"></p>'
    return `<p class="nv-msg ${msg.kind === 'ok' ? 'ok' : 'err'}" id="nv-msg-slot">${esc(msg.text)}</p>`
  }

  /** 批量操作时的局部刷新：整页重绘会闪，还会把滚动位置跳回去 */
  function updateProgress(text, ratio) {
    const slot = root && root.querySelector('#nv-msg-slot')
    if (slot) { slot.className = 'nv-msg ok'; slot.textContent = text }
    const bar = root && root.querySelector('#nv-bar i')
    if (bar) bar.style.width = Math.round((ratio || 0) * 100) + '%'
  }

  function viewSetup() {
    return `<div class="nv-card">
      <h3 class="nv-h">创建保险箱</h3>
      <p class="nv-sub">设一个总密码，之后所有加密便签都用它打开。
        密码不进数据库、不上传，只在你输入时当场派生成密钥。</p>
      <label class="nv-label">总密码（至少 8 位，别用纯数字）</label>
      <input class="nv-input" id="nv-pw1" type="password" autocomplete="new-password" placeholder="输入密码">
      <label class="nv-label">再输一遍</label>
      <input class="nv-input" id="nv-pw2" type="password" autocomplete="new-password" placeholder="重复密码">
      <label class="nv-label">密码提示（可选，会明文保存，别写密码本身）</label>
      <input class="nv-input" id="nv-hint" type="text" maxlength="60" placeholder="比如：老地方那个词">
      <div class="nv-bar" id="nv-bar"><i></i></div>
      ${msgHtml()}
      <div class="nv-row end">
        <button class="nv-btn primary" id="nv-go" ${busy ? 'disabled' : ''}>创建</button>
      </div>
      <div class="nv-note">
        提醒：这是真加密。<b>忘记密码又没有恢复码，内容任何人都打不开，包括我。</b>
        下一步会给你一串恢复码，请立刻抄下来。
      </div>
    </div>`
  }

  function viewRecovery() {
    return `<div class="nv-card">
      <h3 class="nv-h">把这串恢复码抄下来</h3>
      <p class="nv-sub">它和密码一样能打开保险箱。<b>只显示这一次</b>，之后不再出现——
        抄到纸上，或存到便签之外的地方（不要存在 MemoPad 里）。</p>
      <div class="nv-code" id="nv-code">${esc(pendingRecovery)}</div>
      <div class="nv-row">
        <button class="nv-btn" id="nv-copy">复制</button>
        <span class="nv-msg" id="nv-copy-msg"></span>
      </div>
      <label class="nv-label" style="display:flex;gap:8px;align-items:flex-start;margin-top:18px">
        <input type="checkbox" id="nv-acked" style="width:18px;height:18px;margin-top:2px">
        <span style="color:var(--text);font-size:13px">我已经抄下来了，丢了也知道后果</span>
      </label>
      <div class="nv-row end">
        <button class="nv-btn primary" id="nv-done" disabled>进入保险箱</button>
      </div>
    </div>`
  }

  function viewUnlock() {
    const hint = status && status.hint ? `<p class="nv-sub">提示：${esc(status.hint)}</p>` : ''
    return `<div class="nv-card">
      <h3 class="nv-h">🔒 保险箱已上锁</h3>
      <p class="nv-sub">里面有 ${status ? status.count : 0} 条加密便签。输入总密码解锁。</p>
      ${hint}
      <label class="nv-label">总密码</label>
      <input class="nv-input" id="nv-pw" type="password" autocomplete="current-password" placeholder="输入密码">
      <div class="nv-bar" id="nv-bar"><i></i></div>
      ${msgHtml()}
      <div class="nv-row">
        <button class="nv-btn primary" id="nv-unlock" ${busy ? 'disabled' : ''}>解锁</button>
        <button class="nv-btn" id="nv-use-code">用恢复码</button>
      </div>
      <div class="nv-note" id="nv-code-box" ${codeOpen ? '' : 'hidden'}>
        <label class="nv-label" style="margin-top:0">恢复码</label>
        <input class="nv-input" id="nv-code" type="text" placeholder="MPAD-XXXXX-XXXXX-…"
               autocapitalize="characters" value="${esc(codeDraft)}">
        <div class="nv-row"><button class="nv-btn" id="nv-unlock-code">用恢复码解锁</button></div>
      </div>
    </div>`
  }

  function viewVault() {
    const allChecked = items.length > 0 && picked.size === items.length
    const head = ''
    const list = items.length
      ? `<ul class="nv-list">${items.map((it) => `
          <li class="nv-item">
            <input type="checkbox" class="chk" data-pick="${esc(it.id)}" ${picked.has(it.id) ? 'checked' : ''}>
            <span class="main" data-open="${esc(it.id)}">
              <span class="t">${esc(it.title || '（无标题）')}</span>
              <span class="m">保险箱 ${pad2(it.seq)} · ${esc(String(it.at || '').slice(0, 10))}</span>
            </span>
          </li>`).join('')}</ul>`
      : `<div class="nv-empty">还没有加密的便签。<br>点下面的「把便签锁进保险箱」挑几条。</div>`

    return `<div class="nv-card">
      <h3 class="nv-h">🔓 保险箱 <span class="nv-tag">${items.length} 条</span></h3>
      <p class="nv-sub">点一条查看。查看是只读的，复制按钮在弹层里。</p>
      ${msgHtml()}
      ${head}${list}
      <div class="nv-foot">
        ${items.length ? `<div class="nv-foot-row">
          <label class="nv-all"><input type="checkbox" class="chk" id="nv-all" ${allChecked ? 'checked' : ''}><span>全选</span></label>
          <span class="nv-count">${picked.size ? `已选 ${picked.size} / ` : '共 '}${items.length} 条</span>
        </div>` : ''}
        <div class="nv-foot-row">
          <button class="nv-btn primary" id="nv-topick">把便签锁进保险箱</button>
          <button class="nv-btn" id="nv-lock" style="flex:0 0 auto">锁定</button>
        </div>
        ${picked.size ? `<div class="nv-foot-row">
          <button class="nv-btn danger wide" id="nv-convert">转为普通便签（${picked.size}）</button>
        </div>` : ''}
      </div>
    </div>`
  }

  function viewPick() {
    const allChecked = candidates.length > 0 && picked.size === candidates.length
    const head = ''
    const list = candidates.length
      ? `<ul class="nv-list">${candidates.map((c) => `
          <li class="nv-item">
            <input type="checkbox" class="chk" data-pick="${esc(c.id)}" ${picked.has(c.id) ? 'checked' : ''}>
            <span class="main">
              <span class="t">${esc(c.title || '（无标题）')}</span>
              <span class="m">${esc(c.excerpt || '（空）')}</span>
            </span>
          </li>`).join('')}</ul>`
      : `<div class="nv-empty">没有可上锁的便签了。</div>`

    return `<div class="nv-card">
      <h3 class="nv-h">选择要锁的便签</h3>
      <p class="nv-sub">勾上就锁。标题和正文都会变成密文，便签直接从列表里消失，只有这里能打开。</p>
      ${msgHtml()}
      ${head}${list}
      <div class="nv-foot">
        <div class="nv-bar" id="nv-bar"><i></i></div>
        ${candidates.length ? `<div class="nv-foot-row">
          <label class="nv-all"><input type="checkbox" class="chk" id="nv-all" ${allChecked ? 'checked' : ''}><span>全选</span></label>
          <span class="nv-count">${picked.size ? `已选 ${picked.size} / ` : '共 '}${candidates.length} 条</span>
        </div>` : ''}
        <div class="nv-foot-row">
          <button class="nv-btn primary" id="nv-lockgo" ${!picked.size || busy ? 'disabled' : ''}>
            上锁（${picked.size}）</button>
          <button class="nv-btn" id="nv-back" style="flex:0 0 auto">返回</button>
        </div>
      </div>
    </div>`
  }

  function viewNote() {
    if (!current) return `<div class="nv-card"><p class="nv-sub">内容不在了。</p></div>`
    return `<div class="nv-card">
      <h3 class="nv-h">${esc(current.title || '（无标题）')}</h3>
      <p class="nv-sub">只读。关闭后内容即从内存消失。</p>
      ${msgHtml()}
      <div class="nv-body" id="nv-body">${sanitize(current.html)}</div>
      <div class="nv-row">
        <button class="nv-btn" id="nv-copy">复制全文</button>
        <button class="nv-btn danger" id="nv-convert-one">转为普通便签</button>
        <button class="nv-btn" id="nv-back">返回</button>
      </div>
    </div>`
  }

  /* ---------------- 事件绑定 ---------------- */

  function bind() {
    const on = (id, fn) => {
      const el = root.querySelector('#' + id)
      if (el) el.addEventListener('click', fn)
    }

    on('nv-go', doSetup)

    on('nv-copy', async () => {
      const text = view === 'note' && current ? toPlainText(current.html) : pendingRecovery
      const ok = await copyText(text, root)
      const tag = root.querySelector('#nv-copy-msg')
      if (tag) tag.textContent = ok ? '已复制' : '复制失败，请手动选中'
      else if (ok) api.ui.toast('已复制')
      else say('复制失败，请手动选中文字后 Ctrl+C')
    })

    const acked = root.querySelector('#nv-acked')
    if (acked) {
      acked.addEventListener('change', () => {
        const done = root.querySelector('#nv-done')
        if (done) done.disabled = !acked.checked
      })
    }
    on('nv-done', () => {
      pendingRecovery = ''
      view = 'vault'
      msg = { text: '', kind: '' }
      loadItems()
    })

    on('nv-unlock', doUnlock)
    on('nv-use-code', () => {
      codeOpen = !codeOpen
      paint()
    })
    on('nv-unlock-code', doUnlockWithCode)
    const codeInput = root.querySelector('#nv-code')
    if (codeInput) codeInput.addEventListener('input', () => { codeDraft = codeInput.value })

    on('nv-topick', enterPick)
    on('nv-lock', () => {
      lockNow()
      view = 'unlock'
      msg = { text: '', kind: '' }
      paint()
    })
    on('nv-back', () => {
      current = null
      msg = { text: '', kind: '' }
      view = isUnlocked() ? 'vault' : 'unlock'
      if (view === 'vault') loadItems()
      else paint()
    })
    on('nv-lockgo', doLockPicked)
    on('nv-convert', doConvertPicked)
    on('nv-convert-one', () => current && doConvert([current.id]))

    // 列表交互
    const all = root.querySelector('#nv-all')
    if (all) {
      all.addEventListener('change', () => {
        const pool = view === 'pick' ? candidates : items
        if (all.checked) pool.forEach((x) => picked.add(x.id))
        else picked.clear()
        paint()
      })
    }
    root.querySelectorAll('[data-pick]').forEach((box) => {
      box.addEventListener('change', () => {
        const id = box.getAttribute('data-pick')
        if (box.checked) picked.add(id)
        else picked.delete(id)
        paint()
      })
    })
    root.querySelectorAll('[data-open]').forEach((row) => {
      row.addEventListener('click', () => openItem(row.getAttribute('data-open')))
    })
  }

  function progress(p) {
    const bar = root && root.querySelector('#nv-bar i')
    if (bar) bar.style.width = Math.round(p * 100) + '%'
  }

  /* ---------------- 动作 ---------------- */

  async function refreshStatus() {
    status = await api.call('status')
    return status
  }

  /**
   * 处理"从外面点加密"带过来的那条（v0.2.1）
   * 用户不一定在保险箱页里点的加密，可能在卡片菜单、可能在编辑器工具栏。
   * 这里在解锁完成之后把他想锁的那条预先勾上，省掉"再从一长串清单里找一遍"。
   */
  async function takePending() {
    let raw = ''
    try { raw = sessionStorage.getItem(PENDING_KEY) || '' } catch { return false }
    if (!raw) return false
    let id = raw
    let at = 0
    try {
      const v = JSON.parse(raw)
      if (v && typeof v === 'object' && v.id) { id = String(v.id); at = Number(v.at) || 0 }
    } catch { /* 老格式就是纯 id 字符串 */ }
    if (!id) return false
    // 超过 10 分钟没解锁就作废（常发生在"点了加密又退出"之后）
    if (at && Date.now() - at > 10 * 60 * 1000) {
      try { sessionStorage.removeItem(PENDING_KEY) } catch { /* ignore */ }
      return false
    }

    /**
     * v0.2.3 真机大 bug：从卡片「⋯→加密」或编辑器工具栏点进来，**100% 弹
     * 「这条便签不在可锁清单里」**，只有从保险箱里点「把便签锁进保险箱」才正常。
     * 原因：candidates 只在 enterPick() 里加载，而这里当年直接调 viewPick()（纯渲染），
     * candidates 还是初始化时的空数组 → some() 恒为 false → 全都判成"不在清单"。
     * 现在这里自己拉一次清单，并且**判断完再清 pending**（以前先清，未解锁的那条会丢）。
     */
    try {
      candidates = await api.call('candidates')
    } catch (err) {
      say('读取便签清单失败：' + err.message)
      return true
    }

    const hit = candidates.some((c) => c.id === id)
    try { sessionStorage.removeItem(PENDING_KEY) } catch { /* 隐私模式下写不进去，忽略 */ }

    picked = new Set(hit ? [id] : [])
    current = null
    msg = { text: '', kind: '' }
    view = 'pick'
    paint()
    api.ui.toast(hit
      ? '已勾上这条，点下面的「锁进保险箱」'
      : '这条便签不在可锁清单里（可能已经锁过或已删除）')
    return true
  }

  async function boot() {
    try {
      await refreshStatus()
    } catch (err) {
      say('读取失败：' + err.message)
      return
    }
    if (!status.inited) {
      view = 'setup'
    } else if (isUnlocked()) {
      view = 'vault'
      await loadItems()
      if (await takePending()) return
      return
    } else {
      view = 'unlock'
    }
    paint()
  }

  async function doSetup() {
    if (busy) return
    const pw1 = root.querySelector('#nv-pw1').value
    const pw2 = root.querySelector('#nv-pw2').value
    const hint = root.querySelector('#nv-hint').value.trim()
    const bad = checkStrength(pw1)
    if (bad) return say('密码不合格：' + bad)
    if (pw1 !== pw2) return say('两次输入的密码不一样')

    busy = true
    msg = { text: '正在生成密钥，手机上大概两秒…', kind: 'ok' }
    paint()
    try {
      const saltP = randomBytes(16)
      const saltR = randomBytes(16)
      const dekRaw = randomBytes(64)          // 前 32 enc / 后 32 mac
      const k = { enc: dekRaw.slice(0, 32), mac: dekRaw.slice(32, 64) }

      const keysP = await deriveKeysAsync(pw1, saltP, PBKDF2_ITER, progress)
      const wrapP = seal(toB64(dekRaw), keysP)
      const code = makeRecoveryCode()
      const keysR = await deriveKeysAsync(normalizeRecoveryCode(code), saltR, ITER_RECOVERY, progress)
      const wrapR = seal(toB64(dekRaw), keysR)
      const verify = seal(VERIFY_PLAIN, k)

      await api.call('setup', {
        saltP: toB64(saltP), wrapP, saltR: toB64(saltR), wrapR, verify, hint,
        iterP: PBKDF2_ITER, iterR: ITER_RECOVERY,
      })

      keys = k
      touch()
      pendingRecovery = code
      busy = false
      await refreshStatus()
      view = 'recovery'
      msg = { text: '', kind: '' }
      paint()
    } catch (err) {
      busy = false
      say('创建失败：' + err.message)
    }
  }

  async function doUnlock() {
    if (busy) return
    const pw = root.querySelector('#nv-pw').value
    if (!pw) return say('先输入密码')
    busy = true
    msg = { text: '正在解锁…', kind: 'ok' }
    paint()
    try {
      await refreshStatus()
      const cred = status.cred
      const salt = fromB64(cred.saltP)
      const keysP = await deriveKeysAsync(pw, salt, cred.iterP || PBKDF2_ITER, progress)
      const dekRaw = fromB64(open(cred.wrapP, keysP))
      if (dekRaw.length !== 64) throw new Error('密钥长度不对')
      const k = { enc: dekRaw.slice(0, 32), mac: dekRaw.slice(32, 64) }
      if (open(cred.verify, k) !== VERIFY_PLAIN) throw new Error('密码不对')
      keys = k
      touch()
      busy = false
      msg = { text: '', kind: '' }
      view = 'vault'
      await loadItems()
      if (await takePending()) return
    } catch (err) {
      busy = false
      say('解锁失败：' + (String(err.message).indexOf('打不开') >= 0 ? '密码不对' : err.message))
    }
  }

  async function doUnlockWithCode() {
    const box = root.querySelector('#nv-code')
    if (!box) return
    const raw = normalizeRecoveryCode(box.value)
    if (!raw) return say('先输入恢复码')
    busy = true
    msg = { text: '正在用恢复码解锁…', kind: 'ok' }
    paint()
    try {
      await refreshStatus()
      const cred = status.cred
      const keysR = await deriveKeysAsync(raw, fromB64(cred.saltR), cred.iterR || ITER_RECOVERY, progress)
      const dekRaw = fromB64(open(cred.wrapR, keysR))
      const k = { enc: dekRaw.slice(0, 32), mac: dekRaw.slice(32, 64) }
      if (open(cred.verify, k) !== VERIFY_PLAIN) throw new Error('恢复码不对')
      keys = k
      touch()
      // 用恢复码进来之后，建议她改密码（免得下次还得翻那串码）
      msg = { text: '已用恢复码解锁。建议去设置里改一个新密码。', kind: 'ok' }
      busy = false
      view = 'vault'
      await loadItems()
    } catch (err) {
      busy = false
      say('恢复码不对，或这条保险箱的凭据已损坏')
    }
  }

  async function loadItems() {
    if (!isUnlocked()) { view = 'unlock'; return paint() }
    touch()
    try {
      const rows = await api.call('list')
      items = rows.map((r) => {
        let title = ''
        try {
          title = open(r.t, keys)
        } catch {
          title = '（解不开·凭据可能已损坏）'
        }
        return { id: r.id, seq: r.seq, at: r.at, title }
      })
      paint()
    } catch (err) {
      say('读取列表失败：' + err.message)
    }
  }

  async function enterPick() {
    if (!isUnlocked()) { view = 'unlock'; return paint() }
    touch()
    try {
      candidates = await api.call('candidates')
      picked = new Set()
      current = null
      msg = { text: '', kind: '' }
      view = 'pick'
      paint()
    } catch (err) {
      say('读取便签清单失败：' + err.message)
    }
  }

  async function openItem(id) {
    if (!isUnlocked()) { view = 'unlock'; return paint() }
    touch()
    try {
      const item = await api.call('get', { id })
      current = { id, title: open(item.t, keys), html: open(item.p, keys) }
      msg = { text: '', kind: '' }
      view = 'note'
      paint()
    } catch (err) {
      say('打不开这条：' + err.message)
    }
  }

  async function doLockPicked() {
    if (busy || !picked.size) return
    if (!isUnlocked()) { view = 'unlock'; return paint() }
    busy = true
    const ids = Array.from(picked)
    let ok = 0
    let fail = 0
    let firstErr = ''
    msg = { text: `正在上锁 0/${ids.length}…`, kind: 'ok' }
    paint()

    try {
      const bodies = await api.call('bodies', { ids })
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i]
        const b = bodies[id]
        if (!b) { fail++; continue }
        try {
          const p = seal(b.content, keys)
          const t = seal(b.title || '（无标题）', keys)
          // 先存密文、再改便签：反过来的话中途失败会得到"只有占位、没有密文"= 内容永久丢失
          const res = await api.call('put', { id, p, t })
          const seq = res && res.seq ? res.seq : 0
          // 占位正文由服务端 put 下发（只有 data-vault-note 标记，没有文字）：
          // 卡片上不再重复"已加密 / 去扩展里看"，标题里的 🔒 保险箱 NN 已经说明一切
          // v0.2.0：加 hidden —— 这条便签在库里还在（占位密文），但主页/归档/回收站/搜索
          // 一律不再出现。以前靠"🔒 保险箱 NN"当入口，用户看到的是一堆脏卡。
          await api.notes.update(id, {
            title: `🔒 保险箱 ${pad2(seq)}`,
            content: (res && res.ph) || '<p data-vault-note="1"></p>',
            hidden: true,
          })
          ok++
        } catch (err) {
          fail++
          const why = (err && err.message) ? err.message : '未知错误'
          if (!firstErr) firstErr = `${id.slice(0, 8)}…：${why}`
          console.warn('[vault] 上锁失败', id, why)
        }
        updateProgress(`正在上锁 ${i + 1}/${ids.length}…`, (i + 1) / ids.length)
      }
      picked = new Set()
      busy = false
      // v0.2.2：失败必须说人话。以前只 console.warn，用户看到的是"锁了没反应"，
      // 排查时也拿不到"哪条、为什么"。
      msg = {
        text: fail
          ? `完成：成功 ${ok} 条，失败 ${fail} 条${firstErr ? `（${firstErr}）` : ''}`
          : `已锁好 ${ok} 条`,
        kind: fail ? 'err' : 'ok',
      }
      view = 'vault'
      touch()
      await loadItems()
      // 通知内核：主列表里那几条已经隐藏了，关掉本页回去时别再显示旧卡片
      if (api.ui.notifyNotesChanged) api.ui.notifyNotesChanged()
      api.ui.toast(`保险箱：已锁好 ${ok} 条`)
    } catch (err) {
      busy = false
      say('上锁中断：' + err.message)
    }
  }

  async function doConvert(ids) {
    if (busy) return
    if (!ids.length) return
    const sure = await askConfirm(
      '转为普通便签',
      `这 ${ids.length} 条会变回普通便签。\n\n正文将重新以明文写进数据库，之后记得再锁一次。`,
      '转为明文'
    )
    if (!sure) return
    busy = true
    let ok = 0
    let fail = 0
    msg = { text: `正在转回明文 0/${ids.length}…`, kind: 'ok' }
    paint()
    try {
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i]
        try {
          const item = await api.call('get', { id })
          const title = open(item.t, keys)
          const html = open(item.p, keys)
          // 先还原便签，成功了再删密文：反序会让内容彻底消失
          await api.notes.update(id, { title, content: html, hidden: false })
          await api.call('drop', { id })
          ok++
        } catch (err) {
          fail++
          console.warn('[vault] 转明失败', id, err && err.message)
        }
        updateProgress(`正在转回明文 ${i + 1}/${ids.length}…`, (i + 1) / ids.length)
      }
      picked = new Set()
      current = null
      busy = false
      msg = { text: fail ? `完成：${ok} 条已转明，${fail} 条失败` : `${ok} 条已转成普通便签`, kind: 'ok' }
      view = 'vault'
      touch()
      await loadItems()
    } catch (err) {
      busy = false
      say('转明中断：' + err.message)
    }
  }

  async function doConvertPicked() {
    await doConvert(Array.from(picked))
  }

  /* ---------------- 入口与定时 ---------------- */

  api.ui.addPage({
    id: 'note-vault',
    label: '保险箱',
    icon: '🔒',
    render: (el) => {
      root = el
      boot()
    },
  })

  /**
   * v0.2.1：「加密」不该藏在扩展面板里翻半天。
   * 两个入口都只做一件事 —— 记住要锁哪条，然后把保险箱整页打开，
   * 剩下的（没建保险箱→引导建、没解锁→输密码、解锁了→自动勾上）由整页自己跑。
   */
  function requestLock(noteId) {
    if (!noteId) { api.ui.toast('先打开一条便签'); return }
    // 带时间戳：用户没解锁就关掉页面时，这条别一直挂着，下次进来莫名其妙勾上一条旧便签
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ id: noteId, at: Date.now() })) } catch { /* 隐私模式忽略 */ }
    api.ui.openPage('note-vault')
  }

  // 编辑器工具栏（和「发布为文章」挨着）
  api.ui.addToolbarButton({
    id: 'vault-lock',
    label: '加密',
    onClick: () => requestLock(api.editor.getNoteId?.()),
  })

  // 便签卡片右下角「⋯」菜单
  api.ui.addCardCommand({
    id: 'vault-lock',
    label: '加密',
    onClick: (noteId) => requestLock(noteId),
  })

  // 超时自动上锁：整页没打开时也管着会话，别让密钥一直躺在内存里
  setInterval(() => {
    if (keys && !isUnlocked()) {
      keys = null
      if (view === 'vault' || view === 'note' || view === 'pick') {
        view = 'unlock'
        items = []
        candidates = []
        picked = new Set()
        current = null
        msg = { text: '10 分钟没有操作，已自动上锁', kind: 'ok' }
        // 整页关掉后 root 指向已卸载的节点，往它写 innerHTML 是白做功（2.3.9）
        if (root && root.isConnected) paint()
      }
    }
  }, 30000)
}
