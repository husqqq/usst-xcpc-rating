import { unified, type PluggableList } from 'unified'
import remarkParse from 'remark-parse'
import remarkRehype from 'remark-rehype'
import { visit } from 'unist-util-visit'
import type { Element, Nodes, Root } from 'hast'
import type { Blockquote, Content, Parent, Paragraph, PhrasingContent, Root as MdastRoot, Text } from 'mdast'
import { ImageLightbox } from './ImageLightbox'
import { isValidElement, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { Check, Copy, Maximize2 } from 'lucide-react'
import { resolveAssetUrl } from '../api'
import { copyTextToClipboard } from '../utils/clipboard'
import type { TocHeading } from './HomeSider'
import {
  CollapseBlock,
  InfographicBlock,
  LinkCardBlock,
  MacWindowToolbar,
  MermaidBlock,
  NoteBlock,
  QuizBlock,
  SpoilerSpan,
  TabGroupBlock,
  normalizeNoteVariant,
  sanitizeLinkUrl,
  type NoteVariant,
} from './RichMarkdownBlocks'

/* ==================== Directive Preprocessor & Remark Plugins ==================== */

type DirectivePayload =
  | { kind: 'note'; variant: NoteVariant; title: string }
  | { kind: 'collapse'; variant: NoteVariant; title: string; open: boolean }
  | { kind: 'tabs'; title: string }
  | { kind: 'tab'; title: string }

interface PreprocessedMarkdown {
  markdown: string
  sentinel: string
  payloads: DirectivePayload[]
}

const NOTE_DIRECTIVES = new Set([
  'note',
  'default',
  'primary',
  'info',
  'tip',
  'success',
  'warning',
  'warn',
  'danger',
  'caution',
  'important',
  'error',
])

const VARIANT_TOKENS = new Set([
  'default',
  'primary',
  'info',
  'tip',
  'success',
  'warning',
  'warn',
  'danger',
  'caution',
  'important',
  'error',
])

function parseCollapseHeader(rest: string): { variant: NoteVariant; open: boolean; title: string } {
  const tokens = rest.trim().split(/\s+/).filter(Boolean)
  let variant: NoteVariant = 'default'
  let open = false
  let consumed = 0

  while (consumed < tokens.length && consumed < 2) {
    const lower = tokens[consumed].toLowerCase()
    if (lower === 'open' && !open) {
      open = true
      consumed++
    } else if (VARIANT_TOKENS.has(lower) && variant === 'default') {
      variant = normalizeNoteVariant(lower)
      consumed++
    } else {
      break
    }
  }

  return {
    variant,
    open,
    title: tokens.slice(consumed).join(' '),
  }
}

function parseNoteHeader(directive: string, rest: string): { variant: NoteVariant; title: string } {
  if (directive === 'note') {
    const trimmed = rest.trim()
    if (!trimmed) return { variant: 'default', title: '' }
    const spaceIdx = trimmed.search(/\s/)
    const firstWord = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase()
    if (VARIANT_TOKENS.has(firstWord)) {
      const title = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim()
      return { variant: normalizeNoteVariant(firstWord), title }
    }
    return { variant: 'default', title: trimmed }
  }
  return { variant: normalizeNoteVariant(directive), title: rest.trim() }
}

function safeFenceTicks(body: string): string {
  let maxLen = 3
  const matches = body.match(/`+/g)
  if (matches) {
    for (const m of matches) {
      if (m.length >= maxLen) maxLen = m.length + 1
    }
  }
  return '`'.repeat(maxLen)
}

type OpenFrame =
  | { kind: 'note' | 'collapse' }
  | { kind: 'tabs'; hasOpenTab: boolean }
  | { kind: 'card'; lines: string[] }

export function preprocessDirectives(rawMarkdown: string): PreprocessedMarkdown {
  let sentinel = 'KOHARU_DIR_9F3A'
  let suffix = 0
  while (rawMarkdown.includes(sentinel)) {
    sentinel = `KOHARU_DIR_9F3A_${++suffix}`
  }

  const payloads: DirectivePayload[] = []
  const pushOpen = (payload: DirectivePayload): string => {
    const id = payloads.length
    payloads.push(payload)
    return `\n${sentinel}:OPEN:${id}\n`
  }
  const closeMarker = `\n${sentinel}:CLOSE\n`

  const lines = rawMarkdown.split(/\r?\n/)
  const out: string[] = []
  const stack: OpenFrame[] = []

  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  let inDisplayMath = false

  for (const line of lines) {
    const top = stack[stack.length - 1]

    if (fenceChar !== null) {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`)
      if (closeRe.test(line)) {
        fenceChar = null
        fenceLen = 0
      }
      if (top?.kind === 'card') top.lines.push(line)
      else out.push(line)
      continue
    }

    if (top?.kind === 'card') {
      if (/^\s{0,3}:::\s*$/.test(line)) {
        stack.pop()
        const body = top.lines.join('\n')
        const fence = safeFenceTicks(body)
        out.push(`${fence}koharu-link-card`, body, fence)
      } else {
        top.lines.push(line)
      }
      continue
    }

    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch) {
      const seq = fenceMatch[1]
      const ch = seq[0] as '`' | '~'
      const info = fenceMatch[2]
      if (ch === '~' || !info.includes('`')) {
        fenceChar = ch
        fenceLen = seq.length
        out.push(line)
        continue
      }
    }

    if (/^\s*\$\$\s*$/.test(line)) {
      inDisplayMath = !inDisplayMath
      out.push(line)
      continue
    }

    if (inDisplayMath) {
      out.push(line)
      continue
    }

    if (/^\s{0,3}:::\s*$/.test(line)) {
      if (stack.length > 0) {
        const closed = stack.pop()!
        if (closed.kind === 'tabs' && closed.hasOpenTab) {
          out.push(closeMarker)
        }
        out.push(closeMarker)
        continue
      }
      out.push(line)
      continue
    }

    const openMatch = /^\s{0,3}:::([a-zA-Z0-9_-]+)(?:\s+(.*))?$/.exec(line)
    if (openMatch) {
      const directive = openMatch[1].toLowerCase()
      const rest = (openMatch[2] || '').trim()

      if (directive === 'card' || directive === 'link-card') {
        stack.push({ kind: 'card', lines: [] })
        continue
      }

      if (directive === 'tabs') {
        stack.push({ kind: 'tabs', hasOpenTab: false })
        out.push(pushOpen({ kind: 'tabs', title: rest }))
        continue
      }

      if (directive === 'details' || directive === 'collapse') {
        const parsed = parseCollapseHeader(rest)
        stack.push({ kind: 'collapse' })
        out.push(pushOpen({ kind: 'collapse', ...parsed }))
        continue
      }

      if (NOTE_DIRECTIVES.has(directive)) {
        const parsed = parseNoteHeader(directive, rest)
        stack.push({ kind: 'note' })
        out.push(pushOpen({ kind: 'note', ...parsed }))
        continue
      }
    }

    if (top?.kind === 'tabs') {
      const tabMatch = /^\s{0,3}@tab(?:\s+(.*))?$/.exec(line)
      if (tabMatch) {
        if (top.hasOpenTab) out.push(closeMarker)
        top.hasOpenTab = true
        const title = (tabMatch[1] || 'Tab').trim() || 'Tab'
        out.push(pushOpen({ kind: 'tab', title }))
        continue
      }
      if (!top.hasOpenTab && line.trim() === '') {
        continue
      }
      if (!top.hasOpenTab) {
        top.hasOpenTab = true
        out.push(pushOpen({ kind: 'tab', title: 'Tab' }))
      }
    }

    out.push(line)
  }

  // Auto-close unclosed containers so live editor preview remains valid
  while (stack.length > 0) {
    const unclosed = stack.pop()!
    if (unclosed.kind === 'card') {
      const body = unclosed.lines.join('\n')
      const fence = safeFenceTicks(body)
      out.push(`${fence}koharu-link-card`, body, fence)
    } else {
      if (unclosed.kind === 'tabs' && unclosed.hasOpenTab) {
        out.push(closeMarker)
      }
      out.push(closeMarker)
    }
  }

  return { markdown: out.join('\n'), sentinel, payloads }
}

function makeContainerNode(payload: DirectivePayload): Parent {
  if (payload.kind === 'note') {
    return {
      type: 'koharuContainer',
      data: {
        hName: 'koharu-note',
        hProperties: {
          'data-note-type': payload.variant,
          'data-note-title': payload.title,
        },
      },
      children: [],
    } as unknown as Parent
  }
  if (payload.kind === 'collapse') {
    return {
      type: 'koharuContainer',
      data: {
        hName: 'koharu-collapse',
        hProperties: {
          'data-collapse-type': payload.variant,
          'data-collapse-title': payload.title,
          'data-collapse-open': payload.open ? 'true' : undefined,
        },
      },
      children: [],
    } as unknown as Parent
  }
  if (payload.kind === 'tabs') {
    return {
      type: 'koharuContainer',
      data: {
        hName: 'koharu-tabs',
        hProperties: {
          'data-tabs-title': payload.title,
        },
      },
      children: [],
    } as unknown as Parent
  }
  return {
    type: 'koharuContainer',
    data: {
      hName: 'koharu-tab',
      hProperties: {
        'data-tab-title': payload.title,
      },
    },
    children: [],
  } as unknown as Parent
}

function paragraphSoleText(node: Content): string | null {
  if (node.type !== 'paragraph' || node.children.length !== 1) return null
  const first = node.children[0]
  return first.type === 'text' ? first.value : null
}

function createRemarkContainers(sentinel: string, payloads: DirectivePayload[]) {
  const openPrefix = `${sentinel}:OPEN:`
  const closeExact = `${sentinel}:CLOSE`

  function transformChildren(children: Content[]): Content[] {
    const rootOut: Content[] = []
    const containerStack: Parent[] = []

    const appendNode = (node: Content) => {
      if (containerStack.length > 0) {
        containerStack[containerStack.length - 1].children.push(node as never)
      } else {
        rootOut.push(node)
      }
    }

    for (const child of children) {
      const marker = paragraphSoleText(child)
      if (marker !== null) {
        if (marker.startsWith(openPrefix)) {
          const idx = Number(marker.slice(openPrefix.length).trim())
          const payload = payloads[idx]
          if (payload) {
            const container = makeContainerNode(payload)
            appendNode(container as unknown as Content)
            containerStack.push(container)
            continue
          }
        } else if (marker.trim() === closeExact) {
          if (containerStack.length > 0) {
            containerStack.pop()
            continue
          }
        }
      }

      if ('children' in child && Array.isArray(child.children)) {
        ;(child as Parent).children = transformChildren(child.children as Content[]) as never
      }
      appendNode(child)
    }

    return rootOut
  }

  return () => (tree: MdastRoot) => {
    tree.children = transformChildren(tree.children as Content[]) as typeof tree.children
  }
}

/* ==================== GitHub Blockquote Alerts Plugin ==================== */

const ALERT_DEFAULT_TITLES: Record<string, string> = {
  NOTE: 'Note',
  TIP: 'Tip',
  IMPORTANT: 'Important',
  WARNING: 'Warning',
  CAUTION: 'Caution',
}

function remarkGithubAlerts() {
  return (tree: MdastRoot) => {
    visit(tree, 'blockquote', (node: Blockquote) => {
      const first = node.children[0]
      if (!first || first.type !== 'paragraph' || first.children.length === 0) return

      const firstInline = first.children[0]
      if (firstInline.type !== 'text') return

      const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\n]*))?(?:\r?\n([\s\S]*))?$/i.exec(
        firstInline.value,
      )
      if (!match) return

      const rawType = match[1].toUpperCase()
      const customTitle = (match[2] || '').trim()
      const remainder = match[3]

      if (remainder !== undefined && remainder.length > 0) {
        firstInline.value = remainder
      } else {
        first.children.shift()
        if (first.children[0]?.type === 'break') {
          first.children.shift()
        }
        if (first.children.length === 0) {
          node.children.shift()
        }
      }

      node.data = {
        ...node.data,
        hName: 'koharu-note',
        hProperties: {
          'data-note-type': normalizeNoteVariant(rawType),
          'data-note-title': customTitle || ALERT_DEFAULT_TITLES[rawType] || rawType,
        },
      }
    })
  }
}

/* ==================== Inline Rich Text Plugin (Spoiler & Ruby) ==================== */

const SKIP_INLINE_PARENTS = new Set([
  'code',
  'inlineCode',
  'math',
  'inlineMath',
  'html',
  'definition',
  'linkReference',
  'koharuRuby',
  'koharuRt',
  'koharuRp',
  'koharuSpoiler',
])

function makeRubyNode(base: string, ruby: string): PhrasingContent {
  return {
    type: 'koharuRuby',
    data: { hName: 'ruby' },
    children: [
      { type: 'text', value: base },
      { type: 'koharuRp', data: { hName: 'rp' }, children: [{ type: 'text', value: '(' }] },
      { type: 'koharuRt', data: { hName: 'rt' }, children: [{ type: 'text', value: ruby }] },
      { type: 'koharuRp', data: { hName: 'rp' }, children: [{ type: 'text', value: ')' }] },
    ],
  } as unknown as PhrasingContent
}

function makeSpoilerNode(children: PhrasingContent[]): PhrasingContent {
  return {
    type: 'koharuSpoiler',
    data: { hName: 'koharu-spoiler' },
    children,
  } as unknown as PhrasingContent
}

function transformTextValue(value: string): PhrasingContent[] {
  const tokenRe =
    /\|\|([^\s|\n](?:(?!\|\|)[^\n]*?[^\s|\n])?)\|\||\{([^{}\n]+)\}\(([^()\n]+)\)|\[([^\[\]\n]+)\]\^\(([^()\n]+)\)/g

  const result: PhrasingContent[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenRe.exec(value)) !== null) {
    if (match.index > lastIndex) {
      result.push({ type: 'text', value: value.slice(lastIndex, match.index) })
    }

    if (match[1] !== undefined) {
      result.push(makeSpoilerNode([{ type: 'text', value: match[1] }]))
    } else if (match[2] !== undefined && match[3] !== undefined) {
      result.push(makeRubyNode(match[2], match[3]))
    } else if (match[4] !== undefined && match[5] !== undefined) {
      result.push(makeRubyNode(match[4], match[5]))
    }

    lastIndex = match.index + match[0].length
  }

  if (lastIndex < value.length) {
    result.push({ type: 'text', value: value.slice(lastIndex) })
  }

  return result.length > 0 ? result : [{ type: 'text', value }]
}

/**
 * Supports spoilers spanning inline formatting nodes like `||**bold**||`
 * when an unmatched opening `||` in one text node has a matching closing `||` in a later text sibling.
 */
function mergeCrossNodeSpoilers(children: PhrasingContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = []
  let i = 0

  while (i < children.length) {
    const cur = children[i]
    if (cur.type === 'text') {
      const openIdx = cur.value.lastIndexOf('||')
      if (openIdx !== -1) {
        const afterOpen = cur.value.slice(openIdx + 2)
        // Only treat as cross-node opener if nothing follows `||` in this text node or non-space follows
        if (afterOpen.length === 0 || !/^\s/.test(afterOpen)) {
          let closeChildIdx = -1
          let closeTextIdx = -1
          for (let j = i + 1; j < children.length; j++) {
            const cand = children[j]
            if (cand.type === 'text') {
              const idx = cand.value.indexOf('||')
              if (idx !== -1) {
                const beforeClose = cand.value.slice(0, idx)
                if (beforeClose.length === 0 || !/\s$/.test(beforeClose)) {
                  closeChildIdx = j
                  closeTextIdx = idx
                  break
                }
              }
            }
          }

          if (closeChildIdx !== -1) {
            const beforeOpen = cur.value.slice(0, openIdx)
            if (beforeOpen) out.push({ type: 'text', value: beforeOpen })

            const inner: PhrasingContent[] = []
            if (afterOpen) inner.push({ type: 'text', value: afterOpen })
            for (let k = i + 1; k < closeChildIdx; k++) {
              inner.push(children[k])
            }
            const closeNode = children[closeChildIdx] as Text
            const beforeClose = closeNode.value.slice(0, closeTextIdx)
            if (beforeClose) inner.push({ type: 'text', value: beforeClose })

            out.push(makeSpoilerNode(inner))

            const afterClose = closeNode.value.slice(closeTextIdx + 2)
            if (afterClose) {
              children[closeChildIdx] = { type: 'text', value: afterClose }
              i = closeChildIdx
            } else {
              i = closeChildIdx + 1
            }
            continue
          }
        }
      }
    }
    out.push(cur)
    i++
  }

  return out
}

function remarkRichInline() {
  return (tree: MdastRoot) => {
    visit(tree, node => {
      if (SKIP_INLINE_PARENTS.has(node.type)) return
      if (!('children' in node) || !Array.isArray(node.children)) return

      const nextChildren: Content[] = []
      let changed = false

      for (const child of node.children as Content[]) {
        if (child.type === 'text' && (child.value.includes('||') || child.value.includes('('))) {
          const transformed = transformTextValue(child.value)
          if (transformed.length !== 1 || transformed[0].type !== 'text' || transformed[0].value !== child.value) {
            changed = true
          }
          nextChildren.push(...(transformed as Content[]))
        } else {
          nextChildren.push(child)
        }
      }

      const inlineSafeParent =
        node.type === 'paragraph' ||
        node.type === 'heading' ||
        node.type === 'strong' ||
        node.type === 'emphasis' ||
        node.type === 'delete' ||
        node.type === 'tableCell'

      if (inlineSafeParent) {
        const merged = mergeCrossNodeSpoilers(nextChildren as PhrasingContent[])
        if (changed || merged.length !== nextChildren.length) {
          ;(node as Paragraph).children = merged
        }
      } else if (changed) {
        ;(node as Parent).children = nextChildren as never
      }
    })
  }
}

/* ==================== Heading IDs & TOC Extraction ==================== */

function slugifyHeading(text: string): string {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[`*_~[\]()#]/g, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'section'
  )
}

function headingText(node: Nodes): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') {
    if (node.tagName === 'rt' || node.tagName === 'rp') return ''
    if (node.tagName === 'img') return String(node.properties.alt ?? '')
  }
  return 'children' in node ? node.children.map(headingText).join('') : ''
}

const KOHARU_CONTAINER_TAGS = new Set([
  'koharu-note',
  'koharu-collapse',
  'koharu-tabs',
  'koharu-tab',
])

function isCustomContainerElement(node: Element): boolean {
  if (KOHARU_CONTAINER_TAGS.has(node.tagName)) return true
  const props = node.properties
  if (!props) return false
  return 'dataKoharuContainer' in props || 'data-koharu-container' in props
}

function assignHeadings(tree: Root) {
  const headings: TocHeading[] = []
  const used = new Set<string>()

  function walk(node: Nodes) {
    if (node.type === 'element') {
      if (isCustomContainerElement(node)) {
        return
      }
      if (/^h[1-4]$/.test(node.tagName)) {
        const text = headingText(node).trim()
        const base = 'md-h-' + slugifyHeading(text)
        let id = base
        for (let i = 2; used.has(id); i++) id = base + '-' + i
        used.add(id)
        node.properties.id = id
        headings.push({ id, text: text || base, level: Number(node.tagName[1]) })
        return
      }
    }
    if ('children' in node && Array.isArray(node.children)) {
      for (const child of node.children) {
        walk(child as Nodes)
      }
    }
  }

  walk(tree)
  return headings
}

function rehypeHeadings() {
  return (tree: Root) => {
    assignHeadings(tree)
  }
}

export function extractTocHeadings(markdown: string): TocHeading[] {
  const { markdown: prepared, sentinel, payloads } = preprocessDirectives(markdown)
  const parser = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(createRemarkContainers(sentinel, payloads))
    .use(remarkGithubAlerts)
    .use(remarkRichInline)
    .use(remarkRehype, { allowDangerousHtml: true })

  return assignHeadings(parser.runSync(parser.parse(prepared)))
}

export const extractToc = extractTocHeadings

/* ==================== Code Block & Renderer Component ==================== */

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}

function MacCodeBlock({ language, rawCode, children }: { language: string; rawCode: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [feedback, setFeedback] = useState('')

  const copy = async () => {
    const ok = await copyTextToClipboard(rawCode)
    setFeedback(ok ? '已复制' : '复制失败')
    window.setTimeout(() => setFeedback(''), 1800)
  }

  const openModal = () => {
    setExpanded(true)
    dialog.current?.showModal()
  }

  const closeModal = () => {
    dialog.current?.close()
    setExpanded(false)
  }

  const renderWindow = (isModal: boolean) => (
    <div className="code-block-wrapper m-0">
      <MacWindowToolbar
        language={language || 'text'}
        fullscreen={isModal}
        onFullscreen={isModal ? undefined : openModal}
        onClose={isModal ? closeModal : undefined}
      >
        <button type="button" onClick={copy} className="mac-toolbar-btn">
          {feedback === '已复制' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{feedback || '复制'}</span>
        </button>
        {!isModal && (
          <button type="button" aria-label="全屏代码" title="全屏代码" onClick={openModal} className="mac-toolbar-btn">
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        )}
      </MacWindowToolbar>
      <div className="koharu-code-block m-0 rounded-t-none border-t">
        <pre className={isModal ? 'max-h-[80dvh]' : ''}>{children}</pre>
      </div>
    </div>
  )

  return (
    <>
      <div className="my-5">{renderWindow(false)}</div>
      <dialog
        onClose={() => setExpanded(false)}
        ref={dialog}
        aria-label="全屏代码"
        className="m-auto w-[96vw] max-w-none bg-transparent text-inherit backdrop:bg-black/70 backdrop:backdrop-blur-sm"
      >
        {expanded && renderWindow(true)}
      </dialog>
    </>
  )
}

export function MarkdownRenderer({ content }: { content: string }) {
  const { markdown, sentinel, payloads } = useMemo(() => preprocessDirectives(content), [content])

  const remarkPlugins = useMemo<PluggableList>(
    () => [remarkGfm, remarkMath, createRemarkContainers(sentinel, payloads), remarkGithubAlerts, remarkRichInline],
    [sentinel, payloads],
  )

  const components = useMemo<Components>(() => {
    const customComponents: Components & Record<string, ComponentType<Record<string, unknown>>> = {
      a: ({ href, children }) => {
        const safe = href?.startsWith('#') ? href : sanitizeLinkUrl(href)
        const ext = safe?.startsWith('http://') || safe?.startsWith('https://')
        return (
          <a href={safe} target={ext ? '_blank' : undefined} rel={ext ? 'noopener noreferrer' : undefined}>
            {children}
          </a>
        )
      },
      img: ({ src, alt }) => {
        const resolved = resolveAssetUrl(src) ?? src
        return resolved ? <ImageLightbox src={resolved} alt={alt || ''} loading="lazy" /> : null
      },
      pre: ({ children }) => {
        let lang = 'text'
        let raw = ''
        if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
          const m = /language-([a-zA-Z0-9_+-]+)/.exec(children.props.className || '')
          if (m) lang = m[1].toLowerCase()
          raw = nodeText(children.props.children).replace(/\n$/, '')
        } else {
          raw = nodeText(children)
        }

        if (lang === 'mermaid') {
          return <MermaidBlock code={raw} />
        }
        if (lang === 'infographic') {
          return <InfographicBlock code={raw} />
        }
        if (lang === 'quiz') {
          return <QuizBlock code={raw} />
        }
        if (lang === 'link-card' || lang === 'card' || lang === 'koharu-link-card') {
          return <LinkCardBlock raw={raw} />
        }

        return (
          <MacCodeBlock language={lang} rawCode={raw}>
            {children}
          </MacCodeBlock>
        )
      },
      'koharu-note': (props: { 'data-note-type'?: string; 'data-note-title'?: string; children?: ReactNode }) => (
        <NoteBlock variant={normalizeNoteVariant(props['data-note-type'])} title={props['data-note-title'] || undefined}>
          {props.children}
        </NoteBlock>
      ),
      'koharu-collapse': (props: {
        'data-collapse-type'?: string
        'data-collapse-title'?: string
        'data-collapse-open'?: string
        children?: ReactNode
      }) => (
        <CollapseBlock
          variant={normalizeNoteVariant(props['data-collapse-type'])}
          title={props['data-collapse-title'] || undefined}
          defaultOpen={props['data-collapse-open'] === 'true'}
        >
          {props.children}
        </CollapseBlock>
      ),
      'koharu-tabs': (props: { children?: ReactNode }) => <TabGroupBlock>{props.children}</TabGroupBlock>,
      'koharu-tab': (props: { 'data-tab-title'?: string; children?: ReactNode }) => (
        <div data-tab-title={props['data-tab-title']}>{props.children}</div>
      ),
      'koharu-spoiler': (props: { children?: ReactNode }) => <SpoilerSpan>{props.children}</SpoilerSpan>,
    }

    return customComponents as Components
  }, [])

  return (
    <div className="koharu-prose">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={[rehypeHeadings, rehypeKatex, [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={components}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  )
}
