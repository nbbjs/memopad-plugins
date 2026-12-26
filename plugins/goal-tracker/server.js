/**
 * 目标打卡 · 服务端（只当仓库）
 * ------------------------------------------------------------------
 * 前端跑完所有逻辑，这里只提供一个按插件隔离的 KV：
 *   get { key }         → 值（没有就是 null）
 *   set { key, value }  → true
 *
 * 为什么不用前端 api.storage：那个存在浏览器 localStorage 里，
 * 换设备 / 清缓存就没了，也不进备份。打卡记录是要长期攒的数据，
 * 必须落在 NAS 上（还会跟着 MemoPad 的每日备份一起走）。
 */
module.exports = {
  async onCall(ctx, method, args) {
    const key = String(args?.key || '')
    if (!key) throw new Error('缺少 key')

    if (method === 'get') {
      return { value: ctx.storage.get(key, null) }
    }
    if (method === 'set') {
      ctx.storage.set(key, args?.value ?? null)
      return { ok: true }
    }
    if (method === 'del') {
      ctx.storage.delete(key)
      return { ok: true }
    }
    throw new Error(`未知方法：${method}`)
  },
}
