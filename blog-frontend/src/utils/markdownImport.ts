import { parseCoverCrop, stripCoverCrop } from './coverCrop.ts'
import { isValidBlogVisibility, type DraftSnapshotCore } from './draftNormalize.ts'
import { MAX_ARCHIVE, MAX_ENTRY, unpackZip } from './importZip.ts'

type Scalar = string | boolean | null
type Frontmatter = Record<string, Scalar | Scalar[]>

function scalar(raw: string): Scalar {
  const value = raw.trim()
  if (/^(null|~|)$/i.test(value)) return null
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true'
  if (/^[&*!]/.test(value)) throw new Error('Frontmatter 不支持锚点、别名或类型标记')
  if (/^['"]/.test(value)) {
    if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'")
    try { return JSON.parse(value) }
    catch { throw new Error('Frontmatter 引号或转义格式错误') }
  }
  if (/^[{\[]|:(?:\s|$)/.test(value)) throw new Error('Frontmatter 不支持嵌套映射或列表')
  if (/^[|>]/.test(value)) throw new Error('Frontmatter 暂不支持多行字段')
  return value
}

// Split inline lists and comments only outside quoted scalars.
function valueOfField(raw: string): Scalar | Scalar[] {
  const list = raw.startsWith('[')
  const values: Scalar[] = []
  let start = list ? 1 : 0
  let quote = ''
  let first = true
  for (let i = start; i < raw.length; i++) {
    const c = raw[i]
    if (quote) {
      if (quote === '"' && c === '\\') i++
      else if (c === "'" && quote === c && raw[i + 1] === c) i++
      else if (c === quote) quote = ''
    } else if (first && /['"]/.test(c)) {
      quote = c
      first = false
    } else if (c === '#' && (!i || /\s/.test(raw[i - 1]))) {
      if (list) break
      return scalar(raw.slice(0, i))
    } else if (list && (c === ',' || c === ']')) {
      const part = raw.slice(start, i)
      if (part.trim()) values.push(scalar(part))
      if (c === ']') {
        if (!/^\s*(#.*)?$/.test(raw.slice(i + 1))) throw new Error('Frontmatter 列表格式错误或嵌套')
        return values
      }
      first = true
      start = i + 1
    } else if (!/\s/.test(c)) first = false
  }
  if (list) throw new Error('Frontmatter 列表未闭合')
  return scalar(raw)
}

export function parseFrontmatter(input: string) {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const frontmatter: Frontmatter = {}
  const open = /^---[ \t]*(?:\n|$)/.exec(text)
  if (!open) return { frontmatter, body: text }
  const rest = text.slice(open[0].length)
  const end = /^---[ \t]*(?:\n|$)/m.exec(rest)
  if (!end) throw new Error('Frontmatter 未闭合')
  let listKey = ''
  for (const line of rest.slice(0, end.index).split('\n')) {
    if (/^\s*(#|$)/.test(line)) continue
    const item = /^\s*-\s+(.*)$/.exec(line)
    if (item && listKey) {
      const list = frontmatter[listKey] ??= []
      if (!Array.isArray(list)) throw new Error('Frontmatter 列表格式错误')
      const value = valueOfField(item[1])
      if (Array.isArray(value)) throw new Error('Frontmatter 不支持嵌套列表')
      list.push(value)
      continue
    }
    const pair = /^([\w-]+):\s*(.*)$/.exec(line)
    if (!pair) throw new Error('Frontmatter 仅支持键值对及简单列表，不支持嵌套')
    const [, key, raw] = pair
    if (key === '__proto__' || Object.hasOwn(frontmatter, key)) throw new Error('Frontmatter 字段无效或重复')
    frontmatter[key] = valueOfField(raw)
    listKey = !raw || raw.startsWith('#') ? key : ''
  }
  return { frontmatter, body: rest.slice(end.index + end[0].length) }
}

function* proseBlocks(text: string) {
  let fence = ''
  let start = 0
  for (const match of text.matchAll(/^.*(?:\n|$)/gm)) {
    const line = match[0]
    const marker = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !line.slice(marker[0].length).trim()) fence = ''
    } else if (marker || /^(?:    | {0,3}\t|\s*$)/.test(line)) {
      if (match.index > start) yield { start, chunk: text.slice(start, match.index) }
      fence = marker?.[1] ?? ''
    } else continue
    start = match.index + line.length
  }
  if (start < text.length && !fence) yield { start, chunk: text.slice(start) }
}

// A code span may cross soft line breaks. Pair runs of exactly equal length.
function* prose(text: string) {
  for (const { start, chunk } of proseBlocks(text)) {
    // Keep only the last occurrence per length, even in large code-heavy notes.
    const last = new Map<number, number>()
    for (const tick of chunk.matchAll(/\x60+/g)) last.set(tick[0].length, tick.index)
    let cursor = 0
    let inside = 0
    for (const tick of chunk.matchAll(/\x60+/g)) {
      const length = tick[0].length
      if (inside === length) {
        cursor = tick.index + length
        inside = 0
      } else if (!inside && last.get(length)! > tick.index && chunk[tick.index - 1] !== '\\') {
        yield { at: start + cursor, part: chunk.slice(cursor, tick.index) }
        inside = length
      }
    }
    yield { at: start + cursor, part: chunk.slice(cursor) }
  }
}

function destination(part: string, start: number) {
  let depth = 1
  let quote = part[start] === '<' ? '>' : ''
  for (let i = start; i < part.length && part[i] !== '\n'; i++) {
    const c = part[i]
    if (c === '\\') i++
    else if (quote) {
      if (c === quote) quote = ''
    } else if (/['"]/.test(c) && /\s/.test(part[i - 1])) quote = c
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) {
      const raw = part.slice(start, i).trim()
      const title = /\s(["'])(.*)\1$/.exec(raw)
      const path = raw.slice(0, title?.index).trim().replace(/^<(.*)>$/, '$1')
      return { end: i + 1, src: path.replace(/\\([() ])/g, '$1'), title: title?.[2] ?? '' }
    }
  }
}

function* images(text: string) {
  for (const { at, part } of prose(text)) {
    const open = /(?<!\\)(?:!\[\[([^\]\n]+)\]\]|!\[((?:\\.|[^\]\\\n])*)\]\(|<img\b(?:[^>"']|"[^"]*"|'[^']*')*>)/gi
    let match
    while ((match = open.exec(part))) {
      let src = '', alt = '', title = ''
      if (match[1]) {
        const [path, label] = match[1].split('|', 2)
        src = path
        alt = label ?? ''
      } else if (match[2] !== undefined) {
        const dest = destination(part, open.lastIndex)
        if (!dest) continue
        open.lastIndex = dest.end
        src = dest.src
        title = dest.title
        alt = match[2]
      } else {
        const attrs = new Map<string, string>()
        for (const a of match[0].matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
          attrs.set(a[1].toLowerCase(), a[2] ?? a[3] ?? a[4])
        }
        src = attrs.get('src') || ''
        alt = (attrs.get('alt') || '').replace(/[\\[\]]/g, '\\$&')
        title = attrs.get('title') || ''
      }
      if (src) yield { start: at + match.index, end: at + open.lastIndex, src, alt, title, wiki: !!match[1] }
    }
  }
}

function localPath(src: string, article: string, shortNames?: Map<string, string | null>) {
  let path: string
  try { path = decodeURIComponent(src).replace(/\\/g, '/') }
  catch { path = src }
  if (shortNames && !path.includes('/')) {
    const match = shortNames.get(path)
    if (match === null) throw new Error('Obsidian 图片重名，请指定完整相对路径：' + path)
    return match
  }
  const parts = article.split('/').slice(0, -1)
  for (const segment of path.split('/')) {
    if (segment === '..') {
      if (!parts.length) return
      parts.pop()
    } else if (segment && segment !== '.') parts.push(segment)
  }
  return parts.join('/')
}

function checkLength(body: string) {
  if (body.length > 400_000 || Array.from(body).length > 200_000) throw new Error('正文超过 200,000 个 Unicode 码点')
}

export interface ImportOptions {
  base: string
  signal: AbortSignal
  upload: (file: File, signal: AbortSignal) => Promise<{ url: string; deduplicated?: boolean }>
  progress?: (done: number, count: number) => void
}

export async function rewriteImages(body: string, cover: string, article: string, files: Map<string, Uint8Array>, options: ImportOptions) {
  const { base, signal, upload, progress } = options
  signal.throwIfAborted()
  const urls = new Map<string, string>()
  const shortNames = new Map<string, string | null>()
  for (const key of files.keys()) {
    const name = key.split('/').pop()!
    shortNames.set(name, shortNames.has(name) ? null : key)
  }
  const stats = { uploaded: 0, reused: 0, skipped: 0 }
  const site = new URL(base)
  const prefix = site.pathname.replace(/\/+$/, '')

  function resolve(src: string, wiki = false) {
    const path = src.trim()
    if (/^(?:https?:\/\/|\/)/i.test(path)) {
      let target: URL
      try { target = new URL(path, site) }
      catch { return }
      if (target.origin !== site.origin || target.search || target.hash) return
      const local = target.pathname.startsWith(prefix + '/api/') ? target.pathname.slice(prefix.length) : target.pathname
      if (/^\/api\/blogs\/images\/[\w-]{1,36}$/.test(local)) return () => local
      return
    }
    if (/^(?:[a-z][\w+.-]*:|#)/i.test(path)) return
    const key = localPath(path, article, wiki ? shortNames : undefined)
    if (!key || !files.has(key) || !/\.(?:png|jpe?g|webp|gif)$/i.test(key)) {
      stats.skipped++
      return
    }
    if (files.get(key)!.length > 10 * 1024 * 1024) throw new Error('图片超过 10 MiB：' + key)
    if (urls.has(key)) stats.reused++
    urls.set(key, '/api/blogs/images/' + '0'.repeat(36))
    return () => urls.get(key)!
  }

  const pieces: (string | (() => string))[] = []
  let cursor = 0
  let estimated = 0
  for (const img of images(body)) {
    const url = resolve(img.src, img.wiki)
    if (!url) continue
    const title = img.title ? ' "' + img.title.replace(/"/g, '\\"') + '"' : ''
    const literal = body.slice(cursor, img.start)
    const opening = '![' + img.alt + ']('
    // Stop accumulating spans as soon as the rewritten prefix alone is too long.
    estimated += literal.length + opening.length + url().length + title.length + 1
    if (estimated > 400_000) throw new Error('正文超过 200,000 个 Unicode 码点')
    pieces.push(literal, opening, url, title + ')')
    cursor = img.end
  }
  pieces.push(body.slice(cursor))
  const render = () => pieces.map(p => typeof p === 'string' ? p : p()).join('')
  if (cover.includes('#crop=') && !parseCoverCrop(cover)) throw new Error('封面 #crop 坐标格式错误或越界')
  const raw = stripCoverCrop(cover)
  const skippedBeforeCover = stats.skipped
  const coverUrl = raw && resolve(raw)
  const missingCover = stats.skipped !== skippedBeforeCover
  checkLength(render())
  let done = 0
  for (const key of urls.keys()) {
    signal.throwIfAborted()
    progress?.(done++, urls.size)
    const file = new File([new Uint8Array(files.get(key)!)], key.split('/').pop()!)
    const res = await upload(file, signal)
    signal.throwIfAborted()
    urls.set(key, res.url)
    if (res.deduplicated) stats.reused++
    else stats.uploaded++
  }
  const contentMd = render()
  checkLength(contentMd)
  return { contentMd, coverUrl: coverUrl ? coverUrl() + cover.slice(raw.length) : cover, missingCover, stats }
}

export interface PreparedImportResult {
  snapshot: DraftSnapshotCore
  summaryTouched: boolean
  categoryTouched: boolean
  ignored: string[]
  stats: { uploaded: number; reused: number; skipped: number }
}

interface EditorContext {
  current: DraftSnapshotCore
  isEdit: boolean
  categoryTouched: boolean
  summaryTouched: boolean
  defaultCategory: string
}

export async function prepareImport(file: File, editor: EditorContext, options: ImportOptions): Promise<PreparedImportResult> {
  const zip = /\.zip$/i.test(file.name)
  if (zip && file.size > MAX_ARCHIVE) throw new Error('ZIP 归档超过 50 MiB')
  if (!zip && file.size > MAX_ENTRY) throw new Error('Markdown 文件超过 12 MiB')
  options.signal.throwIfAborted()
  const bytes = new Uint8Array(await file.arrayBuffer())
  options.signal.throwIfAborted()
  const files = zip ? await unpackZip(bytes, options.signal) : new Map([[file.name, bytes]])
  const articles = [...files.keys()].filter(k => /\.md$/i.test(k) && !/(^|\/)(__MACOSX\/|\._)/.test(k))
  if (articles.length !== 1) throw new Error('请提供一篇 .md 文章，ZIP 中应恰好有一个 .md 文件')
  const article = articles[0]
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(files.get(article)) }
  catch { throw new Error('请将 Markdown 文件保存为 UTF-8 编码') }
  const { body, frontmatter: meta } = parseFrontmatter(text)
  const { current, isEdit, defaultCategory } = editor
  const ignored = new Set(Object.keys(meta))
  function field(key: string, fallback: string, limit: number) {
    if (!ignored.delete(key)) return isEdit ? fallback : ''
    const val = meta[key] ?? ''
    if (typeof val !== 'string' || Array.from(val).length > limit) throw new Error(key + ' 应为不超过 ' + limit + ' 字的文本')
    return val.trim()
  }
  function flag(key: string, fallback: boolean) {
    if (!ignored.delete(key)) return fallback
    const val = meta[key]
    if (typeof val !== 'boolean') throw new Error(key + ' 必须为 true 或 false')
    return val
  }
  const visibility = ignored.delete('visibility') ? meta.visibility : isEdit ? current.visibility : 'draft'
  if (!isValidBlogVisibility(visibility)) throw new Error('visibility 应为 public、team、private 或 draft')
  const explicitTags = ignored.delete('tags')
  const tags = explicitTags ? meta.tags ?? [] : []
  if (!Array.isArray(tags) || !tags.every((s): s is string => typeof s === 'string' && !!s.trim() && Array.from(s).length <= 32) || tags.length > 10) {
    throw new Error('tags 应为最多 10 个文本标签，每个最多 32 字')
  }
  const snapshot: DraftSnapshotCore = {
    title: field('title', current.title, 256) || article.split('/').pop()!.slice(0, -3),
    category: field('category', current.category, 64) || defaultCategory,
    summary: field('summary', current.summary, 600),
    seriesName: field('series_name', current.seriesName, 128),
    relatedUrl: field('related_problem_url', current.relatedUrl, 512),
    tags: !explicitTags && isEdit ? current.tags : [...new Set(tags.map(s => s.trim()))],
    visibility,
    authorPinned: flag('author_pinned', isEdit && current.authorPinned),
    showInPlaza: flag('show_in_plaza', !isEdit || current.showInPlaza),
    commentsEnabled: flag('comments_enabled', !isEdit || current.commentsEnabled),
    contentMd: body,
    coverUrl: field(Object.hasOwn(meta, 'cover_url') ? 'cover_url' : 'cover', current.coverUrl, 512),
  }
  const explicitCover = Object.hasOwn(meta, 'cover_url') || Object.hasOwn(meta, 'cover')
  const result = await rewriteImages(body, explicitCover ? snapshot.coverUrl : '', article, files, options)
  options.signal.throwIfAborted()
  snapshot.contentMd = result.contentMd
  // A relative path is not a valid server cover URL. Keep the previous cover
  // when the archive omits the file, so the article can still be saved.
  if (explicitCover) snapshot.coverUrl = result.missingCover ? current.coverUrl : result.coverUrl
  return {
    snapshot,
    summaryTouched: Object.hasOwn(meta, 'summary') || (isEdit && editor.summaryTouched),
    categoryTouched: Object.hasOwn(meta, 'category') || (isEdit && editor.categoryTouched),
    stats: result.stats,
    ignored: [...ignored],
  }
}
