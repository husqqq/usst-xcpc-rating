import { useEffect, useState } from 'react'
import { BookOpen, Check, Copy, Sparkles } from 'lucide-react'

type Mode = 'human' | 'ai'

interface HeaderProps {
  title: string
  mode: Mode
  onChange: (mode: Mode) => void
}

export function ImportGuideHeader({ title, mode, onChange }: HeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.06] bg-[#FAFAFC] px-4 py-4 sm:px-6">
      <h2 className="flex items-center gap-3 text-xl font-semibold">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0071E3]/10 text-[#0071E3]">
          <BookOpen size={20} />
        </span>
        {title}
      </h2>
      <div role="group" aria-label={title} className="inline-flex rounded-full bg-black/[0.06] p-1">
        {(['human', 'ai'] as const).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            onClick={() => onChange(id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-base font-medium sm:px-4 ${
              mode === id ? 'bg-white text-[#0071E3] shadow-xs' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            {id === 'human' ? <BookOpen size={16} /> : <Sparkles size={16} />}
            {id === 'human' ? '人工操作说明' : 'AI 生成提示词'}
          </button>
        ))}
      </div>
    </div>
  )
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Plain HTTP on the campus network may not expose the Clipboard API.
    const area = document.createElement('textarea')
    area.value = text
    area.style.cssText = 'position:fixed;opacity:0;top:0'
    document.body.appendChild(area)
    try {
      area.select()
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      area.remove()
    }
  }
}

export function CopyPromptButton({
  text,
  label = '一键复制 AI 提示词',
}: {
  text: string
  label?: string
}) {
  const [result, setResult] = useState<boolean | null>(null)
  useEffect(() => {
    if (result === null) return
    const timeout = window.setTimeout(() => setResult(null), 2500)
    return () => window.clearTimeout(timeout)
  }, [result])
  useEffect(() => { setResult(null) }, [text])

  return (
    <button
      type="button"
      onClick={async () => setResult(await copyText(text))}
      className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#0071E3] px-5 py-2 text-base font-semibold text-white shadow-xs hover:bg-[#0077ED]"
      aria-live="polite"
    >
      {result ? <Check size={16} /> : <Copy size={16} />}
      {result === null ? label : result ? '已复制到剪贴板' : '复制失败，请手动选择下方文字'}
    </button>
  )
}
