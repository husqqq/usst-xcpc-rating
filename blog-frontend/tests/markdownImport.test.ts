import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { crc32, deflateRawSync } from 'node:zlib'
import ts from 'typescript'
import fixture from '../../docs/fixtures/markdown-import-cases.json' with { type: 'json' }
import { resolveCliBaseUrl, resolveCliWheelUrl, toolSnippets } from '../src/utils/cliConfig.ts'
import { beginImport, classifyFiles, importBlockedReason } from '../src/utils/editorImport.ts'
import { unpackZip, MAX_ARCHIVE, MAX_ENTRY } from '../src/utils/importZip.ts'
import { parseFrontmatter, rewriteImages, prepareImport } from '../src/utils/markdownImport.ts'
import { createScopedBusyTracker } from '../src/utils/uploadGuard.ts'

const options = {
  base: fixture.apiBase,
  signal: new AbortController().signal,
  upload: async () => ({ url: fixture.uploadUrl }),
}

describe('共享 Markdown 契约', () => {
  assert.equal(fixture.cases.length, 20)
  for (const c of fixture.cases) {
    it(c.name, async () => {
      if (c.error) {
        assert.throws(() => parseFrontmatter(c.input), new RegExp(c.error))
        return
      }
      const { frontmatter, body } = parseFrontmatter(c.input)
      assert.deepEqual(frontmatter, c.frontmatter)
      assert.equal(body, c.body)
      const uploads: string[] = []
      const files = new Map(c.uploads!.map(path => [path, Buffer.from(path)]))
      const result = await rewriteImages(body, String(frontmatter.cover_url ?? frontmatter.cover ?? ''), 'note.md', files, {
        ...options,
        upload: async file => {
          uploads.push(await file.text())
          return options.upload()
        },
      })
      assert.deepEqual(uploads, c.uploads)
      assert.equal(result.contentMd, c.rewritten)
      assert.equal(result.coverUrl || null, c.cover_url)
    })
  }
})

type Entry = {
  name: string
  data?: string | Buffer
  method?: number
  flags?: number
  extra?: Buffer
  size?: number
}

// Construct independent ZIP fixtures with Node's CRC and raw deflater.
function zip(entries: Entry[]) {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const { name, data = '', method = 0, flags = 0, extra = Buffer.alloc(0), size } of entries) {
    const raw = Buffer.from(data)
    const packed = method === 8 ? deflateRawSync(raw) : raw
    const path = Buffer.from(name)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(flags, 6)
    header.writeUInt16LE(method, 8)
    header.writeUInt32LE(crc32(raw), 14)
    header.writeUInt32LE(packed.length, 18)
    header.writeUInt32LE(size ?? raw.length, 22)
    header.writeUInt16LE(path.length, 26)
    header.writeUInt16LE(extra.length, 28)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    header.copy(record, 6, 4)
    record.writeUInt32LE(offset, 42)
    const descriptor = flags & 8 ? Buffer.from(header.subarray(14, 26)) : Buffer.alloc(0)
    if (flags & 8) header.fill(0, 14, 26)
    local.push(header, path, extra, packed, descriptor)
    central.push(record, path, extra)
    offset += header.length + path.length + extra.length + packed.length + descriptor.length
  }
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, dir, end])
}

describe('ZIP v1', () => {
  it('decodes Stored, raw Deflate, bit 3 descriptor and skips directories', async () => {
    const files = await unpackZip(zip([
      { name: '图/' }, { name: '图/一.png', data: 'stored' },
      { name: '笔记.md', method: 8, flags: 0x808, data: '正文' },
    ]))
    assert.equal(files.size, 2)
    assert.equal(Buffer.from(files.get('笔记.md')!).toString(), '正文')
    assert.equal(Buffer.from(files.get('图/一.png')!).toString(), 'stored')
  })

  it('prefers UTF-8 flag, then valid Unicode Path, then raw UTF-8', async () => {
    const extra = Buffer.concat([Buffer.alloc(9), Buffer.from('图.png')])
    extra.writeUInt16LE(0x7075)
    extra.writeUInt16LE(extra.length - 4, 2)
    extra[4] = 1
    extra.writeUInt32LE(crc32('a.png'), 5)
    const path = async (flags: number) => [...(await unpackZip(zip([{ name: 'a.png', extra, flags }]))).keys()][0]
    assert.equal(await path(0x800), 'a.png')
    assert.equal(await path(0), '图.png')
    extra[5] ^= 1
    assert.equal(await path(0), 'a.png')
  })

  it('detects a present constructor rejecting deflate-raw, retaining Stored support', async () => {
    const original = globalThis.DecompressionStream
    const calls: string[] = []
    try {
      globalThis.DecompressionStream = class {
        constructor(format: string) { calls.push(format); throw new Error('unsupported') }
      } as typeof DecompressionStream
      assert.equal((await unpackZip(zip([{ name: 'a' }]))).size, 1)
      await assert.rejects(unpackZip(zip([{ name: 'a', method: 8 }])), /不支持 Deflate/)
      assert.deepEqual(calls, ['deflate-raw'])
    } finally { globalThis.DecompressionStream = original }
  })

  it('rejects broken headers, CRC mismatch, ZIP64 markers, split, encrypted and unsupported entries', async () => {
    const data = zip([{ name: 'a', data: 'abc' }])
    await assert.rejects(unpackZip(data.subarray(0, -1)), /截断/)
    const corrupt = Buffer.from(data)
    corrupt[31] ^= 1
    await assert.rejects(unpackZip(corrupt), /CRC-32/)
    const invalid = Buffer.from(data)
    invalid[0] = 0
    await assert.rejects(unpackZip(invalid), /损坏/)
    const split = Buffer.from(data)
    split.writeUInt16LE(1, split.length - 18)
    await assert.rejects(unpackZip(split), /分卷/)
    data.writeUInt32LE(0xffffffff, data.length - 6)
    await assert.rejects(unpackZip(data), /ZIP64/)
    await assert.rejects(unpackZip(zip([{ name: 'a', extra: Buffer.from([1, 0, 0, 0]) }])), /ZIP64/)
    await assert.rejects(unpackZip(zip([{ name: 'a', flags: 1 }])), /加密/)
    await assert.rejects(unpackZip(zip([{ name: 'a', method: 12 }])), /算法/)
  })

  it('rejects unsafe paths and normalized duplicates', async () => {
    for (const name of ['/a', './C:/a', 'C:\\a', 'dir/../a', '\\\\a', '..\\a']) {
      await assert.rejects(unpackZip(zip([{ name }])), /路径/)
    }
    await assert.rejects(unpackZip(zip([{ name: 'a' }, { name: './a' }])), /重名/)
  })

  it('enforces archive and entry caps and real output budgets despite forged sizes', async () => {
    await assert.rejects(unpackZip(new Uint8Array(MAX_ARCHIVE + 1)), /50 MiB/)
    await assert.rejects(unpackZip(zip(Array.from({ length: 201 }, (_, i) => ({ name: String(i) })))), /200/)
    const bomb = Buffer.alloc(MAX_ENTRY + 1)
    await assert.rejects(unpackZip(zip([{ name: 'a', data: bomb, method: 8, size: 1 }])), /12 MiB/)
    const full = Array.from({ length: 5 }, (_, i) => ({ name: String(i), data: bomb.subarray(1), method: 8 }))
    await assert.rejects(unpackZip(zip([...full, { name: 'extra', data: 'x', method: 8, size: 0 }])), /60 MiB/)
  })
})

const editor = {
  current: {
    title: '旧标题', summary: '历史摘要', coverUrl: '', contentMd: '原文', category: '旧分类', tags: [],
    relatedUrl: '', seriesName: '', visibility: 'team' as const, authorPinned: true, showInPlaza: false, commentsEnabled: false,
  },
  categoryTouched: false, summaryTouched: false, isEdit: true, defaultCategory: '题解',
}

describe('导入与状态隔离', () => {
  it('counts Unicode code points with 54-character estimate, then actual HTML replacement', async () => {
    let uploads = 0
    const run = (n: number, url = fixture.uploadUrl) => rewriteImages(
      '🎉'.repeat(n) + '<img alt="x" src="x.png">', 'x.png', 'a.md', new Map([['x.png', Buffer.of(1)]]),
      { ...options, upload: async () => { uploads++; return { url } } }
    )
    assert.equal(fixture.uploadUrl.length, 54)
    const exact = 200_000 - '![x]()'.length - 54
    await assert.rejects(run(exact + 1), /200,000/)
    assert.equal(uploads, 0)
    const result = await run(exact)
    assert.equal(Array.from(result.contentMd).length, 200000)
    assert.equal(uploads, 1)
    await assert.rejects(run(exact, fixture.uploadUrl + 'x'), /200,000/)
    assert.equal(uploads, 2)
  })

  it('handles same-site HTML, escaped alt, title, external references and invalid crop', async () => {
    const r = await rewriteImages('<img alt="[a]" title="x" src="/blog/api/blogs/images/a"> <img src="https://elsewhere/x">', '', 'n.md', new Map(), options)
    assert.equal(r.contentMd, '![\\[a\\]](/api/blogs/images/a "x") <img src="https://elsewhere/x">')
    await assert.rejects(rewriteImages('', 'cover.png#crop=1,0,1,1', 'n.md', new Map(), options), /越界/)
  })

  it('resolves unique wiki references, shares a relative cover, rejects ambiguity before uploading', async () => {
    const article = { name: 'dir/n.md', data: '---\ncover: img/a.png#crop=0,0,1,1\n---\n![[a.png]] ![x](missing.jpg)' }
    const make = (...entries: Entry[]) => new File([zip([article, { name: 'dir/img/a.png' }, ...entries])], 'n.zip')
    let calls = 0
    const opts = { ...options, upload: async () => { calls++; return { url: fixture.uploadUrl, deduplicated: true } } }
    await assert.rejects(prepareImport(make({ name: 'a.png' }), editor, opts), /重名/)
    await assert.rejects(prepareImport(make({ name: 'b.md' }), editor, opts), /恰好/)
    assert.equal(calls, 0)
    const r = await prepareImport(make(), editor, opts)
    assert.equal(calls, 1)
    assert.equal(r.snapshot.coverUrl, fixture.uploadUrl + '#crop=0,0,1,1')
    assert.deepEqual(r.stats, { uploaded: 0, reused: 2, skipped: 1 })
    assert.deepEqual(r.snapshot, { ...editor.current, coverUrl: r.snapshot.coverUrl, contentMd: '![](' + fixture.uploadUrl + ') ![x](missing.jpg)' })
    assert.equal(r.summaryTouched, false)
  })

  it('applies explicit metadata and safe defaults without changing the input draft', async () => {
    const file = new File(['---\nsummary: null\ncategory: DP\nslug: a\nrelated_contest_slug: b\ncomments_enabled: true\n---\n替换'], 'notes.md')
    const result = await prepareImport(file, { ...editor, isEdit: false }, options)
    assert.equal(result.snapshot.title, 'notes')
    assert.equal(result.snapshot.visibility, 'draft')
    assert.equal(result.snapshot.summary, '')
    assert.equal(result.snapshot.commentsEnabled, true)
    assert.equal(result.summaryTouched && result.categoryTouched, true)
    assert.deepEqual(result.ignored, ['slug', 'related_contest_slug'])
    assert.equal(editor.current.contentMd, '原文')
  })

  it('keeps the previous cover and legacy tags when a standalone article lacks its local image', async () => {
    const file = new File(['---\ncover: missing.png\n---\n正文'], 'notes.md')
    const current = { ...editor.current, coverUrl: 'preset:sky', tags: ['a'.repeat(36)] }
    const result = await prepareImport(file, { ...editor, current }, options)
    assert.equal(result.snapshot.coverUrl, current.coverUrl)
    assert.deepEqual(result.snapshot.tags, current.tags)
    assert.equal(result.stats.skipped, 1)
  })

  it('leaves input untouched if the second image fails', async () => {
    const file = new File([zip([
      { name: 'n.md', data: '---\ntitle: 新标题\n---\n![](a.png) ![](b.png)' },
      { name: 'a.png' }, { name: 'b.png' },
    ])], 'n.zip')
    const original = structuredClone(editor)
    await assert.rejects(prepareImport(file, editor, {
      ...options,
      upload: async file => {
        if (file.name === 'b.png') throw new Error('配额不足')
        return options.upload()
      },
    }), /配额不足/)
    assert.deepEqual(editor, original)
  })

  it('routes only a single article or a pure image batch and blocks every busy state', () => {
    const md = new File([], 'NOTE.MD'), img = new File([], 'a.png')
    assert.equal(classifyFiles([md]), 'article')
    assert.equal(classifyFiles([img, img]), 'images')
    for (const batch of [[md, img], [md, md], [new File([], 'bad.txt')]]) assert.equal(classifyFiles(batch), 'unsupported')
    assert.equal(importBlockedReason(false, false, 0, false, false), '')
    for (let i = 0; i < 5; i++) assert.ok(importBlockedReason(i === 0, i === 1, Number(i === 2), i === 3, i === 4))
  })

  it('cancels during upload, releases immediately and discards late results without unlocking a replacement', async () => {
    const tracker = createScopedBusyTracker<'cover' | 'body' | 'import'>()
    const active = { current: false }, gen = { current: 0 }
    const first = beginImport(tracker, active, gen)
    const pending = Promise.withResolvers<{ url: string }>()
    const started = Promise.withResolvers<void>()
    const file = new File([zip([{ name: 'a.md', data: '![](a.png)' }, { name: 'a.png' }])], 'a.zip')
    const result = prepareImport(file, editor, {
      ...options, signal: first.signal,
      upload: async (_, signal) => { assert.equal(signal, first.signal); started.resolve(); return pending.promise },
    })
    await started.promise
    first.cancel()
    assert.equal(first.signal.aborted, true)
    assert.equal(tracker.totalCount(), 0)
    const second = beginImport(tracker, active, gen)
    pending.resolve({ url: 'late' })
    await assert.rejects(result, { name: 'AbortError' })
    assert.equal(first.finish(), false)
    assert.equal(second.current(), true)
    assert.equal(tracker.count('import'), 1)
    assert.equal(second.finish(), true)
    assert.equal(active.current, false)
    assert.equal(editor.current.contentMd, '原文')
  })
})

it('resolves CLI deployment bases, wheel URL, and keeps secrets opt-in', () => {
  const origin = 'https://example.org'
  assert.equal(resolveCliBaseUrl({ baseUrl: '/' }, origin), origin)
  assert.equal(resolveCliBaseUrl({ baseUrl: '/blog/', apiBase: '' }, origin), fixture.apiBase)
  assert.equal(resolveCliBaseUrl({ baseUrl: '/blog/', apiBase: ' /backend/ ' }, origin), origin + '/backend')
  assert.equal(resolveCliBaseUrl({ apiBase: 'https://api.example.net/v1/' }, origin), 'https://api.example.net/v1')
  assert.equal(
    resolveCliWheelUrl({ baseUrl: '/blog/' }, origin),
    'https://example.org/blog/downloads/usst_blog_cli-0.1.0-py3-none-any.whl',
  )
  assert.equal(
    resolveCliWheelUrl({ baseUrl: '/' }, origin),
    'https://example.org/downloads/usst_blog_cli-0.1.0-py3-none-any.whl',
  )
  const defaults = toolSnippets(fixture.apiBase, undefined, resolveCliWheelUrl({ baseUrl: '/blog/' }, origin))
  assert.equal(JSON.parse(defaults.cli).token, '<YOUR_API_KEY>')
  assert.equal(defaults.typora, 'usst-blog upload')
  assert.ok(defaults.pipInstall.includes('usst_blog_cli-0.1.0-py3-none-any.whl'))
  assert.ok(defaults.uvInstall.includes('usst_blog_cli-0.1.0-py3-none-any.whl'))
  const config = JSON.parse(toolSnippets(origin, 'fake').mcp).mcpServers['usst-blog']
  assert.deepEqual(config.env, { USST_BLOG_URL: origin, USST_BLOG_TOKEN: 'fake' })
})

// Verify the real TSX event boundaries without mounting a DOM or loading Vite.
function nodes(page: string) {
  const file = new URL('../src/pages/' + page + '.tsx', import.meta.url)
  const root = ts.createSourceFile(page + '.tsx', readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const all: ts.Node[] = []
  function visit(node: ts.Node) { all.push(node); node.forEachChild(visit) }
  visit(root)
  return all
}

it('keeps API controls outside profile dirty capture and save branch', () => {
  const all = nodes('PersonalSettingsPage')
  const capture = all.filter(ts.isJsxAttribute).filter(n => n.name.getText() === 'onChangeCapture')
  assert.equal(capture.length, 1)
  assert.match(capture[0].getText(), /dirty.current = true/)
  const profile = capture[0].parent.parent.parent.getText()
  for (const tab of ['theme', 'profile', 'plaza', 'bangumi']) assert.ok(profile.includes("tab === '" + tab + "'"))
  assert.ok(!profile.includes('ApiTokensPanel'))
  const api = all.filter(ts.isJsxSelfClosingElement).find(n => n.tagName.getText() === 'ApiTokensPanel')!
  assert.match(api.getText(), /key=\{sessionVersion\}/)
  assert.ok(ts.isConditionalExpression(api.parent) && api.parent.condition.getText() === "tab === 'api'")
  assert.ok(all.filter(ts.isBinaryExpression).some(n => n.left.getText() === "tab !== 'api'" && n.right.getText().includes('saveAll()')))
})

it('guards portal and editor callbacks, keeps cancellation outside disabled fields and preserves password and conflict state', () => {
  const all = nodes('StudioAndEditorPages')
  for (const name of ['handleSelectFromMediaLibrary', 'insert', 'uploadBodyImage', 'openCoverCropModal']) {
    const fn = all.filter(ts.isVariableDeclaration).find(n => n.name.getText() === name)!
    assert.match(fn.getText(), /if \(importingRef.current\) return/)
    assert.match(fn.getText(), /renderGeneration !== editorMutationGenRef.current/)
  }
  for (const name of ['onPaste', 'onDrop']) {
    const handler = all.filter(ts.isJsxAttribute).find(n => n.name.getText() === name)!
    assert.match(handler.getText(), /if \(importingRef.current\) return/)
  }
  const form = all.filter(ts.isJsxElement).find(n => n.openingElement.tagName.getText() === 'fieldset')!
  assert.match(form.openingElement.getText(), /saving \|\| pendingDraft !== null \|\| importing/)
  assert.ok(!form.getText().includes('取消导入'))
  assert.ok(all.filter(ts.isJsxAttribute).some(n => n.getText() === 'onClick={cancelImport}'))
  const apply = all.filter(ts.isFunctionDeclaration).find(n => n.name?.text === 'applyImport')!
  assert.doesNotMatch(apply.getText(), /set(PostPassword|ClearPassword|StaleDraftNeedsConfirm)\(|(initialPostRef|draftBaseUpdatedAtRef)\.current\s*=/)
})
