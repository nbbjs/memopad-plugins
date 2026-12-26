/**
 * 网页导航插件（服务端）
 * ------------------------------------------------------------------
 * 服务端只做一件事：注册 bookmark 便签类型。
 * 内容是"便签"，所以导航站的数据天生能被搜索、能同步、能导出，
 * 不需要给插件单独发明一套存储。
 */
exports.init = (ctx) => {
  ctx.types.register({ name: 'bookmark', label: '书签', icon: '🔖' })
}

/** 给前端整页视图用：一次拿到全部书签 */
exports.onCall = (ctx, method) => {
  if (method !== 'list') throw new Error('未知方法：' + method)
  return ctx.notes.list({ type: 'bookmark', limit: 2000 })
}
