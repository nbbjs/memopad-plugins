/**
 * 保险箱插件端到端（真进程X 真数据库）
 * 运行：node --test plugins/note-vault/test/e2e.test.mjs
 *
 * 覆盖：未初始化 → 设凭据 → 建便签 → 候选清单 → 匿名加密上锁 → 列表 → 解密查看
 *      → 错密码必须打不开 → 转回明文 → 重启后数据仍在
 * 前端 UI（DOM）不在覆盖范围，这里只验证"服务端方法X 密码学"这条链路。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import {
  PBKDF2_ITER, deriveKeysAsync, fromB64, makeRecoveryCode, normalizeRecoveryCode,
  open, randomBytes, seal, toB64,
} from '../lib/crypto.mjs'

const SERVER_DIR = path.resolve(process.cwd(), 'server')
const PLUGIN_SRC = path.resolve(process.cwd(), 'plugins/note-vault')
const VERIFY_PLAIN = 'memopad-vault-v1'
const ITER_RECOVERY = 5000

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-e2e-'))
const DATA = path.join(ROOT, 'data')
const PLUGINS = path.join(ROOT, 'plugins')
fs.mkdirSync(DATA, { recursive: true })
fs.mkdirSync(PLUGINS, { recursive: true })
fs.cpSync(PLUGIN_SRC, path.join(PLUGINS, 'note-vault'), { recursive: true })
fs.rmSync(path.join(PLUGINS, 'note-vault/test'), { recursive: true, force: true })

const PORT = 3400 + Math.floor(Math.random() * 400)
const BASE = `http://127.0.0.1:${PORT}`

async function start() {
  const proc = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      MEMOPAD_DATA: DATA,
      MEMOPAD_PLUGINS: PLUGINS,
      MEMOPAD_PLUGIN_STORE: path.join(ROOT, 'no-store'),
      MEMOPAD_WEB: path.resolve(SERVER_DIR, '../web/dist'),
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  proc.stdout.on('data', (b) => { log += String(b) })
  proc.stderr.on('data', (b) => { log += String(b) })
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return { proc, log: () => log } } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('服务没起来：\n' + log)
}

const json = async (p, init) => {
  const res = await fetch(BASE + p, init)
  const body = await res.json().catch(() => null)
  return { status: res.status, body }
}
const call = async (method, args) => {
  const r = await json('/api/plugins/note-vault/call', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, args }),
  })
  if (!r.body || !r.body.ok) throw new Error(`call ${method} 失败：${r.body && r.body.error}`)
  return r.body.data
}
const patchNote = (id, patch) => json(`/api/notes/${id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(patch),
})

// 与 server.js 的 placeholderHtml() 一致：只有标记，没有文字
const PLACEHOLDER = () => '<p data-vault-note="1"></p>'

async function main() {
  let proc = null
  let s = await start()
  proc = s.proc
  const stop = async () => {
    s.proc.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 700))
    if (!s.proc.killed) s.proc.kill('SIGKILL')
    return s.log()
  }

  // ---- 插件被扫描到、默认可用 ----
  const list = await json('/api/plugins')
  const me = list.body.find((p) => p.id === 'note-vault')
  assert.ok(me, '插件应出现在列表里')
  assert.equal(me.enabled, true)
  assert.equal(me.hasServer, true)
  assert.equal(me.hasUI, true)

  // ---- 未初始化 ----
  let st = await call('status')
  assert.equal(st.inited, false)
  assert.equal(st.count, 0)

  // ---- 模拟前端首次设密码 ----
  const PASSWORD = 'Tram-9Wheat-Otter'
  const saltP = randomBytes(16)
  const saltR = randomBytes(16)
  const dekRaw = randomBytes(64)
  const dekKeys = { enc: dekRaw.slice(0, 32), mac: dekRaw.slice(32, 64) }
  const keysP = await deriveKeysAsync(PASSWORD, saltP, PBKDF2_ITER)
  const wrapP = seal(toB64(dekRaw), keysP)
  const recovery = makeRecoveryCode()
  const keysR = await deriveKeysAsync(normalizeRecoveryCode(recovery), saltR, ITER_RECOVERY)
  const wrapR = seal(toB64(dekRaw), keysR)
  const verify = seal(VERIFY_PLAIN, dekKeys)
  await call('setup', {
    saltP: toB64(saltP), wrapP, saltR: toB64(saltR), wrapR, verify,
    hint: '老地方那个词', iterP: PBKDF2_ITER, iterR: ITER_RECOVERY,
  })
  const dup = await json('/api/plugins/note-vault/call', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'setup', args: { saltP: 'x' } }),
  })
  assert.equal(dup.status, 500, '重复初始化应被拒绝')

  st = await call('status')
  assert.equal(st.inited, true)
  assert.equal(st.hint, '老地方那个词')
  assert.equal(st.cred.iterP, PBKDF2_ITER)
  assert.equal(st.cred.iterR, ITER_RECOVERY)

  // ---- 密码能解开凭据包，错的不能 ----
  const kp = await deriveKeysAsync(PASSWORD, fromB64(st.cred.saltP), st.cred.iterP)
  const dekBack = fromB64(open(st.cred.wrapP, kp))
  assert.equal(dekBack.length, 64)
  assert.equal(toB64(dekBack), toB64(dekRaw), '密码解出的密钥应与原密钥一致')
  const kBad = await deriveKeysAsync('Wrong-Password-1', fromB64(st.cred.saltP), st.cred.iterP)
  assert.throws(() => open(st.cred.wrapP, kBad), /打不开/)
  // 恢复码也能解
  const kr = await deriveKeysAsync(normalizeRecoveryCode(recovery), fromB64(st.cred.saltR), st.cred.iterR)
  assert.equal(toB64(fromB64(open(st.cred.wrapR, kr))), toB64(dekRaw))

  // ---- 建三条便签 ----
  const made = []
  for (const [title, content] of [
    ['银行卡信息', '<p>卡号 6222 **** 1234</p><p>取件码 <b>8891</b></p>'],
    ['某个网址的账号', '<ul><li>用户：me@example.com</li><li>密码：Tr0ub4dor&amp;3</li></ul>'],
    ['普通便签（不该被锁）', '<p>买菜：西红柿、鸡蛋</p>'],
  ]) {
    const r = await json('/api/notes', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, content }),
    })
    assert.equal(r.status, 201)
    made.push(r.body)
  }

  // ---- 候补清单：三条都在，摘要正确 ----
  const cand = await call('candidates')
  assert.equal(cand.length, 3)
  const byId = Object.fromEntries(cand.map((c) => [c.id, c]))
  assert.equal(byId[made[0].id].title, '银行卡信息')
  assert.match(byId[made[0].id].excerpt, /6222/)

  // ---- 取正文并加密上锁（模拟前端 doLockPicked）----
  const ids = [made[0].id, made[1].id]
  const bodies = await call('bodies', { ids })
  assert.equal(Object.keys(bodies).length, 2)
  assert.match(bodies[made[0].id].content, /6222/)

  const seqs = []
  for (const id of ids) {
    const b = bodies[id]
    const p = seal(b.content, dekKeys)
    const t = seal(b.title, dekKeys)
    const res = await call('put', { id, p, t })
    assert.ok(res.seq >= 1)
    assert.ok(res.ph && res.ph.indexOf('data-vault-note') >= 0, 'put 应下发占位串')
    assert.ok(res.ph.indexOf('打开') < 0, '占位里不该再有提示文字')
    seqs.push(res.seq)
    // 先存密文再改便签（插件里的顺序）
    const up = await patchNote(id, {
      title: `🔒 保险箱 ${String(res.seq).padStart(2, '0')}`,
      content: PLACEHOLDER(),
    })
    assert.equal(up.status, 200)
  }
  assert.deepEqual(seqs, [1, 2], '序号应由服务端顺序分配')

  // ---- 被锁的便签：库里已无明文 ----
  const all = await json('/api/notes?limit=50')
  const locked = all.body.find((n) => n.id === made[0].id)
  assert.equal(locked.title, '🔒 保险箱 01')
  assert.ok(locked.content.indexOf('6222') < 0, '正文里不能再有明文')
  // 用户视角：全文搜索再也搜不出这条的内容
  const search = await json('/api/notes?q=6222')
  assert.equal(search.body.length, 0, '搜索不该再搜出已加密的明文')

  // ---- 候补清单只剩没锁的那条 ----
  const cand2 = await call('candidates')
  assert.equal(cand2.length, 1)
  assert.equal(cand2[0].id, made[2].id)

  // ---- 列表与解密 ----
  const items = await call('list')
  assert.equal(items.length, 2)
  assert.deepEqual(items.map((i) => i.seq), [1, 2])
  const item0 = await call('get', { id: made[0].id })
  assert.equal(open(item0.t, dekKeys), '银行卡信息')
  assert.match(open(item0.p, dekKeys), /6222 \*\*\*\* 1234/)
  // 标题是密文，服务端存的东西里不含明文标题
  assert.ok(JSON.stringify(item0.t).indexOf('银行卡') < 0, '标题密文里不该出现明文')

  // ---- 转回明文（先还原便签，再删密文）----
  const title = open(item0.t, dekKeys)
  const html = open(item0.p, dekKeys)
  assert.equal((await patchNote(made[0].id, { title, content: html })).status, 200)
  await call('drop', { id: made[0].id })
  const back = (await json('/api/notes?limit=50')).body.find((n) => n.id === made[0].id)
  assert.equal(back.title, '银行卡信息')
  assert.match(back.content, /6222/)
  assert.equal((await call('list')).length, 1)

  // ---- 重启后凭据与密文都在 ----
  await stop()
  s = await start()
  const st2 = await call('status')
  assert.equal(st2.inited, true)
  assert.equal(st2.count, 1)
  assert.equal(st2.hint, '老地方那个词')
  const kp2 = await deriveKeysAsync(PASSWORD, fromB64(st2.cred.saltP), st2.cred.iterP)
  const dek2 = fromB64(open(st2.cred.wrapP, kp2))
  const keys2 = { enc: dek2.slice(0, 32), mac: dek2.slice(32, 64) }
  assert.equal(open(st2.cred.verify, keys2), VERIFY_PLAIN, '重启后密码仍能自检通过')
  const item1 = await call('get', { id: made[1].id })
  assert.match(open(item1.p, keys2), /Tr0ub4dor/)

  await stop()
  fs.rmSync(ROOT, { recursive: true, force: true })

  console.log('✓ 全部通过')
}

main().catch((err) => {
  console.error('✗ 失败：', err && err.stack ? err.stack : err)
  process.exitCode = 1
}).finally(() => {
  // 测试进程里可能还有没关掉的服务子进程
  setTimeout(() => process.exit(process.exitCode || 0), 300).unref()
})
