/**
 * 标签周报（v0.8 示例插件）
 * ------------------------------------------------------------------
 * 目的：给"想写插件但不知道 ctx.tags / ctx.notes 怎么用"的人一份能跑的样板。
 *
 * 三个方法：
 *   report      → 统计标签分布 + 最近 7 天新增，返回纯数据（不写库）
 *   makeNote    → 把上面的统计写成一条正式便签（tags: ['周报']）
 *   archiveTag  → 用 ctx.batch 把某个标签下的便签批量归档（需要开"插件批量能力"开关）
 */
function weekAgoISO() {
  return new Date(Date.now() - 7 * 864e5).toISOString()
}

/** 用标准 cron 表达式自动生成周报（v0.20 新增能力演示） */
function scheduleFrom(ctx) {
  const weekday = String(ctx.settings.weekday || '1')
  if (weekday === 'off') return null
  // 周一 9 点 / 周五 18 点：分 时 日 月 周
  const rule = weekday === '5' ? '0 18 * * 5' : '0 9 * * 1'
  return ctx.cron.expr(rule, async () => {
    // 直接复用 onCall 里的统计逻辑，避免两套代码
    const report = await module.exports.onCall(ctx, 'report', {})
    await module.exports.onCall(ctx, 'makeNote', { report })
    if (ctx.settings.notify !== false) {
      ctx.log(`已自动生成周报：${report.tags.length} 个标签 / ${report.total} 条便签`)
    }
  }, 'weekly-report')
}

module.exports = {
  /**
   * onRestore（v0.22 新增生命周期钩子）
   * ------------------------------------------------------------------
   * 恢复备份会换掉整个库，但进程不重启，所以插件的 init 不会自动重跑。
   * 宿主会在恢复成功后先调用这个函数，再重建运行时（重新 init）。
   * 这里能做的事：清掉自己缓存的 id 列表、把计数归零、必要时重建自己的索引。
   * 这个插件没有缓存，所以只写一行日志——但真实的生产插件应该在这里清干净。
   */
  async onRestore(ctx, info) {
    const how = info.mode === 'replace' ? '覆盖' : '合并'
    ctx.log(`数据已恢复（${how}，写入 ${info.inserted} 条 / 跳过 ${info.skipped} 条），缓存已清空`)
  },

  /** init 是注册定时器的位置（v0.20 起 cron 支持标准 expr） */
  async init(ctx) {
    try {
      scheduleFrom(ctx)
    } catch (err) {
      ctx.log(`定时任务注册失败：${err.message}`, 'error')
    }
    // v0.22：恢复完成事件。宿主在重建运行时之后才广播，所以这里一定收得到
    ctx.events.on('restore.applied', (info) => {
      ctx.log(`收到 restore.applied：本次写入 ${info.inserted} 条`)
    })
  },

  async onCall(ctx, method, args) {
    if (method === 'report') {
      // ctx.tags.list() 已经是"按使用次数排序"的，直接拿来用
      const tags = ctx.tags.list()
      const notes = ctx.notes.list({ limit: 2000 })
      const since = weekAgoISO()
      const fresh = notes.filter((n) => (n.created_at || n.createdAt) >= since)

      // 最近一周"新增得最多"的标签：按便签的 created_at 过滤后再数，比存量更有意义
      const freshCount = {}
      for (const n of fresh) {
        const names = ctx.tags.byNote(n.id)
        for (const name of names) freshCount[name] = (freshCount[name] || 0) + 1
      }

      return {
        total: notes.length,
        tags: tags.map((t) => ({ name: t.name, count: t.count, fresh: freshCount[t.name] || 0 })),
        freshTotal: fresh.length,
        generatedAt: new Date().toISOString(),
      }
    }

    if (method === 'makeNote') {
      const data = await this.onCall(ctx, 'report', args)
      const lines = data.tags
        .filter((t) => t.count > 0)
        .map((t) => `<li>#${t.name} — 共 ${t.count} 条${t.fresh ? `，本周新增 ${t.fresh}` : ''}</li>`)
        .join('')
      const html = `<p>本周新增 <b>${data.freshTotal}</b> 条，累计 <b>${data.total}</b> 条。</p>
        <ul>${lines || '<li>还没有标签</li>'}</ul>
        <p><small>由「标签周报」插件生成于 ${data.generatedAt.slice(0, 16).replace('T', ' ')}</small></p>`

      const id = ctx.notes.create({ title: '标签周报', content: html })
      // 生成完立刻打上标签，演示 ctx.tags.set（覆盖式）
      ctx.tags.set(id, ['周报'])
      return { id }
    }

    if (method === 'archiveTag') {
      const tag = String((args && args.tag) || '').trim()
      if (!tag) throw new Error('缺少标签名')
      // 没开"插件批量能力"时会抛错，这里原样抛给前端，让用户知道去哪儿开
      const affected = ctx.batch.update({ tag, action: 'archive' })
      return { affected }
    }

    // v0.20：演示 ctx.log —— 写进宿主日志缓冲，设置页「最近日志」能看到
    if (method === 'demoLog') {
      ctx.log('这是一条 info 日志，说明插件可以把运行情况报给设置页')
      ctx.log('这是一条 warn 日志', 'warn')
      return { ok: true }
    }

    throw new Error('未知方法: ' + method)
  },
}
