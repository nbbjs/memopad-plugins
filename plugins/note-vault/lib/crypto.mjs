/**
 * 保险箱插件的密码学底座（纯 JS，零依赖）
 * ------------------------------------------------------------------
 * 为什么不用 WebCrypto：
 *   插件 UI 跑在主页面里，而 MemoPad 通常以 http://<NAS-IP>:3080 打开，
 *   这不是 secure context，浏览器不给 crypto.subtle —— 只有 getRandomValues 能用。
 * 为什么不用 Node 的 crypto：
 *   插件服务端代码跑在 vm.runInNewContext(wrapper, { console }) 里，
 *   require / process / Buffer / crypto 一个都没有（实测 typeof 全是 undefined）。
 * 所以只能自带实现。好在算法全是标准的，能用 node:crypto 逐字节对账（见 test/crypto.test.mjs）。
 *
 * 算法组合（Encrypt-then-MAC，避免 CBC 的填充预言与无认证问题）：
 *   PBKDF2-HMAC-SHA256(secret, salt, PBKDF2_ITER, 64B) → encKey(32) + macKey(32)
 *   （PBKDF2_ITER 现为 30000，见下方常量；2.3.9 前这里写死 120000，与实际不符）
 *   AES-256-CBC(encKey, iv) 加密明文
 *   HMAC-SHA256(macKey, iv || ciphertext) 做认证
 * 解密时先验 MAC 再解密：密码错和密文被改，都落在同一个"打不开"上，不泄露填充信息。
 */

/* ------------------------------------------------------------------ */
/* SHA-256                                                            */
/* ------------------------------------------------------------------ */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0

/** sha256(Uint8Array) → Uint8Array(32) */
export function sha256(data) {
  const len = data.length
  const total = ((len + 9 + 63) >> 6) << 6
  const buf = new Uint8Array(total)
  buf.set(data)
  buf[len] = 0x80
  const dv = new DataView(buf.buffer)
  const bitLen = len * 8
  dv.setUint32(total - 8, Math.floor(bitLen / 0x100000000))
  dv.setUint32(total - 4, bitLen >>> 0)

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19
  const w = new Uint32Array(64)

  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2]
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g; g = f; f = e; e = (d + t1) >>> 0
      d = c; c = b; b = a; a = (t1 + t2) >>> 0
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0
  }

  const out = new Uint8Array(32)
  const odv = new DataView(out.buffer)
  odv.setUint32(0, h0); odv.setUint32(4, h1); odv.setUint32(8, h2); odv.setUint32(12, h3)
  odv.setUint32(16, h4); odv.setUint32(20, h5); odv.setUint32(24, h6); odv.setUint32(28, h7)
  return out
}

/** HMAC-SHA256 */
export function hmacSha256(key, msg) {
  let k = key
  if (k.length > 64) k = sha256(k)
  const pad = new Uint8Array(64)
  pad.set(k)
  const inner = new Uint8Array(64 + msg.length)
  const outer = new Uint8Array(64 + 32)
  for (let i = 0; i < 64; i++) {
    inner[i] = pad[i] ^ 0x36
    outer[i] = pad[i] ^ 0x5c
  }
  inner.set(msg, 64)
  outer.set(sha256(inner), 64)
  return sha256(outer)
}

/** PBKDF2-HMAC-SHA256 */
export function pbkdf2Sha256(pass, salt, iter, dkLen = 32) {
  const out = new Uint8Array(dkLen)
  const blocks = Math.ceil(dkLen / 32)
  const sb = new Uint8Array(salt.length + 4)
  sb.set(salt)
  let off = 0
  for (let b = 1; b <= blocks; b++) {
    sb[salt.length] = (b >>> 24) & 0xff
    sb[salt.length + 1] = (b >>> 16) & 0xff
    sb[salt.length + 2] = (b >>> 8) & 0xff
    sb[salt.length + 3] = b & 0xff
    let u = hmacSha256(pass, sb)
    const t = u.slice()
    for (let i = 1; i < iter; i++) {
      u = hmacSha256(pass, u)
      for (let j = 0; j < 32; j++) t[j] ^= u[j]
    }
    const n = Math.min(32, dkLen - off)
    out.set(t.subarray(0, n), off)
    off += n
  }
  return out
}

/**
 * 分块让出的 PBKDF2：纯 JS 跑 3 万次会连续占用主线程 0.6s 以上，
 * 手机浏览器上表现为"点了没反应、还可能被判成卡死"。每 2000 次让出一帧，
 * 顺便能报进度。
 */
export async function pbkdf2Async(pass, salt, iter, dkLen = 32, onProgress) {
  const out = new Uint8Array(dkLen)
  const blocks = Math.ceil(dkLen / 32)
  const sb = new Uint8Array(salt.length + 4)
  sb.set(salt)
  const CHUNK = 2000
  let off = 0
  for (let b = 1; b <= blocks; b++) {
    sb[salt.length] = (b >>> 24) & 0xff
    sb[salt.length + 1] = (b >>> 16) & 0xff
    sb[salt.length + 2] = (b >>> 8) & 0xff
    sb[salt.length + 3] = b & 0xff
    let u = hmacSha256(pass, sb)
    const t = u.slice()
    let i = 1
    while (i < iter) {
      const end = Math.min(i + CHUNK, iter)
      for (; i < end; i++) {
        u = hmacSha256(pass, u)
        for (let j = 0; j < 32; j++) t[j] ^= u[j]
      }
      if (onProgress) onProgress(Math.min(1, (b - 1 + i / iter) / blocks))
      // 让出主线程，避免界面假死
      await new Promise((r) => setTimeout(r, 0))
    }
    const n = Math.min(32, dkLen - off)
    out.set(t.subarray(0, n), off)
    off += n
  }
  return out
}

/** deriveKeys 的异步版：界面用这个，测试用同步那个（结果完全一样） */
export async function deriveKeysAsync(secret, salt, iter = PBKDF2_ITER, onProgress) {
  const dk = await pbkdf2Async(utf8Encode(secret), salt, iter, 64, onProgress)
  return { enc: dk.slice(0, 32), mac: dk.slice(32, 64) }
}

/* ------------------------------------------------------------------ */
/* AES-256（列主序状态：s[4*col + row]）                                */
/* ------------------------------------------------------------------ */

const SBOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
])

const RSBOX = new Uint8Array([
  0x52,0x09,0x6a,0xd5,0x30,0x36,0xa5,0x38,0xbf,0x40,0xa3,0x9e,0x81,0xf3,0xd7,0xfb,
  0x7c,0xe3,0x39,0x82,0x9b,0x2f,0xff,0x87,0x34,0x8e,0x43,0x44,0xc4,0xde,0xe9,0xcb,
  0x54,0x7b,0x94,0x32,0xa6,0xc2,0x23,0x3d,0xee,0x4c,0x95,0x0b,0x42,0xfa,0xc3,0x4e,
  0x08,0x2e,0xa1,0x66,0x28,0xd9,0x24,0xb2,0x76,0x5b,0xa2,0x49,0x6d,0x8b,0xd1,0x25,
  0x72,0xf8,0xf6,0x64,0x86,0x68,0x98,0x16,0xd4,0xa4,0x5c,0xcc,0x5d,0x65,0xb6,0x92,
  0x6c,0x70,0x48,0x50,0xfd,0xed,0xb9,0xda,0x5e,0x15,0x46,0x57,0xa7,0x8d,0x9d,0x84,
  0x90,0xd8,0xab,0x00,0x8c,0xbc,0xd3,0x0a,0xf7,0xe4,0x58,0x05,0xb8,0xb3,0x45,0x06,
  0xd0,0x2c,0x1e,0x8f,0xca,0x3f,0x0f,0x02,0xc1,0xaf,0xbd,0x03,0x01,0x13,0x8a,0x6b,
  0x3a,0x91,0x11,0x41,0x4f,0x67,0xdc,0xea,0x97,0xf2,0xcf,0xce,0xf0,0xb4,0xe6,0x73,
  0x96,0xac,0x74,0x22,0xe7,0xad,0x35,0x85,0xe2,0xf9,0x37,0xe8,0x1c,0x75,0xdf,0x6e,
  0x47,0xf1,0x1a,0x71,0x1d,0x29,0xc5,0x89,0x6f,0xb7,0x62,0x0e,0xaa,0x18,0xbe,0x1b,
  0xfc,0x56,0x3e,0x4b,0xc6,0xd2,0x79,0x20,0x9a,0xdb,0xc0,0xfe,0x78,0xcd,0x5a,0xf4,
  0x1f,0xdd,0xa8,0x33,0x88,0x07,0xc7,0x31,0xb1,0x12,0x10,0x59,0x27,0x80,0xec,0x5f,
  0x60,0x51,0x7f,0xa9,0x19,0xb5,0x4a,0x0d,0x2d,0xe5,0x7a,0x9f,0x93,0xc9,0x9c,0xef,
  0xa0,0xe0,0x3b,0x4d,0xae,0x2a,0xf5,0xb0,0xc8,0xeb,0xbb,0x3c,0x83,0x53,0x99,0x61,
  0x17,0x2b,0x04,0x7e,0xba,0x77,0xd6,0x26,0xe1,0x69,0x14,0x63,0x55,0x21,0x0c,0x7d,
])

const RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]

const xtime = (a) => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff

function gmul(a, b) {
  let p = 0
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a
    const hi = a & 0x80
    a = (a << 1) & 0xff
    if (hi) a ^= 0x1b
    b >>= 1
  }
  return p
}

/** AES-256 扩展密钥：32 字节主密钥 → 240 字节轮密钥 */
function expandKey(key) {
  const Nk = 8
  const words = 60
  const w = new Uint8Array(words * 4)
  w.set(key)
  let rc = 0
  for (let i = Nk; i < words; i++) {
    const p = (i - 1) * 4
    let t0 = w[p], t1 = w[p + 1], t2 = w[p + 2], t3 = w[p + 3]
    if (i % Nk === 0) {
      const tmp = t0
      t0 = SBOX[t1] ^ RCON[rc++]
      t1 = SBOX[t2]
      t2 = SBOX[t3]
      t3 = SBOX[tmp]
    } else if (i % Nk === 4) {
      t0 = SBOX[t0]; t1 = SBOX[t1]; t2 = SBOX[t2]; t3 = SBOX[t3]
    }
    const q = (i - Nk) * 4
    w[i * 4] = w[q] ^ t0
    w[i * 4 + 1] = w[q + 1] ^ t1
    w[i * 4 + 2] = w[q + 2] ^ t2
    w[i * 4 + 3] = w[q + 3] ^ t3
  }
  return w
}

function addRoundKey(s, w, round) {
  const o = round * 16
  for (let i = 0; i < 16; i++) s[i] ^= w[o + i]
}

function shiftRows(s) {
  let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t
  t = s[2]; s[2] = s[10]; s[10] = t
  t = s[6]; s[6] = s[14]; s[14] = t
  t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t
}

function invShiftRows(s) {
  let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t
  t = s[2]; s[2] = s[10]; s[10] = t
  t = s[6]; s[6] = s[14]; s[14] = t
  t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t
}

function mixColumns(s) {
  for (let c = 0; c < 4; c++) {
    const i = c * 4
    const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3]
    s[i] = xtime(a0) ^ (xtime(a1) ^ a1) ^ a2 ^ a3
    s[i + 1] = a0 ^ xtime(a1) ^ (xtime(a2) ^ a2) ^ a3
    s[i + 2] = a0 ^ a1 ^ xtime(a2) ^ (xtime(a3) ^ a3)
    s[i + 3] = (xtime(a0) ^ a0) ^ a1 ^ a2 ^ xtime(a3)
  }
}

function invMixColumns(s) {
  for (let c = 0; c < 4; c++) {
    const i = c * 4
    const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3]
    s[i] = gmul(a0, 14) ^ gmul(a1, 11) ^ gmul(a2, 13) ^ gmul(a3, 9)
    s[i + 1] = gmul(a0, 9) ^ gmul(a1, 14) ^ gmul(a2, 11) ^ gmul(a3, 13)
    s[i + 2] = gmul(a0, 13) ^ gmul(a1, 9) ^ gmul(a2, 14) ^ gmul(a3, 11)
    s[i + 3] = gmul(a0, 11) ^ gmul(a1, 13) ^ gmul(a2, 9) ^ gmul(a3, 14)
  }
}

function encryptBlock(s, w) {
  addRoundKey(s, w, 0)
  for (let r = 1; r <= 14; r++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]]
    shiftRows(s)
    if (r !== 14) mixColumns(s)
    addRoundKey(s, w, r)
  }
}

function decryptBlock(s, w) {
  addRoundKey(s, w, 14)
  for (let r = 13; r >= 0; r--) {
    invShiftRows(s)
    for (let i = 0; i < 16; i++) s[i] = RSBOX[s[i]]
    addRoundKey(s, w, r)
    if (r !== 0) invMixColumns(s)
  }
}

/** AES-256-CBC 加密（PKCS#7 填充） */
export function aesCbcEncrypt(key, iv, plain) {
  if (key.length !== 32) throw new Error('AES-256 需要 32 字节密钥')
  if (iv.length !== 16) throw new Error('IV 必须是 16 字节')
  const w = expandKey(key)
  const padLen = 16 - (plain.length % 16)
  const buf = new Uint8Array(plain.length + padLen)
  buf.set(plain)
  buf.fill(padLen, plain.length)
  const out = new Uint8Array(buf.length)
  let prev = iv.slice()
  const s = new Uint8Array(16)
  for (let off = 0; off < buf.length; off += 16) {
    for (let i = 0; i < 16; i++) s[i] = buf[off + i] ^ prev[i]
    encryptBlock(s, w)
    out.set(s, off)
    prev = s.slice()
  }
  return out
}

/** AES-256-CBC 解密（校验并去掉 PKCS#7） */
export function aesCbcDecrypt(key, iv, ct) {
  if (key.length !== 32) throw new Error('AES-256 需要 32 字节密钥')
  if (iv.length !== 16) throw new Error('IV 必须是 16 字节')
  if (ct.length === 0 || ct.length % 16 !== 0) throw new Error('密文长度不合法')
  const w = expandKey(key)
  const out = new Uint8Array(ct.length)
  const s = new Uint8Array(16)
  let prev = iv.slice()
  for (let off = 0; off < ct.length; off += 16) {
    for (let i = 0; i < 16; i++) s[i] = ct[off + i]
    const block = s.slice()
    decryptBlock(s, w)
    for (let i = 0; i < 16; i++) out[off + i] = s[i] ^ prev[i]
    prev = block
  }
  const pad = out[out.length - 1]
  if (pad < 1 || pad > 16 || pad > out.length) throw new Error('填充不合法')
  for (let i = out.length - pad; i < out.length; i++) {
    if (out[i] !== pad) throw new Error('填充不合法')
  }
  return out.subarray(0, out.length - pad)
}

/* ------------------------------------------------------------------ */
/* 编码工具                                                            */
/* ------------------------------------------------------------------ */

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function toB64(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1]
    const c = bytes[i + 2]
    out += B64[a >> 2]
    out += B64[((a & 3) << 4) | ((b ?? 0) >> 4)]
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]
    out += c === undefined ? '=' : B64[c & 63]
  }
  return out
}

export function fromB64(s) {
  const clean = String(s).replace(/[^A-Za-z0-9+/]/g, '')
  const len = (clean.length * 3) >> 2
  const out = new Uint8Array(len)
  let p = 0
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64.indexOf(clean[i])
    const c1 = B64.indexOf(clean[i + 1])
    const c2 = B64.indexOf(clean[i + 2])
    const c3 = B64.indexOf(clean[i + 3])
    out[p++] = (c0 << 2) | (c1 >> 4)
    if (p < len && c2 >= 0) out[p++] = ((c1 & 15) << 4) | (c2 >> 2)
    if (p < len && c3 >= 0) out[p++] = ((c2 & 3) << 6) | c3
  }
  return out.subarray(0, p)
}

export function utf8Encode(s) {
  const out = []
  for (let i = 0; i < s.length; i++) {
    const c = s.codePointAt(i)
    if (c > 0xffff) i++
    if (c < 0x80) out.push(c)
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63))
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63))
  }
  return new Uint8Array(out)
}

export function utf8Decode(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i]
    if (b < 0x80) { out += String.fromCharCode(b); i++ }
    else if (b < 0xe0) { out += String.fromCharCode(((b & 31) << 6) | (bytes[i + 1] & 63)); i += 2 }
    else if (b < 0xf0) {
      out += String.fromCharCode(((b & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63)); i += 3
    } else {
      const cp = ((b & 7) << 18) | ((bytes[i + 1] & 63) << 12) | ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63)
      out += String.fromCodePoint(cp); i += 4
    }
  }
  return out
}

export function randomBytes(n) {
  const b = new Uint8Array(n)
  const g = globalThis.crypto
  if (g?.getRandomValues) g.getRandomValues(b)
  else throw new Error('没有可用的随机数源，拒绝生成弱密钥')
  return b
}

/* ------------------------------------------------------------------ */
/* 上层：口令派生、封包、解包                                          */
/* ------------------------------------------------------------------ */

/**
 * PBKDF2 迭代次数。
 * 纯 JS 实现，实测桌面 node：1 万次 231ms、12 万次 2595ms。手机浏览器还要再慢 3~5 倍。
 * 取 30000：桌面约 0.65s、手机约 2~3s，只在"设密码 / 解锁"时跑一次，可以接受。
 * 迭代次数只影响离线爆破成本，所以另一头靠强制密码强度来补（见 ui.js 的 checkStrength）。
 * 这个数字一旦写进密文就必须永远不变，否则老数据解不开。
 */
export const PBKDF2_ITER = 30000




/** 口令 → enc/mac 双密钥 */
export function deriveKeys(secret, salt, iter = PBKDF2_ITER) {
  const dk = pbkdf2Sha256(utf8Encode(secret), salt, iter, 64)
  return { enc: dk.slice(0, 32), mac: dk.slice(32, 64) }
}

/** 加密任意字符串 → 可 JSON 落库的包 */
export function seal(plain, keys) {
  const iv = randomBytes(16)
  const ct = aesCbcEncrypt(keys.enc, iv, utf8Encode(plain))
  const tag = hmacSha256(keys.mac, concat(iv, ct))
  return { v: 1, i: toB64(iv), c: toB64(ct), t: toB64(tag) }
}

/** 解包；密码错 / 密文被改 / 版本不对都会抛同一个错 */
export function open(pack, keys) {
  if (!pack || pack.v !== 1) throw new Error('不认识的密文版本')
  const iv = fromB64(pack.i)
  const ct = fromB64(pack.c)
  const tag = fromB64(pack.t)
  const expect = hmacSha256(keys.mac, concat(iv, ct))
  if (!timingSafeEqual(tag, expect)) throw new Error('打不开：密码不对或密文已损坏')
  return utf8Decode(aesCbcDecrypt(keys.enc, iv, ct))
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/** 恢复码用的易抄字符集：去掉 0O1lI 这些一眼分不清的 */
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/** 恢复码有效字符数 */
const RECOVERY_CODE_LEN = 30

/**
 * 生成恢复码，形如 MPAD-7K3F-9QX2-H4NM-8TRB-2WYC
 * 30 位有效字符，字符表 32 个 → 每位 5 bit，合计 150 bit。
 *
 * 关于"模偏置"：有一版第三方审核报告说字符表是 30 个、`% 30` 会让前 16 个字符多
 * 1/256 概率。实际数一下表是 **32 个**（2-9 共 8，A-H 共 8，J-N 共 5，P-Z 共 11），
 * 而 256 % 32 === 0，取模完全均匀，不存在偏置。曾按误报改成"拒绝采样"（剪掉 >=240），
 * 反而造出真偏置，已回退 —— 别再"修"这一处。
 */
export function makeRecoveryCode() {
  const raw = randomBytes(RECOVERY_CODE_LEN)
  const chars = []
  for (let i = 0; i < RECOVERY_CODE_LEN; i++) chars.push(RECOVERY_ALPHABET[raw[i] % RECOVERY_ALPHABET.length])
  const groups = []
  for (let i = 0; i < 30; i += 5) groups.push(chars.join('').slice(i, i + 5))
  return 'MPAD-' + groups.join('-')
}

/**
 * 比对用户输入的恢复码（容忍小写、空格、缺横线）
 * 2.3.9：长度或字符集不对直接返回空串 —— 调用方会当成"还没填"，
 * 也就不会为一个注定失败的输入跑 5000 轮 PBKDF2（输入 MPADMPAD-... 以前能反复触发）。
 */
export function normalizeRecoveryCode(input) {
  const s = String(input == null ? '' : input).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^MPAD/, '')
  if (s.length !== RECOVERY_CODE_LEN) return ''
  for (const ch of s) if (RECOVERY_ALPHABET.indexOf(ch) < 0) return ''
  return s
}
