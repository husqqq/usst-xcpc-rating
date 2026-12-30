import { cloneElement, type ReactElement, useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Rss, X } from 'lucide-react'
import { api, PORTAL_URL, RATING_URL, resolveAssetUrl, rssUrl, sitemapUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import { useI18n } from '../context/I18nContext'
import { useKoharu } from '../context/KoharuContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { resolveDrawerPlan, type DrawerPageMode, type DrawerViewerRole } from '../utils/drawerMatrix'
import { BroadcastBanner } from './BroadcastBanner'
import { FestivalOverlay } from './FestivalOverlay'
import { SiteHeader } from './SiteHeader'

export interface TwoColumnLayoutProps {
  cover: ReactNode
  sider?: ReactElement<{ onNavigate?: () => void }>
  children: ReactNode
  siteTitle?: string
  siteSub?: string
  fullWidth?: boolean
  brandHref?: string
  authorRssHref?: string
  drawerMode?: DrawerPageMode
  isSpaceOwner?: boolean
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
  brandHref = '/',
  authorRssHref,
  drawerMode,
  isSpaceOwner = false,
}: TwoColumnLayoutProps) {
  const { user } = useAuth()
  const {
    effectiveVisualTheme,
    mobileDrawerOpen,
    setMobileDrawerOpen,
    routeScope,
  } = useKoharu()
  const { siteConfig } = useSiteConfig()
  const { t } = useI18n()
  const location = useLocation()
  const lastTrackedPathRef = useRef<string | null>(null)

  useEffect(() => {
    if (!mobileDrawerOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [mobileDrawerOpen])

  useEffect(() => {
    if (!siteConfig.analytics_enabled) return
    const rawPath = location.pathname || '/'
    const normalizedPath = normalizeAnalyticsPath(rawPath)
    if (lastTrackedPathRef.current === rawPath) return
    lastTrackedPathRef.current = rawPath
    void api.recordAnalyticsHit(normalizedPath).catch(() => undefined)
  }, [location.pathname, siteConfig.analytics_enabled])

  const bgMode = effectiveVisualTheme.bg_mode || 'default'
  const bgImg = resolveAssetUrl(effectiveVisualTheme.bg_image_url)
  const bgBlur = effectiveVisualTheme.bg_blur ?? 6
  const bgOpacity = effectiveVisualTheme.bg_opacity ?? 0.16

  const resolvedDrawerMode: DrawerPageMode =
    drawerMode ??
    (routeScope.kind === 'space'
      ? 'space'
      : routeScope.kind === 'post'
        ? 'post'
        : sider
          ? 'plaza'
          : 'no-sider')

  const isAdmin = user?.role === 'admin'
  const viewerRole: DrawerViewerRole = !user
    ? 'guest'
    : isSpaceOwner
      ? 'owner'
      : isAdmin
        ? 'admin'
        : 'other'
  const myKey = user ? user.student_id || user.username : null

  const drawerPlan = resolveDrawerPlan({
    pageMode: resolvedDrawerMode,
    viewerRole,
    isAdmin,
    myKey,
    rssHref: rssUrl(),
    ratingUrl: RATING_URL,
    portalUrl: PORTAL_URL,
  })

  const closeDrawer = () => setMobileDrawerOpen(false)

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

      {/* Optional Per-User / Space Custom Background Wallpaper Layer */}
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
        onOpenMobileDrawer={() => setMobileDrawerOpen(true)}
        siteTitle={siteTitle}
        siteSub={siteSub}
        brandHref={brandHref}
      />

      {/* Full-bleed Hero Cover */}
      {cover}

      {/* Top Plaza Broadcast Banner */}
      <BroadcastBanner />

      {/* Two-Column Body (Borderless Sider + Main Content) */}
      <div
        className={`mx-auto flex w-full flex-1 items-start gap-7 px-3 pt-4 pb-12 sm:px-6 sm:pt-6 sm:pb-16 lg:px-8 ${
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
            <span>{siteConfig.footer_note || 'USST XCPC Blog Garden'}</span>
            {authorRssHref && (
              <>
                <span>·</span>
                <a
                  href={authorRssHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[hsl(var(--primary))] hover:underline"
                >
                  <Rss className="h-3.5 w-3.5" />
                  {t('authorRss')}
                </a>
              </>
            )}
            <span>·</span>
            <a
              href={rssUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[hsl(var(--primary))] hover:underline"
            >
              <Rss className="h-3.5 w-3.5" />
              {authorRssHref ? t('plazaRss') : 'RSS'}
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
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
            onClick={closeDrawer}
          />
          <div className="relative z-10 flex h-full max-h-[100dvh] w-72 max-w-[85vw] flex-col overflow-y-auto bg-[var(--gradient-bg-start)] px-5 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-koharu-round text-sm font-bold text-[hsl(var(--primary))]">
                {t('navAndHome')}
              </span>
              <button
                type="button"
                onClick={closeDrawer}
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))]"
                aria-label={t('closeSidebar')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {drawerPlan.showClonedSider && sider && (
              <div>{cloneElement(sider, { onNavigate: closeDrawer })}</div>
            )}

            {drawerPlan.plazaLinks.length > 0 && (
              <div className="mt-4 border-t border-[hsl(var(--border)/0.8)] pt-4">
                <p className="mb-1.5 px-3 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                  {t('plaza')}
                </p>
                <nav className="grid gap-0.5 text-sm font-medium" aria-label={t('plaza')}>
                  {drawerPlan.plazaLinks.map((item) =>
                    item.external ? (
                      <a
                        key={item.id}
                        href={item.to}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={closeDrawer}
                        className="rounded-xl px-3 py-2.5 transition hover:bg-[hsl(var(--muted))]"
                      >
                        {t(item.labelKey)}
                      </a>
                    ) : (
                      <Link
                        key={item.id}
                        to={item.to}
                        onClick={closeDrawer}
                        className="rounded-xl px-3 py-2.5 transition hover:bg-[hsl(var(--muted))]"
                      >
                        {t(item.labelKey)}
                      </Link>
                    )
                  )}
                </nav>
              </div>
            )}

            {drawerPlan.accountLinks.length > 0 && (
              <div className="mt-4 border-t border-[hsl(var(--border)/0.8)] pt-4">
                <p className="mb-1.5 px-3 text-xs font-semibold text-[hsl(var(--muted-foreground))]">
                  {t('myAccountAndStudio')}
                </p>
                <nav className="grid gap-0.5 text-sm font-medium" aria-label={t('myAccountAndStudio')}>
                  {drawerPlan.accountLinks.map((item) => (
                    <Link
                      key={item.id}
                      to={item.to}
                      onClick={closeDrawer}
                      className="rounded-xl px-3 py-2.5 transition hover:bg-[hsl(var(--muted))]"
                    >
                      {t(item.labelKey)}
                    </Link>
                  ))}
                </nav>
              </div>
            )}

            {drawerPlan.externalLinks.length > 0 && (
              <div className="mt-4 border-t border-[hsl(var(--border)/0.8)] pt-4">
                <nav className="grid gap-0.5 text-sm font-medium">
                  {drawerPlan.externalLinks.map((item) => (
                    <a
                      key={item.id}
                      href={item.to}
                      onClick={closeDrawer}
                      className="rounded-xl px-3 py-2.5 transition hover:bg-[hsl(var(--muted))]"
                    >
                      {t(item.labelKey)}
                    </a>
                  ))}
                </nav>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
