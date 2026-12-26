/**
 * 网络能力演示：所有出网请求都要经过 ctx.http，并且必须在 manifest 的
 * httpAllowlist 里声明域名，否则宿主直接拒绝。
 */
module.exports = {
  async onCall(ctx, method) {
    if (method !== 'random') throw new Error('未知方法: ' + method)

    const res = await ctx.http.json('https://v1.hitokoto.cn/?encode=json&charset=utf-8')
    if (!res.ok || !res.data) throw new Error('一言接口返回异常')

    return {
      text: res.data.hitokoto || '',
      from: res.data.from || '',
      author: res.data.from_who || '',
    }
  },
}
