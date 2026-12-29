import { useEffect, useRef } from 'react'
import { useKoharu } from '../context/KoharuContext'

export function AmbientEffects() {
  const { ambientEffect, motionLevel } = useKoharu()
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || ambientEffect === 'off' || motionLevel === 'reduced') return
    const resize = () => {
      const dpr = Math.min(devicePixelRatio, 2)
      canvas.width = innerWidth * dpr
      canvas.height = innerHeight * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)
    const fire = ambientEffect === 'firefly'
    const petals = ambientEffect === 'sakura'
    const dots = Array.from({ length: Math.round((petals ? 35 : 70) * (motionLevel === 'subtle' ? 0.5 : 1)) }, () => ({
      x: Math.random(), y: Math.random(), phase: Math.random() * 6.28, size: 1 + Math.random() * 2,
    }))
    let frame = 0
    const paint = (ms: number) => {
      const t = ms / 1000
      ctx.clearRect(0, 0, innerWidth, innerHeight)
      for (const p of dots) {
        const drift = Math.sin(t * 0.8 + p.phase)
        const y = (p.y * innerHeight + t * p.size * (fire ? 9 : 20)) % (innerHeight + 24) - 12
        ctx.save()
        ctx.translate(p.x * innerWidth + 24 * drift, fire ? innerHeight - y : y)
        ctx.rotate(t + p.phase)
        ctx.globalAlpha = fire ? 0.55 + drift * 0.4 : 0.52
        ctx.fillStyle = petals ? '#ffabc9' : fire ? (p.phase > 3 ? '#ffde97' : '#ffbfe2') : '#fff'
        if (!petals) {
          ctx.shadowBlur = fire ? 9 : 3
          ctx.shadowColor = fire ? ctx.fillStyle : '#9cbad9'
        }
        ctx.beginPath()
        ctx.ellipse(0, 0, petals ? p.size * 2.6 : p.size, p.size, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
    }
    const draw = (ms: number) => {
      try { paint(ms) } catch { resize() }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
      ctx.clearRect(0, 0, innerWidth, innerHeight)
    }
  }, [ambientEffect, motionLevel])
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-20 h-full w-full print:hidden" />
}
