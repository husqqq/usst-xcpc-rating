import { isValidElement, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { Check, Copy } from 'lucide-react'
import { resolveAssetUrl } from '../api'
import type { TocHeading } from './HomeSider'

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

export function extractTocHeadings(markdown: string): TocHeading[] {
  const out: TocHeading[] = []
  const counts = new Map<string, number>()
  let inFence = false
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('```') || line.startsWith('~~~')) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line)
    if (!m) continue
    const text = m[2].replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*_~]/g, '').trim()
    if (!text) continue
    const base = slugifyHeading(text)
    const seen = counts.get(base) ?? 0
    counts.set(base, seen + 1)
    out.push({ id: seen === 0 ? base : `${base}-${seen}`, text, level: m[1].length })
  }
  return out
}

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}

function MacCodeBlock({ language, rawCode, children }: { language: string; rawCode: string; children: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore
    }
  }
  return (
    <div className="koharu-code-block">
      <div className="koharu-code-toolbar">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-3 w-3 rounded-full bg-[#ff5f56]" />
            <span className="h-3 w-3 rounded-full bg-[#ffbd2e]" />
            <span className="h-3 w-3 rounded-full bg-[#27c93f]" />
          </div>
          <span className="font-mono text-[11px] font-semibold tracking-wider text-[hsl(var(--muted-foreground))] uppercase">
            {language || 'text'}
          </span>
        </div>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[hsl(var(--muted-foreground))] transition hover:bg-[hsl(var(--primary)/0.12)] hover:text-[hsl(var(--primary))]"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  )
}

export function MarkdownRenderer({ content }: { content: string }) {
  const components = useMemo<Components>(() => {
    const counts = new Map<string, number>()
    const nextId = (children: ReactNode) => {
      const base = slugifyHeading(nodeText(children))
      const seen = counts.get(base) ?? 0
      counts.set(base, seen + 1)
      return seen === 0 ? base : `${base}-${seen}`
    }
    return {
      h1: ({ children }) => <h1 id={nextId(children)}>{children}</h1>,
      h2: ({ children }) => <h2 id={nextId(children)}>{children}</h2>,
      h3: ({ children }) => <h3 id={nextId(children)}>{children}</h3>,
      h4: ({ children }) => <h4 id={nextId(children)}>{children}</h4>,
      a: ({ href, children }) => {
        const safe = href && (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('/') || href.startsWith('#')) ? href : undefined
        const ext = safe?.startsWith('http')
        return (
          <a href={safe} target={ext ? '_blank' : undefined} rel={ext ? 'noopener noreferrer' : undefined}>
            {children}
          </a>
        )
      },
      img: ({ src, alt }) => {
        const resolved = resolveAssetUrl(src)
        return resolved ? <img src={resolved} alt={alt || ''} loading="lazy" /> : null
      },
      pre: ({ children }) => {
        let lang = 'text'
        let raw = ''
        if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
          const m = /language-([a-zA-Z0-9_+-]+)/.exec(children.props.className || '')
          if (m) lang = m[1]
          raw = nodeText(children.props.children).replace(/\n$/, '')
        } else {
          raw = nodeText(children)
        }
        return (
          <MacCodeBlock language={lang} rawCode={raw}>
            {children}
          </MacCodeBlock>
        )
      },
    }
  }, [content])

  return (
    <div className="koharu-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex, [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
