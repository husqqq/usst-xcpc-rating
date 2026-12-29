import { useEffect, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { PORTAL_URL, RATING_URL, resolveAssetUrl } from '../api'
import { useKoharu } from '../context/KoharuContext'
import { FloatingGroup, GlobalBGMPlayer, SearchDialog, SettingsDrawer } from './InteractiveWidgets'
import { SiteHeader } from './SiteHeader'

interface TwoColumnLayoutProps {
  cover: ReactNode
  sider?: ReactNode
  children: ReactNode
  siteTitle?: string
  siteSub?: string
  fullWidth?: boolean
  showCommentsJump?: boolean
}

export function TwoColumnLayout({
  cover,
  sider,
  children,
  siteTitle,
  siteSub,
  fullWidth = false,
  showCommentsJump = false,
}: TwoColumnLayoutProps) {
  const { activeSpaceTheme } = useKoharu()
  const [drawerOpen, setDrawerOpen] = useState(false)

  useEffect(() => {
    document.body.style.overflow = drawerOpen ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [drawerOpen])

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
        onOpenMobileDrawer={sider ? () => setDrawerOpen(true) : undefined}
        siteTitle={siteTitle}
        siteSub={siteSub}
      />

      {/* Full-bleed Hero Cover */}
      {cover}

      {/* Two-Column Body (Borderless Sider + Main Content) */}
      <div
        className={`mx-auto flex w-full flex-1 items-start gap-7 px-4 pt-6 pb-16 sm:px-6 lg:px-8 ${
          fullWidth ? 'max-w-[1440px]' : 'max-w-7xl'
        }`}
      >
        {sider && <aside className="sider-column hidden lg:block">{sider}</aside>}
        <main className="min-w-0 flex-1 space-y-8">{children}</main>
      </div>

      {/* Koharu Footer */}
      <footer className="mt-auto border-t border-[hsl(var(--border)/0.65)] py-8 text-center text-xs text-[hsl(var(--muted-foreground))]">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-2 px-4">
          <p className="font-koharu-round text-sm font-semibold text-[hsl(var(--foreground)/0.85)]">
            USST XCPC 博客园 · Koharu Garden
          </p>
          <p className="flex flex-wrap items-center justify-center gap-3">
            <span>上海理工大学 ICPC / XCPC 集训队多人技术博客社区</span>
            <span>·</span>
            <a
              href={RATING_URL}
              className="text-[hsl(var(--primary))] hover:underline"
            >
              Rating 系统
            </a>
            {PORTAL_URL && (
              <>
                <span>·</span>
                <a
                  href={PORTAL_URL}
                  className="text-[hsl(var(--primary))] hover:underline"
                >
                  返回 USST XCPC
                </a>
              </>
            )}
          </p>
        </div>
      </footer>

      {/* Mobile Sider Drawer */}
      {sider && drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto bg-[var(--gradient-bg-start)] px-5 pt-4 pb-8 shadow-2xl">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-koharu-round text-sm font-bold text-[hsl(var(--primary))]">
                导航与主页
              </span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-[hsl(var(--muted))]"
                aria-label="关闭侧边栏"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div onClick={() => setDrawerOpen(false)}>{sider}</div>
          </div>
        </div>
      )}

      {/* Global Interactive Koharu Overlays */}
      <FloatingGroup showCommentsJump={showCommentsJump} />
      <SettingsDrawer />
      <SearchDialog />
      <GlobalBGMPlayer />
    </div>
  )
}
