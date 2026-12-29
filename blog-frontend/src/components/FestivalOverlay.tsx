import { useEffect, useRef } from 'react'
import { useKoharu } from '../context/KoharuContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import type { FestivalMode } from '../types'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  rot: number
  vRot: number
  hue: number
}

const BADGE_LABEL: Record<Exclude<FestivalMode, 'none'>, { title: string; subtitle: string }> = {
  christmas: { title: 'Merry Christmas', subtitle: '冬日初雪与温暖代码' },
  spring: { title: '新春纳福', subtitle: '万事胜意 · 题题 AC' },
  'sakura-fest': { title: 'Sakura Matsuri', subtitle: '樱吹雪 · 博客园春祭' },
}

export function FestivalOverlay() {
  const { siteConfig, festivalDismissed } = useSiteConfig()
  const { motionLevel } = useKoharu()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const mode = siteConfig.festival_mode
  const active = mode !== 'none' && !festivalDismissed && motionLevel !== 'reduced'

  useEffect(() => {
    document.documentElement.classList.toggle('christmas', active && mode === 'christmas')
    return () => {
      document.documentElement.classList.remove('christmas')
    }
  }, [active, mode])

  useEffect(() => {
    if (!active) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = (canvas.width = window.innerWidth)
    let height = (canvas.height = window.innerHeight)

    const onResize = () => {
      width = canvas.width = window.innerWidth
      height = canvas.height = window.innerHeight
    }
    window.addEventListener('resize', onResize, { passive: true })

    const count = mode === 'sakura-fest' ? 28 : 24
    const particles: Particle[] = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * (mode === 'christmas' ? 0.45 : 0.7),
      vy: 0.55 + Math.random() * 0.9,
      size: mode === 'christmas' ? 2.5 + Math.random() * 3.5 : 5 + Math.random() * 5,
      alpha: 0.35 + Math.random() * 0.45,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.025,
      hue: Math.random(),
    }))

    let rafId = 0
    const draw = () => {
      ctx.clearRect(0, 0, width, height)
      for (const p of particles) {
        p.x += p.vx + Math.sin(p.y * 0.012 + p.rot) * 0.25
        p.y += p.vy
        p.rot += p.vRot
        if (p.y > height + 16) {
          p.y = -12
          p.x = Math.random() * width
        }
        if (p.x > width + 16) p.x = -12
        if (p.x < -16) p.x = width + 12

        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.globalAlpha = p.alpha

        if (mode === 'christmas') {
          ctx.fillStyle = '#ffffff'
          ctx.beginPath()
          ctx.arc(0, 0, p.size, 0, Math.PI * 2)
          ctx.fill()
        } else if (mode === 'spring') {
          ctx.fillStyle = p.hue > 0.35 ? '#fbbf24' : '#f43f5e'
          ctx.beginPath()
          ctx.ellipse(0, 0, p.size * 0.65, p.size * 0.35, 0, 0, Math.PI * 2)
          ctx.fill()
        } else {
          ctx.fillStyle = p.hue > 0.5 ? '#fda4af' : '#f9a8d4'
          ctx.beginPath()
          ctx.moveTo(0, -p.size * 0.65)
          ctx.quadraticCurveTo(p.size * 0.6, -p.size * 0.15, 0, p.size * 0.7)
          ctx.quadraticCurveTo(-p.size * 0.6, -p.size * 0.15, 0, -p.size * 0.65)
          ctx.fill()
        }
        ctx.restore()
      }
      rafId = window.requestAnimationFrame(draw)
    }

    rafId = window.requestAnimationFrame(draw)
    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onResize)
      ctx.clearRect(0, 0, width, height)
    }
  }, [active, mode])

  if (!active) return null

  const badge = BADGE_LABEL[mode]

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-30 overflow-hidden select-none">
      <canvas ref={canvasRef} className="h-full w-full" />

      <div className="fixed bottom-5 left-4 hidden items-center gap-2.5 rounded-2xl border border-[hsl(var(--primary)/0.2)] bg-[hsl(var(--card)/0.78)] px-3.5 py-2 shadow-lg backdrop-blur-md md:flex">
        {mode === 'christmas' && (
          <svg viewBox="0 0 36 36" className="h-7 w-7 shrink-0" fill="none">
            <path d="M8 26 L18 6 L28 26 Z" fill="#e11d48" />
            <ellipse cx="18" cy="26" rx="11.5" ry="3.2" fill="#ffffff" />
            <circle cx="18" cy="5.5" r="3" fill="#ffffff" />
          </svg>
        )}
        {mode === 'spring' && (
          <svg viewBox="0 0 36 36" className="h-7 w-7 shrink-0" fill="none">
            <line x1="18" y1="2" x2="18" y2="7" stroke="#f59e0b" strokeWidth="2" />
            <rect x="9" y="7" width="18" height="19" rx="8" fill="#e11d48" />
            <rect x="13" y="6" width="10" height="3" rx="1.5" fill="#fbbf24" />
            <rect x="13" y="25" width="10" height="3" rx="1.5" fill="#fbbf24" />
            <line x1="18" y1="28" x2="18" y2="34" stroke="#f59e0b" strokeWidth="2" />
          </svg>
        )}
        {mode === 'sakura-fest' && (
          <svg viewBox="0 0 36 36" className="h-7 w-7 shrink-0" fill="none">
            <circle cx="18" cy="11" r="5" fill="#f9a8d4" />
            <circle cx="24.5" cy="16" r="5" fill="#f472b6" />
            <circle cx="22" cy="23.5" r="5" fill="#f9a8d4" />
            <circle cx="14" cy="23.5" r="5" fill="#f472b6" />
            <circle cx="11.5" cy="16" r="5" fill="#f9a8d4" />
            <circle cx="18" cy="18" r="3" fill="#fde047" />
          </svg>
        )}
        <div className="leading-tight">
          <div className="text-xs font-bold text-[hsl(var(--primary))]">{badge.title}</div>
          <div className="text-xs text-[hsl(var(--muted-foreground))]">{badge.subtitle}</div>
        </div>
      </div>
    </div>
  )
}
