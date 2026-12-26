/** 一言插件：演示"前端 UI + 服务端出网"的组合 */
export function activate(api) {
  api.ui.addMenuCommand({
    id: 'hitokoto.insert',
    label: '插入一句「一言」',
    hint: '需要联网',
    run: async (editor) => {
      try {
        const data = await api.call('random')
        const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
        const suffix = data.from ? `—— ${esc(data.from)}${data.author ? ' · ' + esc(data.author) : ''}` : ''
        editor.insertHTML(`<blockquote><p>${esc(data.text)}</p><p>${suffix}</p></blockquote>`)
        editor.focus()
      } catch (err) {
        api.ui.toast('取一言失败：' + err.message)
      }
    },
  })
}
