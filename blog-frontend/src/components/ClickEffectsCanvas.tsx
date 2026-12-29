import { useEffect, useRef } from 'react'
import { useKoharu } from '../context/KoharuContext'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  life: number
  maxLife: number
  rotation: number
  vr: number
  color: string
  kind: 'petal' | 'sparkle' | 'ring' | 'heart'
}

const SAKURA_COLORS = ['#ffb3ce', '#f472b6', '#ed6ea0', '#ffd6e7', '#ec8c69']
const SPARKLE_COLORS = ['#f472b6', '#60a5fa', '#c084fc', '#fbbf24', '#34d399']

export function ClickEffectsCanvas() {
  const { clickEffect, motionLevel } = useKoharu()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const particlesRef = useRef<Particle[]>([])
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx || clickEffect === 'off' || motionLevel === 'reduced') return

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(window.innerWidth * dpr)
      canvas.height = Math.floor(window.innerHeight * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    let lastTime = 0
    const tick = (now: number) => {
      rafRef.current = null
      const dt = Math.max(0, Math.min((now - lastTime) / 16.667, 3))
      lastTime = now
      const list = particlesRef.current
      try {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)

        for (let i = list.length - 1; i >= 0; i -= 1) {
          const p = list[i]
          p.life += dt
          if (p.life < 0) continue
          if (p.life >= p.maxLife) {
            list.splice(i, 1)
            continue
          }
          const progress = p.life / p.maxLife
          p.alpha = Math.min(1, Math.max(0, 1 - progress))

          if (p.kind === 'ring') {
            const radius = Math.max(0.5, p.size + progress * 44)
            ctx.save()
            ctx.beginPath()
            ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
            ctx.strokeStyle = p.color
            ctx.globalAlpha = p.alpha * 0.65
            ctx.lineWidth = Math.max(1, 2.4 * (1 - progress))
            ctx.stroke()
            ctx.restore()
            continue
          }

          const drag = 0.985 ** dt
          const gravity = p.kind === 'heart' ? -0.015 : p.kind === 'petal' ? 0.065 : 0.09
          p.x += p.vx * (1 - drag) / 0.015
          p.y += p.vy * dt + gravity * dt * (dt - 1) / 2
          p.vy += gravity * dt
          p.vx *= drag
          p.rotation += p.vr * dt

          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(p.rotation)
          ctx.globalAlpha = p.alpha
          ctx.fillStyle = p.color

          if (p.kind === 'heart') {
            ctx.scale(p.size, p.size)
            ctx.beginPath()
            ctx.moveTo(0, 1)
            ctx.bezierCurveTo(-2, -0.4, -0.6, -1.6, 0, -0.65)
            ctx.bezierCurveTo(0.6, -1.6, 2, -0.4, 0, 1)
            ctx.fill()
          } else if (p.kind === 'petal') {
            ctx.beginPath()
            ctx.ellipse(0, 0, p.size, p.size * 0.56, 0, 0, Math.PI * 2)
            ctx.fill()
          } else {
            // 4-point star sparkle
            const s = p.size
            ctx.beginPath()
            ctx.moveTo(0, -s)
            ctx.quadraticCurveTo(0, 0, s, 0)
            ctx.quadraticCurveTo(0, 0, 0, s)
            ctx.quadraticCurveTo(0, 0, -s, 0)
            ctx.quadraticCurveTo(0, 0, 0, -s)
            ctx.fill()
          }
          ctx.restore()
        }
      } catch {
        list.length = 0
        resize()
      }
      if (list.length > 0) {
        rafRef.current = requestAnimationFrame(tick)
      }
    }

    const spawn = (e: PointerEvent) => {
      const subtle = motionLevel === 'subtle'
      const x = e.clientX
      const y = e.clientY
      const list = particlesRef.current

      if (clickEffect === 'hearts') {
        for (let i = 0; i < (subtle ? 4 : 8); i++) {
          list.push({
            x, y, vx: Math.random() * 4 - 2, vy: -1 - Math.random() * 2,
            size: 4 + Math.random() * 5, alpha: 1, life: 0, maxLife: 55,
            rotation: 0, vr: (Math.random() - 0.5) * 0.025,
            color: SAKURA_COLORS[i % SAKURA_COLORS.length], kind: 'heart',
          })
        }
      } else if (clickEffect === 'ripple') {
        list.push(
          { x, y, vx: 0, vy: 0, size: 6, alpha: 1, life: 0, maxLife: 34, rotation: 0, vr: 0, color: '#ed6ea0', kind: 'ring' }
        )
        if (!subtle) list.push(
          { x, y, vx: 0, vy: 0, size: 1, alpha: 0.9, life: -4, maxLife: 42, rotation: 0, vr: 0, color: '#38a1db', kind: 'ring' }
        )
      } else if (clickEffect === 'sakura') {
        list.push({
          x, y, vx: 0, vy: 0, size: 4, alpha: 0.85, life: 0, maxLife: 28, rotation: 0, vr: 0, color: '#ed6ea0', kind: 'ring',
        })
        const count = subtle ? 5 : 11
        for (let i = 0; i < count; i += 1) {
          const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45
          const speed = 1.6 + Math.random() * 2.8
          list.push({
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 1.1,
            size: 4 + Math.random() * 4.5,
            alpha: 1,
            life: 0,
            maxLife: 38 + Math.floor(Math.random() * 22),
            rotation: Math.random() * Math.PI * 2,
            vr: (Math.random() - 0.5) * 0.22,
            color: SAKURA_COLORS[i % SAKURA_COLORS.length],
            kind: 'petal',
          })
        }
      } else if (clickEffect === 'sparkle') {
        list.push({
          x, y, vx: 0, vy: 0, size: 5, alpha: 0.8, life: 0, maxLife: 24, rotation: 0, vr: 0, color: '#c084fc', kind: 'ring',
        })
        for (let i = 0; i < (subtle ? 7 : 14); i += 1) {
          const angle = Math.random() * Math.PI * 2
          const speed = 1.8 + Math.random() * 3.4
          list.push({
            x,
            y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 1.2,
            size: 4.5 + Math.random() * 4.5,
            alpha: 1,
            life: 0,
            maxLife: 30 + Math.floor(Math.random() * 20),
            rotation: Math.random() * Math.PI,
            vr: (Math.random() - 0.5) * 0.16,
            color: SPARKLE_COLORS[i % SPARKLE_COLORS.length],
            kind: 'sparkle',
          })
        }
      }

      if (rafRef.current === null) {
        lastTime = performance.now()
        rafRef.current = requestAnimationFrame(tick)
      }
    }

    window.addEventListener('pointerdown', spawn, { passive: true })
    return () => {
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointerdown', spawn)
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      particlesRef.current.length = 0
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [clickEffect, motionLevel])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[100] h-full w-full"
    />
  )
}
