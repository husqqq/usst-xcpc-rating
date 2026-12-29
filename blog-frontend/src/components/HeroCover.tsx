import { useEffect, useState, type ReactNode } from 'react'
import { resolveAssetUrl, resolvePresetCoverUrl } from '../api'
import { useKoharu } from '../context/KoharuContext'

const PETALS = [
  { left: '6%', delay: '0s', duration: '11s', size: 13 },
  { left: '16%', delay: '-3.2s', duration: '13s', size: 15 },
  { left: '29%', delay: '-6.5s', duration: '10.5s', size: 11 },
  { left: '44%', delay: '-1.8s', duration: '14s', size: 14 },
  { left: '59%', delay: '-7.2s', duration: '12s', size: 12 },
  { left: '73%', delay: '-4.4s', duration: '11.5s', size: 15 },
  { left: '86%', delay: '-8.6s', duration: '13.5s', size: 11 },
  { left: '94%', delay: '-2.5s', duration: '12.5s', size: 13 },
]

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
  const { dark, petals, motionLevel } = useKoharu()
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

      {/* Drifting sakura petals */}
      {petals && motionLevel !== 'reduced' && (
        <div className="pointer-events-none absolute inset-0 z-[2] overflow-hidden" aria-hidden="true">
          {PETALS.map((p, idx) => (
            <span
              key={idx}
              className="koharu-petal"
              style={{
                left: p.left,
                animationDelay: p.delay,
                animationDuration: p.duration,
                width: `${p.size}px`,
                height: `${Math.round(p.size * 0.72)}px`,
              }}
            />
          ))}
        </div>
      )}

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
