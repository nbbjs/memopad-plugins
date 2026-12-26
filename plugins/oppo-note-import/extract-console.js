/**
 * OPPO 云便签提取脚本（在 cloud.heytap.com 的网页控制台里跑）
 * ------------------------------------------------------------------
 * 为什么只能这么干：OPPO 云便签正文是端到端加密的，接口只回密文，
 * 解密在网页前端完成。所以唯一稳定的取数方式，是在已登录的页面里读渲染后的 DOM。
 *
 * 用法：
 *   1. 浏览器打开 https://cloud.heytap.com/owork/mapp/sticky-notes 并登录
 *   2. F12 → Console → 粘贴本文件全部内容 → 回车
 *   3. 脚本会自动逐条点开、抓取，结束时把 JSON 复制到剪贴板并打印在控制台
 *   4. 回到 MemoPad，点「导入 OPPO 便签」，粘贴进去
 *
 * 注意：
 *   - 全程需要保持页面在前台，浏览器切后台会降频，等待时间不准
 *   - 默认每条等 900ms，条数多就慢（200 条约 3 分钟），不要中途刷新
 *   - OPPO 改前端类名脚本就会失效，届时改 SEL 里的选择器
 */
(async () => {
  const SEL = {
    listItem: '.list-container .list-item',
    clickTarget: '.li-box',
    editor: '.tiptap.ProseMirror',
    editorFallback: '[contenteditable="true"]',
    title: '.no-img-title',
    time: '.bottom-time > span',
    source: '.source',
  }
  const WAIT = 900

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const pick = (root, sel) => (root && sel ? root.querySelector(sel) : null)

  const items = [...document.querySelectorAll(SEL.listItem)]
  if (!items.length) {
    console.error('[提取] 没找到便签条目，检查是否已登录、页面是否加载完、选择器是否失效')
    return
  }
  console.log(`[提取] 共发现 ${items.length} 条，开始逐条抓取，请勿切换页面…`)

  const out = []
  for (let i = 0; i < items.length; i++) {
    const li = items[i]
    const target = pick(li, SEL.clickTarget) || li
    target.click()
    await sleep(WAIT)

    const panel = document.querySelector(SEL.editor) || document.querySelector(SEL.editorFallback)
    const text = panel ? (panel.innerText || '').trim() : ''
    const title = (pick(li, SEL.title)?.innerText || '').trim()
    const time = (pick(li, SEL.time)?.innerText || '').trim()
    const source = (pick(li, SEL.source)?.innerText || '').trim()

    out.push({ title, text, time, source })
    if ((i + 1) % 10 === 0 || i === items.length - 1) {
      console.log(`[提取] ${i + 1}/${items.length}`)
    }
  }

  const json = JSON.stringify({ source: 'oppo-cloud-notes', exportedAt: new Date().toISOString(), notes: out }, null, 0)
  try {
    await navigator.clipboard.writeText(json)
    console.log('%c[提取] 已复制到剪贴板，条数：' + out.length, 'color:#2f6f4e;font-weight:bold')
  } catch (e) {
    console.warn('[提取] 剪贴板写入失败，请手动复制下面这行 JSON')
  }
  console.log(json)
  window.__memoPadOppo = out
  return out
})()
