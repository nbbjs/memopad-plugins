/**
 * 服务端插件示例：没有 DOM、没有 fetch，只能用 ctx 给的能力。
 * onCall(ctx, method, args) 是唯一入口，前端用 api.call(method, args) 调。
 */
module.exports = {
  async onCall(ctx, method, args) {
    if (method === 'now') {
      const timezone = (args && args.timezone) || 'Asia/Shanghai'
      const date = new Date()
      const formatted = new Intl.DateTimeFormat('zh-CN', {
        timeZone: timezone,
        dateStyle: 'full',
        timeStyle: 'short',
      }).format(date)

      // 顺手把调用次数记到插件自己的 KV 里，演示 storage 能力
      const count = (ctx.storage.get('calls') || 0) + 1
      ctx.storage.set('calls', count)
      ctx.log('时间戳被调用', count, '次')

      return {
        iso: date.toISOString(),
        timezone,
        text: formatted,
        calls: count,
      }
    }

    if (method === 'stats') {
      return { calls: ctx.storage.get('calls') || 0 }
    }

    throw new Error('未知方法: ' + method)
  },
}
