import type { ScopedBusyTracker } from './uploadGuard.ts'

export function classifyFiles(files: Array<Pick<File, 'name' | 'type'>>) {
  if (files.length === 1 && /\.(md|zip)$/i.test(files[0].name)) return 'article'
  if (files.length && files.every(f => !/\.(md|zip)$/i.test(f.name) &&
    (/^image\/(jpeg|png|gif|webp)$/i.test(f.type) || (!f.type && /\.(jpe?g|png|gif|webp)$/i.test(f.name))))) return 'images'
  return 'unsupported'
}

export function importBlockedReason(saving: boolean, pending: boolean, busyCount: number, cropOpen: boolean, pickerOpen: boolean) {
  if (pending) return '请先处理待恢复的本地草稿'
  if (saving || busyCount > 0 || cropOpen || pickerOpen) return '请等待保存、上传完成，或先关闭裁剪和媒体库窗口'
  return ''
}

type Ref<T> = { current: T }

// Closing an old job must never unlock a newer job, including when a fetch
// resolves after cancellation. The increment also retires older editor callbacks.
export function beginImport(
  tracker: ScopedBusyTracker<'cover' | 'body' | 'import'>,
  active: Ref<boolean>,
  generation: Ref<number>,
) {
  const controller = new AbortController()
  const release = tracker.start('import')
  const id = ++generation.current
  active.current = true
  const current = () => generation.current === id && active.current
  function finish() {
    release()
    if (!current()) return false
    active.current = false
    generation.current++
    return true
  }
  return {
    signal: controller.signal,
    current,
    finish,
    cancel() {
      finish()
      controller.abort()
    },
  }
}
