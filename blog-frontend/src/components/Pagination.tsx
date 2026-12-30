import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { api } from '../api'

const MAX_PAGE = 2 ** 31 - 1

export function parsePage(raw: string) {
  return /^[1-9]\d*$/.test(raw) && Number(raw) <= MAX_PAGE ? Number(raw) : 1
}

export function usePage() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('page') ?? ''
  const page = parsePage(raw)
  const go = (value: number, replace = false) => {
    const next = new URLSearchParams(params)
    if (value > 1) next.set('page', String(value))
    else next.delete('page')
    setParams(next, { replace })
  }
  return { page, go }
}

export function Pagination({ data }: { data?: { page: number; total_pages: number } | null }) {
  const { go } = usePage()
  if (!data || (data.total_pages <= 1 && data.page <= 1)) return null
  const { page, total_pages } = data
  return <nav aria-label="分页" className="flex items-center justify-center gap-4 text-sm">
    <button className="btn-shoka rounded-full px-4 py-2 disabled:opacity-40" disabled={page <= 1} onClick={() => go(Math.min(page - 1, total_pages))}>上一页</button>
    {page} / {Math.max(1, total_pages)}
    <button className="btn-shoka rounded-full px-4 py-2 disabled:opacity-40" disabled={page >= Math.min(total_pages, MAX_PAGE)} onClick={() => go(page + 1)}>下一页</button>
  </nav>
}

export function ErrorCard({ error }: { error?: string | null }) {
  return error ? <div role="alert" className="koharu-surface rounded-2xl p-5 text-center text-rose-500">{error}</div> : null
}

// The caller memoizes the request by its filters. Never expose results from a different viewer or session.
export function useRequest<T>(request: () => Promise<T>, enabled = true) {
  const { user, loading: authLoading, sessionVersion } = useAuth()
  const viewer = user?.id
  const [revision, reload] = useState(0)
  const reqIdRef = useRef(0)
  const [result, setResult] = useState<{
    request: typeof request
    viewer?: number
    sessionVersion: number
    data?: T
    error?: string
  }>()
  useEffect(() => {
    if (!enabled || authLoading) return
    const id = ++reqIdRef.current
    request().then(data => {
      if (id === reqIdRef.current) setResult({ request, viewer, sessionVersion, data })
    }).catch(err => {
      if (id === reqIdRef.current) {
        setResult({
          request,
          viewer,
          sessionVersion,
          error: err instanceof Error ? err.message : '加载失败',
        })
      }
    })
    return () => { ++reqIdRef.current }
  }, [request, viewer, sessionVersion, revision, enabled, authLoading])
  const current =
    enabled &&
    result?.request === request &&
    result.viewer === viewer &&
    result.sessionVersion === sessionVersion
      ? result
      : null
  return {
    data: current?.data, error: current?.error, loading: enabled && !current,
    refresh: () => reload(n => n + 1),
    update: (fn: (data: T) => T) => setResult(prev =>
      prev?.data && prev.request === request && prev.viewer === viewer && prev.sessionVersion === sessionVersion
        ? { ...prev, data: fn(prev.data) } : prev),
  }
}

export function useOverviewRequest() {
  return useRequest(api.getOverview)
}
