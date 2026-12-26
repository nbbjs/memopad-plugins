/**
 * 文件柜插件（服务端）
 * ------------------------------------------------------------------
 * 演示 v0.3 的两样新能力：
 *   ctx.files    真正的文件存储（8MB/个，落 /data/attachments，库里有元信息）
 *   ctx.storage  插件私有 KV（这里用来记"最近一次上传时间"）
 * 前端传 base64 上来，这里落盘；读取走 /files/p/<id>，不经过便签正文。
 */

exports.init = (ctx) => {
  ctx.log('文件柜就绪，当前已存 ' + ctx.files.list({ limit: 1000 }).length + ' 个文件')
}

exports.onCall = (ctx, method, args) => {
  if (method === 'list') return ctx.files.list({ limit: 200 })

  if (method === 'save') {
    const { name, mime, base64 } = args || {}
    if (!name || !base64) throw new Error('缺少文件名或内容')
    const saved = ctx.files.save({ name, mime, data: base64 })
    ctx.storage.set('lastUpload', { name, at: new Date().toISOString(), id: saved.id })
    ctx.log('收到文件 ' + name + '（' + saved.size + ' 字节）')
    return saved
  }

  if (method === 'remove') {
    const ok = ctx.files.remove(args && args.id)
    return { ok }
  }

  if (method === 'stats') {
    const rows = ctx.files.list({ limit: 1000 })
    const bytes = rows.reduce((n, r) => n + (r.size || 0), 0)
    return {
      count: rows.length,
      bytes,
      last: ctx.storage.get('lastUpload', null),
    }
  }

  // 借内核的 FTS5 找相关便签：插件不用自己造搜索
  if (method === 'find') {
    const q = (args && args.q) || ''
    return ctx.search.query(q, { limit: 8 })
  }

  if (method === 'clearAll') {
    const rows = ctx.files.list({ limit: 1000 })
    for (const r of rows) ctx.files.remove(r.id)
    ctx.storage.delete('lastUpload')
    return { removed: rows.length }
  }

  throw new Error('未知方法：' + method)
}
