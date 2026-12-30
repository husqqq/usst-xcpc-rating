import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  HelpCircle,
  Info,
  Lightbulb,
  Maximize2,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react'
import { resolveAssetUrl } from '../api'
import { copyTextToClipboard } from '../utils/clipboard'

export type NoteVariant = 'default' | 'primary' | 'info' | 'success' | 'warning' | 'danger'

/**
 * Strictly validates URLs used in LinkCards and toolbars.
 * Allows only `http://`, `https://`, or site-relative `/` paths (rejecting `//` protocol-relative URLs).
 */
export function sanitizeLinkUrl(raw?: string): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return trimmed
      }
    } catch {
      return undefined
    }
    return undefined
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed
  }
  return undefined
}

function useIsDarkMode(): boolean {
  const [isDark, setIsDark] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  )

  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const update = () => setIsDark(root.classList.contains('dark'))
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  return isDark
}

function useCopyFeedback() {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const copy = async (text: string) => {
    const ok = await copyTextToClipboard(text)
    setCopied(ok)
    if (ok) {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopied(false), 1800)
    }
  }

  return { copied, copy }
}

interface MacWindowToolbarProps {
  language: string
  title?: string
  url?: string
  linkText?: string
  fullscreen?: boolean
  onFullscreen?: () => void
  onClose?: () => void
  children?: ReactNode
}

export function MacWindowToolbar({
  language,
  title,
  url,
  linkText,
  fullscreen = false,
  onFullscreen,
  onClose,
  children,
}: MacWindowToolbarProps) {
  const safeUrl = sanitizeLinkUrl(url)

  return (
    <div className={fullscreen ? 'mac-toolbar mac-toolbar-fullscreen' : 'mac-toolbar'}>
      <div className="mac-toolbar-row">
        <div className="mac-toolbar-left">
          <div className="traffic-lights" aria-hidden={!onClose && !onFullscreen}>
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="bg-[#ff5f56] cursor-pointer border-0 p-0"
                aria-label="关闭全屏"
                title="关闭全屏"
              />
            ) : (
              <span className="bg-[#ff5f56]" />
            )}
            <span className="bg-[#ffbd2e]" />
            {onFullscreen && !fullscreen ? (
              <button
                type="button"
                onClick={onFullscreen}
                className="bg-[#27c93f] cursor-pointer border-0 p-0"
                aria-label="全屏查看"
                title="全屏查看"
              />
            ) : (
              <span className="bg-[#27c93f]" />
            )}
          </div>
          <span className="mac-toolbar-lang" title={language}>
            {language || 'text'}
          </span>
        </div>

        {(children || onClose) && (
          <div className="mac-toolbar-actions">
            {children}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="mac-toolbar-btn"
                aria-label="关闭"
                title="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {(title || safeUrl) && (
        <div className="code-block-title">
          {title && <span>{title}</span>}
          {safeUrl && (
            <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="code-block-title-link">
              {linkText || safeUrl}
            </a>
          )}
        </div>
      )}
    </div>
  )
}

/* ==================== Mermaid Diagram Block ==================== */

let mermaidRenderSeq = 0

export function MermaidBlock({ code }: { code: string }) {
  const isDark = useIsDarkMode()
  const reactId = useId().replace(/:/g, '')
  const { copied, copy } = useCopyFeedback()
  const [showSource, setShowSource] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const [svgHtml, setSvgHtml] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const bindFnRef = useRef<((el: Element) => void) | undefined>(undefined)
  const inlineContainerRef = useRef<HTMLDivElement>(null)
  const modalContainerRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    let cancelled = false
    const renderId = `mermaid-svg-${reactId}-${++mermaidRenderSeq}`

    setLoading(true)
    setErrorMsg(null)

    ;(async () => {
      try {
        const mod = await import('mermaid')
        const mermaid = mod.default
        if (cancelled) return

        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: isDark ? 'dark' : 'default',
        })

        const result = await mermaid.render(renderId, code)
        if (cancelled) return

        bindFnRef.current = result.bindFunctions
        setSvgHtml(result.svg)
        setErrorMsg(null)
      } catch (err) {
        if (cancelled) return
        document.getElementById(`d${renderId}`)?.remove()
        setSvgHtml(null)
        setErrorMsg(err instanceof Error ? err.message : 'Mermaid 渲染失败')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [code, isDark, reactId, retryTick])

  useEffect(() => {
    if (svgHtml && !showSource && inlineContainerRef.current) {
      bindFnRef.current?.(inlineContainerRef.current)
    }
  }, [svgHtml, showSource])

  useEffect(() => {
    if (svgHtml && fullscreen && !showSource && modalContainerRef.current) {
      bindFnRef.current?.(modalContainerRef.current)
    }
  }, [svgHtml, fullscreen, showSource])

  const openFullscreen = () => {
    setFullscreen(true)
    dialogRef.current?.showModal()
  }

  const closeFullscreen = () => {
    dialogRef.current?.close()
    setFullscreen(false)
  }

  const renderToolbar = (inModal: boolean) => (
    <MacWindowToolbar
      language="Mermaid"
      fullscreen={inModal}
      onFullscreen={inModal ? undefined : openFullscreen}
      onClose={inModal ? closeFullscreen : undefined}
    >
      <button
        type="button"
        className="mac-toolbar-btn"
        onClick={() => setShowSource(v => !v)}
        title={showSource ? '查看图表' : '查看源码'}
      >
        {showSource ? <Eye className="h-3.5 w-3.5" /> : <Code2 className="h-3.5 w-3.5" />}
        <span>{showSource ? '图表' : '源码'}</span>
      </button>
      <button type="button" className="mac-toolbar-btn" onClick={() => void copy(code)} title="复制源码">
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
      {!inModal && (
        <button type="button" className="mac-toolbar-btn" onClick={openFullscreen} aria-label="全屏查看" title="全屏查看">
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      )}
    </MacWindowToolbar>
  )

  const renderBody = (inModal: boolean) => {
    if (showSource) {
      return (
        <pre className="mermaid-source">
          <code>{code}</code>
        </pre>
      )
    }

    if (errorMsg) {
      return (
        <div className="mermaid-fallback">
          <div className="mermaid-error">
            <span>Mermaid 图表渲染失败：{errorMsg}</span>
            <button type="button" onClick={() => setRetryTick(t => t + 1)}>
              重新渲染
            </button>
          </div>
          <pre className="mermaid-source border-0">
            <code>{code}</code>
          </pre>
        </div>
      )
    }

    if (loading && !svgHtml) {
      return (
        <pre className="mermaid">
          <div className="mermaid-svg-container text-sm text-[hsl(var(--muted-foreground))]">
            正在加载 Mermaid 图表...
          </div>
        </pre>
      )
    }

    // `svgHtml` is generated exclusively by Mermaid with `securityLevel: 'strict'`.
    return (
      <pre className="mermaid" data-diagram-sized="true">
        <div
          ref={inModal ? modalContainerRef : inlineContainerRef}
          className={inModal ? 'mermaid-svg-container fullscreen' : 'mermaid-svg-container'}
          dangerouslySetInnerHTML={svgHtml ? { __html: svgHtml } : undefined}
        />
      </pre>
    )
  }

  return (
    <>
      <div className="mermaid-wrapper">
        {renderToolbar(false)}
        {renderBody(false)}
      </div>

      <dialog
        ref={dialogRef}
        onClose={() => setFullscreen(false)}
        aria-label="Mermaid 全屏视图"
        className="m-auto w-[96vw] max-w-6xl rounded-xl bg-transparent text-inherit backdrop:bg-black/75 backdrop:backdrop-blur-sm"
      >
        {fullscreen && (
          <div className="mermaid-wrapper m-0 bg-[hsl(var(--card))]">
            {renderToolbar(true)}
            <div className="max-h-[82dvh] overflow-auto">{renderBody(true)}</div>
          </div>
        )}
      </dialog>
    </>
  )
}

/* ==================== Infographic Diagram Block ==================== */

interface InfographicFallbackItem {
  label: string
  value?: string
  desc?: string
}

interface InfographicFallbackData {
  title?: string
  items: InfographicFallbackItem[]
}

function parseInfographicFallback(code: string): InfographicFallbackData | null {
  const trimmed = code.trim()
  if (!trimmed) return null

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      if (obj && typeof obj === 'object' && Array.isArray(obj.items)) {
        const items = obj.items
          .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
          .map(it => ({
            label: String(it.label ?? it.title ?? it.name ?? '').trim(),
            value: it.value !== undefined && it.value !== null ? String(it.value).trim() : undefined,
            desc: it.desc !== undefined && it.desc !== null ? String(it.desc).trim() : undefined,
          }))
          .filter(it => it.label || it.value || it.desc)

        if (items.length > 0) {
          return {
            title: typeof obj.title === 'string' ? obj.title.trim() : undefined,
            items,
          }
        }
      }
    } catch {
      return null
    }
  }

  // Support simple key: value lines when not AntV DSL (`infographic ...`)
  if (!/^infographic\s+/i.test(trimmed)) {
    const lines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    let title: string | undefined
    const items: InfographicFallbackItem[] = []
    for (const line of lines) {
      const m = /^([^:：]+)[:：]\s*(.+)$/.exec(line)
      if (!m) continue
      const key = m[1].trim()
      const val = m[2].trim()
      if (/^(title|标题)$/i.test(key) && !title) {
        title = val
      } else {
        items.push({ label: key, value: val })
      }
    }
    if (items.length > 0) {
      return { title, items }
    }
  }

  return null
}

function InfographicFallbackCard({ data }: { data: InfographicFallbackData }) {
  return (
    <div className="infographic-container">
      <div className="infographic-fallback-card">
        {data.title && <h4 className="infographic-fallback-title">{data.title}</h4>}
        <div className="infographic-fallback-grid">
          {data.items.map((item, idx) => (
            <div key={idx} className="infographic-fallback-item">
              {item.label && <div className="infographic-fallback-item-label">{item.label}</div>}
              {item.value && <div className="infographic-fallback-item-value">{item.value}</div>}
              {item.desc && <div className="infographic-fallback-item-desc">{item.desc}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function InfographicBlock({ code }: { code: string }) {
  const isDark = useIsDarkMode()
  const { copied, copy } = useCopyFeedback()
  const [showSource, setShowSource] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [renderFailed, setRenderFailed] = useState(false)
  const [loading, setLoading] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const modalContainerRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  const fallbackData = useMemo(() => parseInfographicFallback(code), [code])
  // Prefer crisp fallback card immediately for plain JSON `{ title, items }` / `key: value` without AntV template DSL
  const useDirectFallback = Boolean(fallbackData && !/^infographic\s+/i.test(code.trim()) && !/"template"\s*:/.test(code))

  useEffect(() => {
    if (showSource || useDirectFallback) return
    const target = containerRef.current
    if (!target) return

    let cancelled = false
    let instance: { destroy: () => void } | null = null
    setLoading(true)
    setRenderFailed(false)

    ;(async () => {
      try {
        const { Infographic } = await import('@antv/infographic')
        if (cancelled || !containerRef.current) return

        const info = new Infographic({
          container: containerRef.current,
          width: '100%',
          height: '100%',
          theme: isDark ? 'dark' : 'default',
        })
        instance = info

        let hadError = false
        info.on('error', () => {
          hadError = true
          if (!cancelled) setRenderFailed(true)
        })

        info.render(code)
        if (!cancelled && (hadError || !info.rendered)) {
          setRenderFailed(true)
        }
      } catch {
        if (!cancelled) setRenderFailed(true)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      instance?.destroy()
    }
  }, [code, isDark, showSource, useDirectFallback])

  useEffect(() => {
    if (!fullscreen || showSource || useDirectFallback || renderFailed) return
    const target = modalContainerRef.current
    if (!target) return

    let cancelled = false
    let instance: { destroy: () => void } | null = null

    ;(async () => {
      try {
        const { Infographic } = await import('@antv/infographic')
        if (cancelled || !modalContainerRef.current) return
        const info = new Infographic({
          container: modalContainerRef.current,
          width: '100%',
          height: '100%',
          theme: isDark ? 'dark' : 'default',
        })
        instance = info
        info.render(code)
      } catch {
        // Inline view already tracks error state
      }
    })()

    return () => {
      cancelled = true
      instance?.destroy()
    }
  }, [code, fullscreen, isDark, renderFailed, showSource, useDirectFallback])

  const openFullscreen = () => {
    setFullscreen(true)
    dialogRef.current?.showModal()
  }

  const closeFullscreen = () => {
    dialogRef.current?.close()
    setFullscreen(false)
  }

  const renderToolbar = (inModal: boolean) => (
    <MacWindowToolbar
      language="Infographic"
      fullscreen={inModal}
      onFullscreen={inModal ? undefined : openFullscreen}
      onClose={inModal ? closeFullscreen : undefined}
    >
      <button
        type="button"
        className="mac-toolbar-btn"
        onClick={() => setShowSource(v => !v)}
        title={showSource ? '查看信息图' : '查看源码'}
      >
        {showSource ? <Eye className="h-3.5 w-3.5" /> : <Code2 className="h-3.5 w-3.5" />}
        <span>{showSource ? '视图' : '源码'}</span>
      </button>
      <button type="button" className="mac-toolbar-btn" onClick={() => void copy(code)} title="复制源码">
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
      {!inModal && (
        <button type="button" className="mac-toolbar-btn" onClick={openFullscreen} aria-label="全屏查看" title="全屏查看">
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      )}
    </MacWindowToolbar>
  )

  const renderBody = (inModal: boolean) => {
    if (showSource) {
      return (
        <pre className="mermaid-source">
          <code>{code}</code>
        </pre>
      )
    }

    if (useDirectFallback && fallbackData) {
      return <InfographicFallbackCard data={fallbackData} />
    }

    if (renderFailed) {
      if (fallbackData) {
        return <InfographicFallbackCard data={fallbackData} />
      }
      return (
        <div className="mermaid-fallback">
          <div className="mermaid-error">
            <span>Infographic 渲染未能识别该语法，已切换为源码显示。</span>
          </div>
          <pre className="mermaid-source border-0">
            <code>{code}</code>
          </pre>
        </div>
      )
    }

    return (
      <div className={inModal ? 'infographic-svg-container' : 'infographic-container'}>
        {loading && !inModal && (
          <div className="py-8 text-center text-sm text-[hsl(var(--muted-foreground))]">
            正在加载信息图...
          </div>
        )}
        <div ref={inModal ? modalContainerRef : containerRef} className="w-full" />
      </div>
    )
  }

  return (
    <>
      <div className="infographic-wrapper">
        {renderToolbar(false)}
        {renderBody(false)}
      </div>

      <dialog
        ref={dialogRef}
        onClose={() => setFullscreen(false)}
        aria-label="Infographic 全屏视图"
        className="m-auto w-[96vw] max-w-6xl rounded-xl bg-transparent text-inherit backdrop:bg-black/75 backdrop:backdrop-blur-sm"
      >
        {fullscreen && (
          <div className="infographic-wrapper m-0 bg-[hsl(var(--card))]">
            {renderToolbar(true)}
            <div className="max-h-[82dvh] overflow-auto">{renderBody(true)}</div>
          </div>
        )}
      </dialog>
    </>
  )
}

/* ==================== Interactive Quiz Block ==================== */

interface ParsedQuiz {
  question: string
  options: string[]
  answers: number[]
  multiple: boolean
  explanation?: string
}

export function parseQuizCode(raw: string): ParsedQuiz | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed) as {
        question?: unknown
        options?: unknown
        answer?: unknown
        answers?: unknown
        explanation?: unknown
        multiple?: unknown
      }
      if (typeof data.question !== 'string' || !Array.isArray(data.options)) return null
      const options = data.options.map(o => String(o))
      if (options.length === 0) return null

      const rawAns = data.answers ?? data.answer
      let answers: number[] = []
      if (typeof rawAns === 'number' && Number.isInteger(rawAns)) {
        answers = [rawAns]
      } else if (Array.isArray(rawAns)) {
        answers = rawAns.filter((x): x is number => typeof x === 'number' && Number.isInteger(x))
      } else if (typeof rawAns === 'string') {
        const idx = options.findIndex(o => o.trim() === rawAns.trim())
        if (idx >= 0) answers = [idx]
      }
      answers = Array.from(new Set(answers)).filter(i => i >= 0 && i < options.length)

      return {
        question: data.question.trim(),
        options,
        answers,
        multiple: Boolean(data.multiple) || answers.length > 1,
        explanation: typeof data.explanation === 'string' ? data.explanation.trim() : undefined,
      }
    } catch {
      return null
    }
  }

  const lines = trimmed.split(/\r?\n/)
  const questionLines: string[] = []
  const options: string[] = []
  const answers: number[] = []
  const explanationLines: string[] = []

  for (const line of lines) {
    const optMatch = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+)$/.exec(line)
    if (optMatch) {
      const idx = options.length
      options.push(optMatch[2].trim())
      if (optMatch[1].toLowerCase() === 'x') answers.push(idx)
      continue
    }

    const expMatch = /^\s*>\s?(.*)$/.exec(line)
    if (expMatch) {
      explanationLines.push(expMatch[1])
      continue
    }

    if (options.length === 0) {
      const qLine = line.replace(/^\s*(?:Q|题目)[:：]\s*/i, '').trim()
      if (qLine) questionLines.push(qLine)
    }
  }

  if (options.length === 0) return null

  return {
    question: questionLines.join(' ') || '随堂测验',
    options,
    answers,
    multiple: answers.length > 1,
    explanation: explanationLines.join('\n').trim() || undefined,
  }
}

export function QuizBlock({ code }: { code: string }) {
  const quiz = useMemo(() => parseQuizCode(code), [code])
  const [selected, setSelected] = useState<number[]>([])
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    setSelected([])
    setSubmitted(false)
  }, [code])

  if (!quiz) {
    return (
      <div className="note-block note-warning" data-react-enhanced="true">
        <span className="note-icon-mount">
          <AlertTriangle className="h-4 w-4" />
        </span>
        <div className="note-block-title">Quiz 格式未能解析</div>
        <pre className="mermaid-source rounded-md">
          <code>{code}</code>
        </pre>
      </div>
    )
  }

  const toggleOption = (idx: number) => {
    if (submitted) return
    if (quiz.multiple) {
      setSelected(prev => (prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev, idx]))
    } else {
      setSelected([idx])
    }
  }

  const isCorrect =
    submitted &&
    quiz.answers.length > 0 &&
    selected.length === quiz.answers.length &&
    quiz.answers.every(a => selected.includes(a))

  const optionState = (idx: number): 'correct' | 'incorrect' | 'missed' | undefined => {
    if (!submitted) return undefined
    const chosen = selected.includes(idx)
    const right = quiz.answers.includes(idx)
    if (chosen && right) return 'correct'
    if (chosen && !right) return 'incorrect'
    if (!chosen && right) return 'missed'
    return undefined
  }

  return (
    <ul className="quiz-list">
      <li className="quiz quiz-enhanced">
        <div className="quiz-header">
          <span className="quiz-badge">
            <HelpCircle className="h-3.5 w-3.5" />
            {quiz.multiple ? '多选题' : '单选题'}
          </span>
          {submitted && quiz.answers.length > 0 && (
            <span
              className={
                isCorrect
                  ? 'inline-flex items-center gap-1 text-xs font-semibold text-[hsl(var(--shoka-success))]'
                  : 'inline-flex items-center gap-1 text-xs font-semibold text-[hsl(var(--shoka-danger))]'
              }
            >
              {isCorrect ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              {isCorrect ? '回答正确' : '回答有误'}
            </span>
          )}
        </div>

        <div className="quiz-question">{quiz.question}</div>

        <div className="quiz-options" role={quiz.multiple ? 'group' : 'radiogroup'}>
          {quiz.options.map((opt, idx) => {
            const isChosen = selected.includes(idx)
            const state = optionState(idx)
            const letter = String.fromCharCode(65 + idx)
            return (
              <button
                key={idx}
                type="button"
                disabled={submitted}
                data-selected={isChosen ? 'true' : undefined}
                data-state={state}
                className="quiz-option-btn"
                onClick={() => toggleOption(idx)}
              >
                <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[hsl(var(--border))] text-xs font-semibold">
                  {letter}
                </span>
                <span className="flex-1">{opt}</span>
                {state === 'correct' && <Check className="h-4 w-4 shrink-0 text-[hsl(var(--shoka-success))]" />}
                {state === 'incorrect' && <X className="h-4 w-4 shrink-0 text-[hsl(var(--shoka-danger))]" />}
              </button>
            )
          })}
        </div>

        <div className="quiz-actions">
          {!submitted ? (
            <button
              type="button"
              disabled={selected.length === 0}
              className="quiz-submit-btn"
              onClick={() => setSubmitted(true)}
            >
              检查答案
            </button>
          ) : (
            <button
              type="button"
              className="quiz-reset-btn inline-flex items-center gap-1.5"
              onClick={() => {
                setSelected([])
                setSubmitted(false)
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重新作答
            </button>
          )}
        </div>

        {submitted && quiz.explanation && <div className="quiz-explanation">{quiz.explanation}</div>}
      </li>
    </ul>
  )
}

/* ==================== Note / Callout & Collapse Blocks ==================== */

const NOTE_ICONS: Record<NoteVariant, ReactNode> = {
  default: <MessageSquare className="h-[1.05em] w-[1.05em]" />,
  primary: <Lightbulb className="h-[1.05em] w-[1.05em]" />,
  info: <Info className="h-[1.05em] w-[1.05em]" />,
  success: <CheckCircle2 className="h-[1.05em] w-[1.05em]" />,
  warning: <AlertTriangle className="h-[1.05em] w-[1.05em]" />,
  danger: <ShieldAlert className="h-[1.05em] w-[1.05em]" />,
}

export function normalizeNoteVariant(raw?: string): NoteVariant {
  switch ((raw || '').toLowerCase()) {
    case 'primary':
    case 'important':
      return 'primary'
    case 'info':
      return 'info'
    case 'success':
    case 'tip':
      return 'success'
    case 'warning':
    case 'warn':
      return 'warning'
    case 'danger':
    case 'caution':
    case 'error':
      return 'danger'
    default:
      return 'default'
  }
}

export function NoteBlock({
  variant = 'default',
  title,
  children,
}: {
  variant?: NoteVariant
  title?: string
  children?: ReactNode
}) {
  const normalized = normalizeNoteVariant(variant)
  return (
    <div className={`note-block note-${normalized}`} data-react-enhanced="true">
      <span className="note-icon-mount" aria-hidden="true">
        {NOTE_ICONS[normalized]}
      </span>
      {title && <div className="note-block-title">{title}</div>}
      <div className="note-block-body">{children}</div>
    </div>
  )
}

export function CollapseBlock({
  variant = 'default',
  title,
  defaultOpen = false,
  children,
}: {
  variant?: NoteVariant
  title?: string
  defaultOpen?: boolean
  children?: ReactNode
}) {
  const normalized = normalizeNoteVariant(variant)
  const variantClass = normalized === 'default' ? '' : ` collapse-${normalized}`
  return (
    <details className={`collapse-block${variantClass}`} open={defaultOpen || undefined}>
      <summary>{title || '详细信息'}</summary>
      <div className="collapse-content">{children}</div>
    </details>
  )
}

/* ==================== Tab Group Block ==================== */

interface TabItem {
  title: string
  content: ReactNode
}

export function TabGroupBlock({ children }: { children?: ReactNode }) {
  const tabs = useMemo<TabItem[]>(() => {
    const items: TabItem[] = []
    Children.forEach(children, child => {
      if (!isValidElement<{ 'data-tab-title'?: string; title?: string; children?: ReactNode }>(child)) {
        return
      }
      const tabTitle = child.props['data-tab-title'] || child.props.title
      if (tabTitle !== undefined) {
        items.push({ title: String(tabTitle) || 'Tab', content: child.props.children })
      }
    })
    return items
  }, [children])

  const [activeIdx, setActiveIdx] = useState(0)
  const safeIdx = activeIdx < tabs.length ? activeIdx : 0

  if (tabs.length === 0) {
    return <div className="tab-group p-4">{children}</div>
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      setActiveIdx((idx + 1) % tabs.length)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setActiveIdx((idx - 1 + tabs.length) % tabs.length)
    }
  }

  return (
    <div className="tab-group">
      <div className="tab-headers" role="tablist">
        {tabs.map((tab, idx) => (
          <button
            key={idx}
            type="button"
            role="tab"
            aria-selected={safeIdx === idx}
            className="tab-header"
            onClick={() => setActiveIdx(idx)}
            onKeyDown={e => handleKeyDown(e, idx)}
          >
            {tab.title}
          </button>
        ))}
      </div>
      {tabs.map((tab, idx) => (
        <div
          key={idx}
          role="tabpanel"
          hidden={safeIdx !== idx}
          className={safeIdx === idx ? 'tab-panel active' : 'tab-panel'}
        >
          {tab.content}
        </div>
      ))}
    </div>
  )
}

/* ==================== Link Card Block ==================== */

interface ParsedLinkCard {
  title: string
  url?: string
  desc?: string
  icon?: string
}

export function parseLinkCardData(raw: string): ParsedLinkCard {
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      return {
        title: String(obj.title ?? obj.name ?? obj.url ?? '链接卡片').trim(),
        url: typeof obj.url === 'string' ? obj.url.trim() : undefined,
        desc:
          typeof obj.desc === 'string'
            ? obj.desc.trim()
            : typeof obj.description === 'string'
              ? obj.description.trim()
              : undefined,
        icon:
          typeof obj.icon === 'string'
            ? obj.icon.trim()
            : typeof obj.avatar === 'string'
              ? obj.avatar.trim()
              : undefined,
      }
    } catch {
      // Fall through to key-value parser
    }
  }

  const record: Record<string, string> = {}
  for (const line of trimmed.split(/\r?\n/)) {
    const m = /^\s*([a-zA-Z_-]+)\s*[:：]\s*(.+)\s*$/.exec(line)
    if (m) {
      record[m[1].toLowerCase()] = m[2].trim()
    }
  }

  return {
    title: record.title || record.name || record.url || '链接卡片',
    url: record.url || record.href || record.link,
    desc: record.desc || record.description,
    icon: record.icon || record.avatar || record.image,
  }
}

export function LinkCardBlock({ raw }: { raw: string }) {
  const card = useMemo(() => parseLinkCardData(raw), [raw])
  const safeUrl = sanitizeLinkUrl(card.url)
  const resolvedIcon = card.icon ? resolveAssetUrl(card.icon) ?? card.icon : undefined
  const safeIcon = sanitizeLinkUrl(resolvedIcon)
  const [iconFailed, setIconFailed] = useState(false)

  const content = (
    <>
      <div className="link-card-icon">
        {safeIcon && !iconFailed ? (
          <img
            src={safeIcon}
            alt=""
            className="h-full w-full rounded-[0.6rem] object-cover m-0 shadow-none"
            loading="lazy"
            onError={() => setIconFailed(true)}
          />
        ) : (
          <Globe className="h-5 w-5" />
        )}
      </div>
      <div className="link-card-body">
        <div className="link-card-title">{card.title}</div>
        {card.desc && <div className="link-card-desc">{card.desc}</div>}
        {safeUrl && <div className="link-card-url">{safeUrl}</div>}
      </div>
      {safeUrl && <ExternalLink className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" />}
    </>
  )

  if (!safeUrl) {
    return <div className="link-card">{content}</div>
  }

  const external = safeUrl.startsWith('http://') || safeUrl.startsWith('https://')
  return (
    <a
      href={safeUrl}
      className="link-card"
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
    >
      {content}
    </a>
  )
}

/* ==================== Spoiler Inline Component ==================== */

export function SpoilerSpan({ children }: { children?: ReactNode }) {
  const [revealed, setRevealed] = useState(false)

  const toggle = () => setRevealed(v => !v)

  return (
    <span
      className="spoiler"
      data-revealed={revealed ? 'true' : undefined}
      tabIndex={0}
      role="button"
      aria-pressed={revealed}
      title={revealed ? '点击隐藏' : '点击或悬停查看隐藏内容'}
      onClick={toggle}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          toggle()
        }
      }}
    >
      {children}
    </span>
  )
}
