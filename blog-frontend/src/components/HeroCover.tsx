import { useEffect, useState, type ReactNode } from 'react'
import { resolveAssetUrl, resolvePresetCoverUrl } from '../api'
import { useKoharu } from '../context/KoharuContext'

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

interface HeroCoverProps {
  coverUrl?: string | null
  presetKey?: string
  compact?: boolean
  children: ReactNode
}

export function HeroCover({ coverUrl, presetKey, compact = false, children }: HeroCoverProps) {
  const { dark, motionLevel } = useKoharu()
  const [scrollY, setScrollY] = useState(0)

  useEffect(() => {
    if (motionLevel === 'reduced') return
    const onScroll = () => setScrollY(Math.min(window.scrollY, 600))
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [motionLevel])

  const defaultKey = presetKey || (dark ? 'starry-night' : 'sakura-spring')
  const imgSrc = resolveAssetUrl(coverUrl) || resolvePresetCoverUrl(defaultKey)
  const parallaxFactor = motionLevel === 'lively' ? 0.28 : motionLevel === 'subtle' ? 0.14 : 0

  return (
    <section
      className={`cover-hero ${
        compact
          ? 'h-[42svh] min-h-[290px] max-h-[430px]'
          : 'h-[58svh] min-h-[390px] max-h-[600px]'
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
        className="relative z-[5] mx-auto flex w-full max-w-5xl flex-col items-center justify-center px-5 pt-14 pb-20 text-center text-white"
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
