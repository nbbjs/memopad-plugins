/**
 * 标签周报（前端）
 * 只做两件事：在设置里显示统计、给一个"生成周报便签"的按钮。
 */
export function activate(api) {
  api.ui.addSettingsSection({
    id: 'tag-weekly',
    label: '标签周报',
    render: async (el) => {
      el.innerHTML = '<p style="color:#999;font-size:13px">统计中…</p>'
      let data
      try {
        data = await api.call('report')
      } catch (err) {
        el.innerHTML = `<p style="color:#c0392b;font-size:13px">统计失败：${escapeHtml(err.message)}</p>`
        return
      }
      const rows = data.tags
        .filter((t) => t.count > 0)
        .slice(0, 8)
        .map((t) => `<li style="display:flex;gap:8px;font-size:13px;padding:3px 0">
            <span style="flex:1">#${escapeHtml(t.name)}</span>
            <span style="color:#999">${t.count}${t.fresh ? ` (本周 +${t.fresh})` : ''}</span>
          </li>`)
        .join('')
      el.innerHTML = `<p style="font-size:13px;color:#666;margin:0 0 6px">
          累计 <b>${data.total}</b> 条，本周新增 <b>${data.freshTotal}</b> 条
        </p>
        <ul style="list-style:none;padding:0;margin:0 0 10px">${rows || '<li style="color:#aaa;font-size:13px">还没有标签</li>'}</ul>
        <button class="mp-mini" id="tw-make">生成周报便签</button>`
      el.querySelector('#tw-make').addEventListener('click', async () => {
        try {
          await api.call('makeNote')
          api.ui.toast('已生成「标签周报」便签')
        } catch (err) {
          api.ui.toast('生成失败：' + err.message)
        }
      })
    },
  })
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
