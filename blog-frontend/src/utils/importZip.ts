const MiB = 1024 * 1024
export const MAX_ARCHIVE = 50 * MiB
export const MAX_ENTRY = 12 * MiB
const MAX_TOTAL = 60 * MiB
const broken = 'ZIP 文件头损坏或数据被截断'
const zip64 = '暂不支持 ZIP64，请重新压缩为普通 ZIP'
const split = '不支持分卷 ZIP'
const utf8 = new TextDecoder('utf-8', { fatal: true })

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0)
  return n
})

export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function check(ok: boolean, message = broken): asserts ok {
  if (!ok) throw new Error(message)
}

function decode(bytes: Uint8Array) {
  try { return utf8.decode(bytes) }
  catch { throw new Error('ZIP 文件名无法解码，请使用 UTF-8') }
}

function unicodePath(extra: Uint8Array, raw: Uint8Array) {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.length)
  let name: Uint8Array | undefined
  for (let at = 0; at < extra.length;) {
    check(at + 4 <= extra.length)
    const kind = view.getUint16(at, true)
    const length = view.getUint16(at + 2, true)
    at += 4
    check(kind !== 1, zip64)
    check(at + length <= extra.length)
    if (kind === 0x7075 && length >= 5 && extra[at] === 1 && view.getUint32(at + 1, true) === crc32(raw)) {
      name = extra.subarray(at + 5, at + length)
    }
    at += length
  }
  return name
}

function checkBudget(size: number, total: number) {
  check(size <= MAX_ENTRY, 'ZIP 单条目解压超过 12 MiB')
  check(total + size <= MAX_TOTAL, 'ZIP 总解压量超过 60 MiB')
}

async function inflate(data: Uint8Array, total: number, signal?: AbortSignal) {
  let stream: DecompressionStream
  try { stream = new DecompressionStream('deflate-raw') }
  catch { throw new Error('当前浏览器不支持 Deflate 解压，请升级浏览器或使用仅存储（Stored）的 ZIP') }
  // Bound each compressed input chunk as well. A single large write could
  // queue far more inflated data than the reader's remaining byte budget.
  let offset = 0
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset >= data.length) return controller.close()
      controller.enqueue(new Uint8Array(data.subarray(offset, offset + 4096)))
      offset += 4096
    },
  })
  const reader = input.pipeThrough(stream).getReader()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const chunk = await reader.read().catch(() => { throw new Error('ZIP Deflate 压缩数据损坏或被截断') })
      signal?.throwIfAborted()
      if (chunk.done) break
      size += chunk.value.byteLength
      checkBudget(size, total)
      chunks.push(chunk.value)
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    cancel()
  }
  const output = new Uint8Array(size)
  offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

// Read the central directory first. Bit 3 allows sizes to live in a data
// descriptor after the compressed bytes instead of in the local header.
export async function unpackZip(bytes: Uint8Array, signal?: AbortSignal) {
  signal?.throwIfAborted()
  check(bytes.length <= MAX_ARCHIVE, 'ZIP 归档超过 50 MiB')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  let end = bytes.length - 22
  const min = Math.max(0, end - 65535)
  while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  check(end >= min)
  const count = u16(end + 10)
  const start = u32(end + 16)
  const size = u32(end + 12)
  check(end < 20 || u32(end - 20) !== 0x07064b50, zip64)
  check(![4, 6, 8, 10].some(n => u16(end + n) === 0xffff) && start !== 0xffffffff && size !== 0xffffffff, zip64)
  check(!u16(end + 4) && !u16(end + 6) && count === u16(end + 8), split)
  check(count <= 200, 'ZIP 条目超过 200 个')
  check(start + size === end)

  const files = new Map<string, Uint8Array>()
  const ranges: [number, number][] = []
  let at = start
  let total = 0
  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted()
    check(at + 46 <= end && u32(at) === 0x02014b50)
    const flags = u16(at + 8)
    const method = u16(at + 10)
    const crc = u32(at + 16)
    const packed = u32(at + 20)
    const expected = u32(at + 24)
    const local = u32(at + 42)
    check(![packed, expected, local].includes(0xffffffff) && u16(at + 34) !== 0xffff, zip64)
    check(u16(at + 34) === 0, split)
    check(local + 30 <= start && u32(local) === 0x04034b50)
    check(!((flags | u16(local + 6)) & 0x2041), '不支持加密 ZIP')
    check(method === 0 || method === 8, 'ZIP 压缩算法不支持，请使用 Stored 或 Deflate')
    check(method === u16(local + 8) && flags === u16(local + 6))
    check(u32(local + 18) !== 0xffffffff && u32(local + 22) !== 0xffffffff, zip64)
    const nameEnd = at + 46 + u16(at + 28)
    const extraEnd = nameEnd + u16(at + 30)
    const next = extraEnd + u16(at + 32)
    const localNameEnd = local + 30 + u16(local + 26)
    const dataStart = localNameEnd + u16(local + 28)
    const dataEnd = dataStart + packed
    check(next <= end && dataEnd <= start)
    const raw = bytes.subarray(at + 46, nameEnd)
    check(raw.length === u16(local + 26) && raw.every((b, j) => b === bytes[local + 30 + j]))
    const centralUnicode = unicodePath(bytes.subarray(nameEnd, extraEnd), raw)
    const localUnicode = unicodePath(bytes.subarray(localNameEnd, dataStart), raw)
    const name = decode(flags & 0x800 ? raw : centralUnicode ?? localUnicode ?? raw).replace(/\\/g, '/')
    const parts = name.split('/').filter(p => p && p !== '.')
    const path = parts.join('/')
    const directory = name.endsWith('/') || !!(u32(at + 38) & 16)
    check((!!path || directory) && !name.startsWith('/') && !name.includes('\0') && !/^[a-z]:/i.test(path) && !parts.includes('..'), 'ZIP 包含不安全路径')
    at = next
    let entryEnd = dataEnd
    if (flags & 8) {
      check(dataEnd + 12 <= start)
      const descriptor = dataEnd + (u32(dataEnd) === 0x08074b50 ? 4 : 0)
      entryEnd = descriptor + 12
      check(entryEnd <= start && u32(descriptor + 4) === packed && u32(descriptor + 8) === expected)
      check(u32(descriptor) === crc, 'ZIP CRC-32 校验失败')
    } else {
      check(u32(local + 18) === packed && u32(local + 22) === expected)
      check(u32(local + 14) === crc, 'ZIP CRC-32 校验失败')
    }
    check(!ranges.some(([a, b]) => local < b && entryEnd > a))
    ranges.push([local, entryEnd])
    check(!files.has(path), 'ZIP 中存在重名文件，无法覆盖')
    const data = bytes.subarray(dataStart, dataEnd)
    const output = method === 0 ? data : await inflate(data, total, signal)
    checkBudget(output.length, total)
    total += output.length
    check(output.length === expected && (!directory || !output.length))
    check(crc32(output) === crc, 'ZIP CRC-32 校验失败')
    if (!directory) files.set(path, output)
  }
  check(at === end)
  return files
}
