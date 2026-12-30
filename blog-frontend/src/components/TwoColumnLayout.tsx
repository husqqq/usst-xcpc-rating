import { cloneElement, type ReactElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Rss, X } from 'lucide-react'
import { api, PORTAL_URL, RATING_URL, resolveAssetUrl, rssUrl, sitemapUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import { useI18n } from '../context/I18nContext'
import { useKoharu } from '../context/KoharuContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { BroadcastBanner } from './BroadcastBanner'
import { FestivalOverlay } from './FestivalOverlay'
import { SiteHeader } from './SiteHeader'

interface TwoColumnLayoutProps {
  cover: ReactNode
  sider?: ReactElement<{ onNavigate?: () => void }>
  children: ReactNode
  siteTitle?: string
  siteSub?: string
  fullWidth?: boolean
}

const STATIC_ANALYTICS_PATHS = new Set([
  '/',
  '/archives',
  '/categories',
  '/tags',
  '/bloggers',
  '/moments',
  '/studio',
  '/settings',
  '/media',
  '/admin',
  '/login',
  '/about',
  '/music',
  '/bangumi',
  '/write',
])

function normalizeAnalyticsPath(rawPath: string): string {
  let path = (rawPath || '/').trim().split('?')[0].split('#')[0]
  if (!path.startsWith('/')) path = '/' + path
  path = path.replace(/\/+/g, '/')
  if (path.length > 1) {
    path = path.replace(/\/+$/, '') || '/'
  }
  if (STATIC_ANALYTICS_PATHS.has(path)) return path
  if (path === '/u' || path.startsWith('/u/')) return '/u/:author'
  if (path.startsWith('/post/')) return '/post/:slug'
  if (path.startsWith('/write/')) return '/write/:id'
  if (path.startsWith('/edit/')) return '/edit/:id'
  return '/other'
}

export function TwoColumnLayout({
  cover,
  sider,
  children,
  siteTitle,
  siteSub,
  fullWidth = false,
}: TwoColumnLayoutProps) {
  const { user } = useAuth()
  const { activeSpaceTheme } = useKoharu()
  const { siteConfig } = useSiteConfig()
  const { t } = useI18n()
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const lastTrackedPathRef = useRef<string | null>(null)

  useEffect(() => {
    document.body.style.overflow = drawerOpen ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [drawerOpen])

  useEffect(() => {
    if (!siteConfig.analytics_enabled) return
    const rawPath = location.pathname || '/'
    const normalizedPath = normalizeAnalyticsPath(rawPath)
    if (lastTrackedPathRef.current === rawPath) return
    lastTrackedPathRef.current = rawPath
    void api.recordAnalyticsHit(normalizedPath).catch(() => undefined)
  }, [location.pathname, siteConfig.analytics_enabled])

  const bgMode = activeSpaceTheme?.bg_mode || 'default'
  const bgImg = resolveAssetUrl(activeSpaceTheme?.bg_image_url)
  const bgBlur = activeSpaceTheme?.bg_blur ?? 6
  const bgOpacity = activeSpaceTheme?.bg_opacity ?? 0.16

  return (
    <div
      className={`relative flex min-h-screen flex-col ${
        bgMode === 'dots'
          ? 'koharu-bg-dots'
          : bgMode === 'sakura-mesh'
            ? 'koharu-bg-sakura-mesh'
            : ''
      }`}
    >
      <FestivalOverlay />

      {/* Optional Per-User Custom Background Wallpaper Layer */}
      {bgMode === 'wallpaper' && bgImg && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-20 overflow-hidden"
        >
          <img
            src={bgImg}
            alt=""
            className="h-full w-full scale-105 object-cover"
            style={{
              filter: `blur(${bgBlur}px)`,
              opacity: bgOpacity,
            }}
          />
        </div>
      )}

      {/* Floating Transparent -> Frosted Capsule Header */}
      <SiteHeader
        onOpenMobileDrawer={() => setDrawerOpen(true)}
        siteTitle={siteTitle}
        siteSub={siteSub}
      />

      {/* Full-bleed Hero Cover */}
      {cover}

      {/* Top Plaza Broadcast Banner */}
      <BroadcastBanner />

      {/* Two-Column Body (Borderless Sider + Main Content) */}
      <div
        className={`mx-auto flex w-full flex-1 items-start gap-7 px-4 pt-6 pb-16 sm:px-6 lg:px-8 ${
          fullWidth ? 'max-w-[1440px]' : 'max-w-7xl'
        }`}
      >
        {sider && <aside className="sider-column hidden lg:block">{sider}</aside>}
        <main className="min-w-0 flex-1 space-y-8">{children}</main>
      </div>

      {/* Koharu Dynamic Footer (No 备案/ICP) */}
      <footer className="mt-auto border-t border-[hsl(var(--border)/0.65)] py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-2 px-4">
          <p className="font-koharu-round text-sm font-semibold text-[hsl(var(--foreground)/0.85)]">
            {siteConfig.footer_copyright || '© USST XCPC'}
          </p>
          <p className="flex flex-wrap items-center justify-center gap-3">
            <span>{siteConfig.footer_note || 'USST XCPC Blog Garden · Koharu Style'}</span>
            <span>·</span>
            <a
              href={rssUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[hsl(var(--primary))] hover:underline"
            >
              <Rss className="h-3.5 w-3.5" />
              RSS
            </a>
            <span>·</span>
            <a
              href={sitemapUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[hsl(var(--primary))] hover:underline"
            >
              {t('sitemap')}
            </a>
            {RATING_URL && (
              <>
                <span>·</span>
                <a
                  href={RATING_URL}
                  className="text-[hsl(var(--primary))] hover:underline"
                >
                  {t('rating')}
                </a>
              </>
            )}
            {PORTAL_URL && (
              <>
                <span>·</span>
                <a
                  href={PORTAL_URL}
                  className="text-[hsl(var(--primary))] hover:underline"
                >
                  {t('portal')}
                </a>
              </>
            )}
          </p>
        </div>
      </footer>

      {/* Mobile Sider Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto bg-[var(--gradient-bg-start)] px-5 pt-4 pb-8 shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-koharu-round text-sm font-bold text-[hsl(var(--primary))]">
                {t('navAndHome')}
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))]"
                aria-label={t('closeSidebar')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {sider ? (
              cloneElement(sider, { onNavigate: () => setDrawerOpen(false) })
            ) : (
              <nav className="grid gap-1 text-sm font-medium">
                {[
                  ['/', t('home')],
                  ['/moments', t('moments')],
                  ['/archives', t('archives')],
                  ['/categories', t('categories')],
                  ['/tags', t('tags')],
                  ['/bloggers', t('authors')],
                  ['/studio', t('studio')],
                  ...(user ? [['/media', t('media')], ['/settings', t('settings')]] : []),
                  ...(user?.role === 'admin' ? [['/admin', t('admin')]] : []),
                ].map(([path, name]) => (
                  <Link
                    className="rounded-xl p-3 hover:bg-[hsl(var(--muted))]"
                    key={path}
                    to={path}
                    onClick={() => setDrawerOpen(false)}
                  >
                    {name}
                  </Link>
                ))}
                {RATING_URL && (
                  <a className="p-3" href={RATING_URL}>
                    {t('rating')}
                  </a>
                )}
              </nav>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
