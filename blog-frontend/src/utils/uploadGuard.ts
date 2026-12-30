export interface OperationHandle<Ctx = unknown> {
  readonly opSeq: number
  readonly sessionVersion: number
  readonly token: string | null
  readonly context: Ctx
}

export interface OperationGuard<Ctx = unknown> {
  begin: (sessionVersion: number, token: string | null, context?: Ctx) => OperationHandle<Ctx>
  invalidate: () => number
  finish: (handle: OperationHandle<Ctx>) => void
  isCurrent: (
    handle: OperationHandle<Ctx>,
    currentSessionVersion: number,
    currentToken?: string | null,
    mounted?: boolean
  ) => boolean
  currentSeq: () => number
  activeCount: () => number
  isBusy: () => boolean
}

export function createOperationGuard<Ctx = unknown>(): OperationGuard<Ctx> {
  let seq = 0
  const activeOps = new Set<number>()

  return {
    begin(sessionVersion: number, token: string | null, context?: Ctx): OperationHandle<Ctx> {
      const opSeq = ++seq
      activeOps.add(opSeq)
      return {
        opSeq,
        sessionVersion,
        token,
        context: context as Ctx,
      }
    },

    invalidate(): number {
      return ++seq
    },

    finish(handle: OperationHandle<Ctx>): void {
      activeOps.delete(handle.opSeq)
    },

    isCurrent(
      handle: OperationHandle<Ctx>,
      currentSessionVersion: number,
      currentToken?: string | null,
      mounted = true
    ): boolean {
      if (!mounted) return false
      if (handle.opSeq !== seq) return false
      if (handle.sessionVersion !== currentSessionVersion) return false
      if (currentToken !== undefined && handle.token !== currentToken) return false
      return true
    },

    currentSeq(): number {
      return seq
    },

    activeCount(): number {
      return activeOps.size
    },

    isBusy(): boolean {
      return activeOps.size > 0
    },
  }
}

export interface ScopedBusyTracker<K = string> {
  start: (scope: K) => () => void
  count: (scope: K) => number
  isBusy: (scope: K) => boolean
  totalCount: () => number
}

export function createScopedBusyTracker<K = string>(): ScopedBusyTracker<K> {
  let nextHandleId = 0
  const scopeHandles = new Map<K, Set<number>>()

  return {
    start(scope: K): () => void {
      const id = ++nextHandleId
      let set = scopeHandles.get(scope)
      if (!set) {
        set = new Set<number>()
        scopeHandles.set(scope, set)
      }
      set.add(id)

      let released = false
      return () => {
        if (released) return
        released = true
        const target = scopeHandles.get(scope)
        if (!target) return
        target.delete(id)
        if (target.size === 0) {
          scopeHandles.delete(scope)
        }
      }
    },

    count(scope: K): number {
      return scopeHandles.get(scope)?.size ?? 0
    },

    isBusy(scope: K): boolean {
      return (scopeHandles.get(scope)?.size ?? 0) > 0
    },

    totalCount(): number {
      let total = 0
      for (const set of scopeHandles.values()) {
        total += set.size
      }
      return total
    },
  }
}

export type UploadErrorKind =
  | 'size_limit'
  | 'quota_exceeded'
  | 'session_mismatch'
  | 'auth_required'
  | 'unknown'

export function classifyUploadError(err: unknown): { kind: UploadErrorKind; message: string } {
  const status = (err as { status?: number } | null)?.status
  const code = (err as { code?: string } | null)?.code
  const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '上传失败'
  const lower = rawMessage.toLowerCase()

  if (code === 'SESSION_MISMATCH' || code === 'SESSION_SYNCING' || status === 409) {
    return { kind: 'session_mismatch', message: rawMessage }
  }
  if (code === 'AUTH_REQUIRED' || status === 401) {
    return { kind: 'auth_required', message: rawMessage }
  }
  if (
    code === 'SIZE_LIMIT_EXCEEDED' ||
    lower.includes('10 mib') ||
    lower.includes('10mb') ||
    lower.includes('10 mb') ||
    lower.includes('单图')
  ) {
    return { kind: 'size_limit', message: rawMessage }
  }
  if (
    status === 413 ||
    lower.includes('配额') ||
    lower.includes('quota') ||
    lower.includes('100 mib') ||
    lower.includes('100mb') ||
    lower.includes('100 mb')
  ) {
    return { kind: 'quota_exceeded', message: rawMessage }
  }
  return { kind: 'unknown', message: rawMessage }
}
