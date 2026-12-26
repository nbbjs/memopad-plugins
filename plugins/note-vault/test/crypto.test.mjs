/**
 * 纯 JS 密码学实现的对账测试（跑在 Node 里，用 node:crypto 当标准答案）
 * 运行：node --test plugins/note-vault/test/crypto.test.mjs
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  aesCbcDecrypt, aesCbcEncrypt, deriveKeys, fromB64, hmacSha256, makeRecoveryCode,
  normalizeRecoveryCode, open, pbkdf2Sha256, seal, sha256, toB64, utf8Decode, utf8Encode,
} from '../lib/crypto.mjs'
import nodeCrypto from 'node:crypto'

const hex = (u) => Buffer.from(u).toString('hex')

test('SHA-256 与 node 一致（含 55/56/64/1000 字节边界）', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) {
    const data = nodeCrypto.randomBytes(n)
    assert.equal(hex(sha256(new Uint8Array(data))), nodeCrypto.createHash('sha256').update(data).digest('hex'), `长度 ${n}`)
  }
  assert.equal(hex(sha256(utf8Encode('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('HMAC-SHA256 与 node 一致', () => {
  for (const [klen, mlen] of [[32, 0], [32, 64], [64, 100], [100, 10]]) {
    const key = new Uint8Array(nodeCrypto.randomBytes(klen))
    const msg = new Uint8Array(nodeCrypto.randomBytes(mlen))
    const want = nodeCrypto.createHmac('sha256', key).update(msg).digest('hex')
    assert.equal(hex(hmacSha256(key, msg)), want, `k=${klen} m=${mlen}`)
  }
})

test('PBKDF2-HMAC-SHA256 与 node 一致', () => {
  const pass = utf8Encode('correct horse battery staple')
  const salt = new Uint8Array(nodeCrypto.randomBytes(16))
  const want = nodeCrypto.pbkdf2Sync(pass, salt, 1000, 64, 'sha256')
  assert.equal(hex(pbkdf2Sha256(pass, salt, 1000, 64)), want.toString('hex'))
  // 跨块（dkLen 100 > 32）也要对
  const want2 = nodeCrypto.pbkdf2Sync(pass, salt, 50, 100, 'sha256')
  assert.equal(hex(pbkdf2Sha256(pass, salt, 50, 100)), want2.toString('hex'))
})

test('AES-256-CBC 与 node 逐字节一致（含填充边界）', () => {
  for (const n of [0, 1, 15, 16, 17, 1000, 4097]) {
    const key = new Uint8Array(nodeCrypto.randomBytes(32))
    const iv = new Uint8Array(nodeCrypto.randomBytes(16))
    const plain = new Uint8Array(nodeCrypto.randomBytes(n))
    const c = nodeCrypto.createCipheriv('aes-256-cbc', key, iv)
    const want = Buffer.concat([c.update(plain), c.final()])
    const got = aesCbcEncrypt(key, iv, plain)
    assert.equal(hex(got), want.toString('hex'), `长度 ${n} 加密不一致`)
    assert.equal(hex(aesCbcDecrypt(key, iv, got)), Buffer.from(plain).toString('hex'), `长度 ${n} 解密不一致`)
    // node 加密 → 我们解密
    assert.equal(hex(aesCbcDecrypt(key, iv, new Uint8Array(want))), Buffer.from(plain).toString('hex'), `长度 ${n} 跨实现解密不一致`)
  }
})

test('base64 与 utf8 往返（含中文、emoji、4 字节字符）', () => {
  const s = '中文便签 🔒 emoji 😀 混合 ascii\n第二行\t制表'
  assert.equal(utf8Decode(utf8Encode(s)), s)
  const b = utf8Encode(s)
  assert.equal(hex(fromB64(toB64(b))), hex(b))
  for (const n of [0, 1, 2, 3, 16]) {
    const x = new Uint8Array(nodeCrypto.randomBytes(n))
    assert.equal(hex(fromB64(toB64(x))), Buffer.from(x).toString('hex'), `长度 ${n}`)
  }
})

test('seal/open 往返；错密码与篡改都必须打不开', () => {
  const salt = new Uint8Array(nodeCrypto.randomBytes(16))
  const keys = deriveKeys('我的总密码 passw0rd', salt, 2000)
  const wrong = deriveKeys('我的总密码 passw0rd ', salt, 2000)
  const text = '第一行\n第二行 <b>带 HTML</b> ' + 'x'.repeat(5000)
  const pack = seal(text, keys)
  assert.equal(open(pack, keys), text)
  assert.throws(() => open(pack, wrong), /打不开/)
  const tampered = { ...pack, c: toB64(new Uint8Array(Buffer.from(pack.c, 'base64').map((v, i) => (i === 0 ? v ^ 1 : v)))) }
  assert.throws(() => open(tampered, keys), /打不开/)
  assert.throws(() => open({ ...pack, v: 2 }, keys), /版本/)
})

test('同一明文两次加密的密文不同（IV 随机）', () => {
  const salt = new Uint8Array(nodeCrypto.randomBytes(16))
  const keys = deriveKeys('p', salt, 1000)
  const a = seal('同样的内容', keys)
  const b = seal('同样的内容', keys)
  assert.notEqual(a.c, b.c)
  assert.notEqual(a.i, b.i)
})

test('恢复码格式与归一化', () => {
  const code = makeRecoveryCode()
  assert.match(code, /^MPAD(-[2-9A-HJ-NP-Z]{5}){6}$/)
  const norm = normalizeRecoveryCode(code)
  assert.equal(norm.length, 30)
  assert.equal(normalizeRecoveryCode(code.toLowerCase().replace(/-/g, ' ')), norm)
  // 不同恢复码不能互相打开
  const salt = new Uint8Array(16).fill(7)
  const k1 = deriveKeys(norm, salt, 1000)
  const k2 = deriveKeys(normalizeRecoveryCode(makeRecoveryCode()), salt, 1000)
  const pack = seal('秘密', k1)
  assert.throws(() => open(pack, k2), /打不开/)
})
