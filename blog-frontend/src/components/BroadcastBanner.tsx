import { useEffect, useState } from 'react'
import { AlertTriangle, Info, Megaphone, Sparkles, X } from 'lucide-react'
import { useI18n } from '../context/I18nContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import type { BroadcastLevel } from '../types'

const DISMISSED_KEY = 'koharu_dismissed_broadcast'

function readDismissedVersion(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

const LEVEL_STYLES: Record<
  BroadcastLevel,
  {
    wrapper: string
    badge: string
    icon: typeof Info
  }
> = {
  info: {
    wrapper:
      'border-sky-400/35 bg-sky-50/90 text-sky-950 shadow-sky-500/10 dark:border-sky-400/30 dark:bg-sky-950/55 dark:text-sky-100',
    badge: 'bg-sky-500/15 text-sky-700 dark:bg-sky-400/20 dark:text-sky-200',
    icon: Info,
  },
  tip: {
    wrapper:
      'border-[hsl(var(--primary)/0.35)] bg-gradient-to-r from-[hsl(var(--primary)/0.1)] via-emerald-50/85 to-[hsl(var(--primary)/0.06)] text-[hsl(var(--foreground))] shadow-rose-500/10 dark:from-[hsl(var(--primary)/0.18)] dark:via-emerald-950/45 dark:to-[hsl(var(--primary)/0.12)]',
    badge: 'bg-[hsl(var(--primary)/0.16)] text-[hsl(var(--primary))]',
    icon: Sparkles,
  },
  warning: {
    wrapper:
      'border-amber-400/45 bg-amber-50/92 text-amber-950 shadow-amber-500/10 dark:border-amber-400/35 dark:bg-amber-950/55 dark:text-amber-100',
    badge: 'bg-amber-500/18 text-amber-700 dark:bg-amber-400/20 dark:text-amber-200',
    icon: AlertTriangle,
  },
}

function isBroadcastExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false
  const expiresMs = Date.parse(expiresAt)
  return !Number.isNaN(expiresMs) && expiresMs <= Date.now()
}

export function BroadcastBanner() {
  const { siteConfig } = useSiteConfig()
  const { t } = useI18n()
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(readDismissedVersion)
  const [expired, setExpired] = useState<boolean>(() =>
    isBroadcastExpired(siteConfig.broadcast_expires_at)
  )

  useEffect(() => {
    setDismissedVersion(readDismissedVersion())
  }, [siteConfig.broadcast_version])

  useEffect(() => {
    const expiresAt = siteConfig.broadcast_expires_at
    if (!expiresAt) {
      setExpired(false)
      return
    }
    const expiresMs = Date.parse(expiresAt)
    if (Number.isNaN(expiresMs)) {
      setExpired(false)
      return
    }
    if (expiresMs <= Date.now()) {
      setExpired(true)
      return
    }

    setExpired(false)
    let timerId: number | undefined

    const scheduleCheck = () => {
      const remaining = expiresMs - Date.now()
      if (remaining <= 0) {
        setExpired(true)
        return
      }
      timerId = window.setTimeout(scheduleCheck, Math.min(remaining, 2_147_483_647))
    }

    scheduleCheck()
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId)
    }
  }, [siteConfig.broadcast_expires_at, siteConfig.broadcast_version])

  if (!siteConfig.broadcast_active) return null
  if (expired || isBroadcastExpired(siteConfig.broadcast_expires_at)) return null
  if (dismissedVersion === String(siteConfig.broadcast_version)) return null
  if (!siteConfig.broadcast_content.trim() && !siteConfig.broadcast_title.trim()) return null

  const level = siteConfig.broadcast_level || 'info'
  const style = LEVEL_STYLES[level] ?? LEVEL_STYLES.info
  const LevelIcon = style.icon

  const handleDismiss = () => {
    const versionStr = String(siteConfig.broadcast_version)
    setDismissedVersion(versionStr)
    try {
      localStorage.setItem(DISMISSED_KEY, versionStr)
    } catch {
      // ignore storage errors
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
      <div
        role="region"
        aria-label={t('broadcast')}
        className={`relative flex items-start gap-3 rounded-2xl border px-4 py-3 shadow-md backdrop-blur-md transition-all ${style.wrapper}`}
      >
        <span
          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${style.badge}`}
        >
          {siteConfig.broadcast_title ? (
            <Megaphone className="h-4 w-4" />
          ) : (
            <LevelIcon className="h-4 w-4" />
          )}
        </span>

        <div className="min-w-0 flex-1 text-sm leading-relaxed">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${style.badge}`}>
              <LevelIcon className="h-3.5 w-3.5" />
              {siteConfig.broadcast_title || t('broadcast')}
            </span>
          </div>
          {siteConfig.broadcast_content && (
            <p className="mt-1 break-words text-sm opacity-95">{siteConfig.broadcast_content}</p>
          )}
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label={t('dismiss')}
          title={t('dismiss')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full opacity-70 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
