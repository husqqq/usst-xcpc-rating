import { useEffect, useState, type ReactNode } from 'react'
import { resolveAssetUrl, resolvePresetCoverUrl } from '../api'
import { useKoharu } from '../context/KoharuContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { resolveHeroCoverUrl, type HeroScope } from '../utils/themeScope'

export function WaveSvg() {
  return (
    <div className="wave-wrap" aria-hidden="true">
      <svg
        className="wave"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 24 150 28"
        preserveAspectRatio="none"
      >
        <defs>
          <path
            id="koharu-gentle-wave"
            d="m -160,44.4 c 30,0 58,-18 87.7,-18 30.3,0 58.3,18 87.3,18 30,0 58,-18 88,-18 30,0 58,18 88,18 l 0,34.5 -351,0 z"
          />
        </defs>
        <g className="parallax">
          <use href="#koharu-gentle-wave" x="50" y="0" />
          <use href="#koharu-gentle-wave" x="50" y="3" />
          <use href="#koharu-gentle-wave" x="50" y="6" />
        </g>
      </svg>
    </div>
  )
}

export interface HeroCoverProps {
  coverUrl?: string | null
  fallbackCoverUrl?: string | null
  scope?: HeroScope
  presetKey?: string
  compact?: boolean
  children: ReactNode
}

export function HeroCover({
  coverUrl,
  fallbackCoverUrl,
  scope,
  presetKey,
  compact = false,
  children,
}: HeroCoverProps) {
  const { dark, motionLevel, routeScope, effectivePlazaStyle } = useKoharu()
  const { siteConfig } = useSiteConfig()
  const [scrollY, setScrollY] = useState(0)

  useEffect(() => {
    if (motionLevel === 'reduced') return
    const onScroll = () => setScrollY(Math.min(window.scrollY, 600))
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [motionLevel])

  const resolvedScope: HeroScope =
    scope ?? (routeScope.kind === 'space' ? 'space' : routeScope.kind === 'post' ? 'post' : 'plaza')

  const defaultKey = presetKey || (dark ? 'starry-night' : 'sakura-spring')
  const rawCover = resolveHeroCoverUrl({
    scope: resolvedScope,
    coverUrl,
    fallbackCoverUrl,
    siteHeroCoverUrl: siteConfig.hero_cover_url,
    effectivePlazaStyle,
    presetKey: defaultKey,
    dark,
  })
  const imgSrc = resolveAssetUrl(rawCover) || resolvePresetCoverUrl(defaultKey)
  const parallaxFactor = motionLevel === 'lively' ? 0.28 : motionLevel === 'subtle' ? 0.14 : 0

  return (
    <section
      className={`cover-hero h-auto ${
        compact
          ? 'min-h-[max(210px,34svh)] md:min-h-[max(290px,42svh)]'
          : 'min-h-[max(280px,46svh)] md:min-h-[max(390px,58svh)]'
      }`}
    >
      {/* Parallax Anime Landscape Background */}
      <div className="absolute inset-0 -z-10 overflow-hidden bg-[#1e1742]">
        <img
          src={imgSrc}
          alt=""
          className="h-full w-full object-cover will-change-transform"
          style={{
            transform: `translate3d(0, ${Math.round(scrollY * parallaxFactor)}px, 0) scale(1.06)`,
          }}
        />
      </div>

      {/* Sakura atmospheric scrim */}
      <div className="cover-scrim absolute inset-0 z-0" />

      {/* Centered Hero Copy */}
      <div
        className="relative z-[5] mx-auto flex w-full max-w-5xl flex-col items-center justify-center px-4 pt-20 pb-14 text-center text-white sm:px-5 sm:pt-16 sm:pb-20"
        style={{
          opacity: motionLevel === 'reduced' ? 1 : Math.max(0.15, 1 - scrollY / 420),
          transform:
            motionLevel === 'reduced'
              ? undefined
              : `translate3d(0, ${-Math.round(scrollY * parallaxFactor * 0.45)}px, 0)`,
        }}
      >
        {children}
      </div>

      {/* 3-Layer Animated Wave */}
      <WaveSvg />
    </section>
  )
}
