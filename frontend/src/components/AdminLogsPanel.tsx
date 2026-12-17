import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Download,
  FileText,
  Info,
  RefreshCw,
  Search,
  Terminal,
  X,
} from 'lucide-react'
import { api } from '../api/client'
import type { AdminLogsResponse } from '../types'

interface ParsedLogLine {
  raw: string
  timestamp?: string
  level?: string
  requestId?: string
  actor?: string
  source?: string
  message: string
}

const TEXT_LOG_RE =
  /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:\s+[+-]\d{2}:\d{2})?)\s*\|\s*([A-Z]+)\s*\|\s*([^|]+?)\s*\|\s*(?:([^|]+?)\s*\|\s*)?([A-Za-z0-9_.-]+:\d+)\s*\|\s*(.*)$/

function parseLogLine(raw: string): ParsedLogLine {
  const m = raw.match(TEXT_LOG_RE)
  if (m) {
    return {
      raw,
      timestamp: m[1].trim(),
      level: m[2].trim().toUpperCase(),
      requestId: m[3].trim(),
      actor: m[4]?.trim(),
      source: m[5].trim(),
      message: m[6],
    }
  }
  if (raw.startsWith('{')) {
    try {
      const obj = JSON.parse(raw) as {
        record?: {
          time?: { repr?: string }
          level?: { name?: string }
          extra?: { request_id?: string; actor?: string }
          name?: string
          line?: number
          message?: string
        }
      }
      if (obj.record) {
        return {
          raw,
          timestamp: obj.record.time?.repr,
          level: obj.record.level?.name?.toUpperCase(),
          requestId: obj.record.extra?.request_id ?? '-',
          actor: obj.record.extra?.actor,
          source: obj.record.name ? `${obj.record.name}:${obj.record.line ?? ''}` : undefined,
          message: obj.record.message ?? raw,
        }
      }
    } catch {
      // fall through to raw display
    }
  }
  return { raw, message: raw }
}

const LOG_PATH = '/api/admin/logs'
const TAG_KEY = 'admin.logs.excludeTags'
const HTTP_PATH = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+'([^']+)'/

function uniqueTerms(values: string[]) {
  const terms = new Map<string, string>()
  for (const value of values) {
    for (const part of value.split(/[,，\r\n]/)) {
      const term = part.trim()
      if (term && !terms.has(term.toLowerCase())) terms.set(term.toLowerCase(), term)
    }
  }
  return [...terms.values()]
}

function readTags(): string[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(TAG_KEY) ?? '[]')
    return Array.isArray(saved) ? uniqueTerms(saved) : []
  } catch {
    return []
  }
}

function useDebouncedText(value: string) {
  const [text, setText] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setText(value.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [value])
  return value ? text : ''
}

function levelBadgeCls(level?: string): string {
  switch (level) {
    case 'ERROR':
    case 'CRITICAL':
      return 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/40'
    case 'WARNING':
      return 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
    case 'INFO':
      return 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/30'
    case 'DEBUG':
      return 'bg-slate-500/20 text-slate-300 ring-1 ring-slate-400/30'
    default:
      return 'bg-white/10 text-slate-300'
  }
}

export function AdminLogsPanel({ onError }: { onError: (msg: string) => void }) {
  const [channel, setChannel] = useState<'app' | 'error'>('app')
  const [level, setLevel] = useState<string>('')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedText(search)
  const [hideSelf, setHideSelf] = useState(true)
  const [excludeTags, setExcludeTags] = useState(readTags)
  const [draft, setDraft] = useState('')
  const debouncedDraft = useDebouncedText(draft)
  const exclude = useMemo(
    () => uniqueTerms([...excludeTags, debouncedDraft, hideSelf ? LOG_PATH : '']),
    [excludeTags, debouncedDraft, hideSelf],
  )
  const requestNumber = useRef(0)
  const [limit, setLimit] = useState(200)
  const [newestFirst, setNewestFirst] = useState(true)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<AdminLogsResponse | null>(null)

  useEffect(() => {
    try {
      sessionStorage.setItem(TAG_KEY, JSON.stringify(excludeTags))
    } catch {
      // Keep filtering in memory when storage is disabled.
    }
  }, [excludeTags])

  const addTag = (value: string) => {
    setExcludeTags((tags) => uniqueTerms([...tags, value]))
  }

  const commitDraft = () => {
    addTag(draft)
    setDraft('')
  }

  const loadLogs = useCallback(async () => {
    const current = ++requestNumber.current
    setLoading(true)
    try {
      const res = await api.adminGetLogs({
        channel,
        limit,
        level: level || undefined,
        search: debouncedSearch || undefined,
        exclude,
      })
      if (current === requestNumber.current) setData(res)
    } catch (e) {
      if (current !== requestNumber.current) return
      setData(null)
      onError(e instanceof Error ? e.message : '加载系统日志失败')
    } finally {
      if (current === requestNumber.current) setLoading(false)
    }
  }, [channel, limit, level, debouncedSearch, exclude, onError])

  useEffect(() => {
    void loadLogs()
  }, [loadLogs])

  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      void loadLogs()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [autoRefresh, loadLogs])

  const parsedLines = useMemo(() => {
    const lines = data?.lines ?? []
    const ordered = newestFirst ? [...lines].reverse() : lines
    return ordered.map((raw) => {
      const line = parseLogLine(raw)
      return { ...line, path: line.message.match(HTTP_PATH)?.[1] }
    })
  }, [data?.lines, newestFirst])

  const handleDownload = () => {
    if (!data?.lines.length) return
    const blob = new Blob([data.lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `usst-rating-${channel}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-5">
      {/* Header & Channel Controls */}
      <div className="apple-card space-y-4 p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Terminal className="h-5 w-5 text-[#0071E3]" />
              <h2 className="text-xl font-semibold text-[#1D1D1F]">系统运行与操作日志</h2>
              <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 font-mono text-xs font-medium text-[#6E6E73]">
                Loguru · 只读实时查看
              </span>
            </div>
            <p className="mt-1 text-sm text-[#6E6E73]">
              实时查看接口访问耗时、登录与管理员操作审计、外站同步结果及错误堆栈；点击任意 Request ID 可快速追踪同一次请求的全链路日志
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-black/10 bg-[#FAFAFC] px-3.5 text-sm font-medium text-[#424245]">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="h-4 w-4 accent-[#0071E3]"
              />
              5 秒自动刷新
            </label>
            <button
              type="button"
              onClick={handleDownload}
              disabled={loading || !data?.lines.length || draft.trim() !== debouncedDraft || search.trim() !== debouncedSearch}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 text-sm font-medium text-[#424245] hover:bg-black/[0.04] disabled:opacity-40"
            >
              <Download className="h-4 w-4" />
              导出当前日志
            </button>
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <div className="inline-flex rounded-xl bg-black/[0.06] p-1">
            <button
              type="button"
              onClick={() => setChannel('app')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all ${
                channel === 'app'
                  ? 'bg-white text-[#1D1D1F] shadow-xs'
                  : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              常规日志 (app.log)
            </button>
            <button
              type="button"
              onClick={() => setChannel('error')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-all ${
                channel === 'error'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              错误与告警 (error.log)
            </button>
          </div>

          <select
            aria-label="按日志级别筛选"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            className="h-10 rounded-xl border border-black/[0.08] bg-[#FAFAFC] px-3 text-sm font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
          >
            <option value="">全部级别</option>
            <option value="INFO">仅 INFO</option>
            <option value="WARNING">仅 WARNING</option>
            <option value="ERROR">仅 ERROR</option>
          </select>

          <select
            aria-label="显示条数"
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
            className="h-10 rounded-xl border border-black/[0.08] bg-[#FAFAFC] px-3 text-sm font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
          >
            <option value={100}>最近 100 条</option>
            <option value={200}>最近 200 条</option>
            <option value={500}>最近 500 条</option>
            <option value={1000}>最近 1000 条</option>
          </select>

          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索关键词、接口路径、用户名或 Request ID..."
              className="h-10 w-full rounded-xl border border-black/[0.08] bg-[#FAFAFC] pl-9 pr-8 text-sm text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 text-[#86868B] hover:bg-black/[0.06]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setNewestFirst((v) => !v)}
            className="h-10 rounded-xl border border-black/[0.08] bg-[#FAFAFC] px-3 text-xs font-medium text-[#424245] hover:bg-black/[0.04]"
          >
            {newestFirst ? '最新在前 ↓' : '时间正序 ↑'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-sm text-[#424245]">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={hideSelf} onChange={(e) => setHideSelf(e.target.checked)}
              className="h-4 w-4 accent-[#0071E3]" />
            隐藏日志查询自身 (/api/admin/logs)
          </label>
          <div className="relative min-w-[220px] flex-1">
            <input
              aria-label="排除 / 刷掉（反选）"
              placeholder="排除 / 刷掉（反选）· 多个关键词用逗号分隔"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  commitDraft()
                }
              }}
              className="h-10 w-full rounded-xl border border-black/[0.08] bg-[#FAFAFC] pl-3 pr-8 placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
            {draft && (
              <button type="button" aria-label="清除排除输入" onClick={() => setDraft('')}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-1 hover:bg-black/[0.06]">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button type="button" disabled={!draft.trim()} onClick={commitDraft}
            className="h-10 rounded-xl bg-[#0071E3]/10 px-4 font-medium text-[#0071E3] disabled:opacity-40">
            添加
          </button>
        </div>
        {excludeTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {excludeTags.map((tag) => (
              <button key={tag} type="button" aria-label={`移除排除项 ${tag}`}
                onClick={() => setExcludeTags((tags) => tags.filter((item) => item !== tag))}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-black/[0.05] px-3 py-1.5 text-[#424245] hover:bg-black/10">
                <span className="break-all">{tag}</span><X className="h-3 w-3 shrink-0" />
              </button>
            ))}
            <button type="button" onClick={() => { setExcludeTags([]); setDraft('') }}
              className="text-[#0071E3] hover:underline">清空排除</button>
          </div>
        )}

        {/* Status Meta */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73]">
          <span>
            文件：<strong className="font-mono">{channel === 'error' ? 'error.log' : 'app.log'}</strong>
            {data && (
              <>
                {' · '}
                {data.file_exists
                  ? `共匹配 ${data.total_matched} 行，当前展示 ${data.lines.length} 行`
                  : '日志文件尚未生成'}
              </>
            )}
            {exclude.length > 0 && ` · 排除 ${exclude.length} 项`}
          </span>
          <span className="inline-flex items-center gap-1 text-[#86868B]">
            <Info className="h-3.5 w-3.5" />
            日志仅用于排查与审计（不含密码与 Token），不能直接替代数据库备份回滚
          </span>
        </div>
      </div>

      {/* Console Output */}
      <div className="overflow-hidden rounded-3xl border border-black/15 bg-[#121417] shadow-sm">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3 text-xs text-slate-400">
          <span className="font-mono">
            backend/logs/{channel === 'error' ? 'error.log' : 'app.log'}
          </span>
          <span>{loading ? '读取中...' : `${parsedLines.length} lines`}</span>
        </div>

        <div className="max-h-[620px] overflow-auto p-4 font-mono text-xs leading-relaxed">
          {loading && !data ? (
            <div className="py-12 text-center text-slate-400">正在加载系统日志...</div>
          ) : parsedLines.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              {data?.file_exists === false
                ? '当前日志文件为空或尚未创建'
                : '当前筛选条件下没有匹配的日志记录'}
            </div>
          ) : (
            <div className="space-y-1">
              {parsedLines.map((line, idx) => (
                <div
                  key={`${idx}-${line.raw.slice(0, 24)}`}
                  className="group flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-lg px-2 py-1 hover:bg-white/[0.04]"
                >
                  {line.timestamp && (
                    <span className="shrink-0 text-slate-500 tabular-nums">{line.timestamp}</span>
                  )}
                  {line.level && (
                    <span
                      className={`inline-flex shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${levelBadgeCls(line.level)}`}
                    >
                      {line.level}
                    </span>
                  )}
                  {line.requestId && line.requestId !== '-' && (
                    <button
                      type="button"
                      title="点击按此 Request ID 过滤整条请求链路"
                      onClick={() => setSearch(line.requestId!)}
                      className="shrink-0 rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300 hover:bg-violet-500/35"
                    >
                      {line.requestId}
                    </button>
                  )}
                  {line.actor && line.actor !== '-' && (
                    <button
                      type="button"
                      title="点击按此用户筛选日志"
                      onClick={() => setSearch(line.actor!)}
                      className="max-w-full break-all rounded bg-pink-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-pink-300 hover:bg-pink-500/35"
                    >
                      {line.actor}
                    </button>
                  )}
                  {line.source && (
                    <span className="shrink-0 text-emerald-400/80">{line.source}</span>
                  )}
                  <span className="min-w-0 flex-1 break-all text-slate-100">{line.message}</span>
                  {(line.path || line.source) && (
                    <span className="inline-flex gap-2 text-[11px] text-slate-400 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-40">
                      {line.path && (
                        <button type="button" title={line.path} onClick={() => addTag(line.path!)}
                          className="hover:text-sky-300">刷掉路径</button>
                      )}
                      {line.source && (
                        <button type="button" title={line.source} onClick={() => addTag(line.source!)}
                          className="hover:text-sky-300">刷掉来源</button>
                      )}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
