/**
 * 时间插件：所有时间数据来自服务端 onCall，顺便演示 storage 记忆偏好
 */
export function activate(api) {
  const insert = (mode) => async (editor) => {
    try {
      const data = await api.call('now', { timezone: 'Asia/Shanghai' })
      const date = new Date(data.iso)
      const text =
        mode === 'date' ? api.time.format(date, { dateStyle: 'long' })
        : mode === 'time' ? api.time.format(date, { timeStyle: 'short' })
        : data.text
      editor.insertText(text)
      editor.focus()
      api.storage.set('format', mode)
      api.ui.toast(`已插入（第 ${data.calls} 次调用）`)
    } catch (err) {
      api.ui.toast('时间插件出错：' + err.message)
    }
  }

  api.ui.addToolbarButton({
    id: 'timestamp.now',
    label: '插入当前时间',
    icon: '🕒',
    onClick: insert('datetime'),
  })

  api.ui.addMenuCommand({ id: 'timestamp.date', label: '插入日期', hint: '2026年12月14日', run: insert('date') })
  api.ui.addMenuCommand({ id: 'timestamp.time', label: '插入时间', hint: '18:30', run: insert('time') })
  api.ui.addMenuCommand({ id: 'timestamp.datetime', label: '插入日期时间', hint: '完整格式', run: insert('datetime') })
}
