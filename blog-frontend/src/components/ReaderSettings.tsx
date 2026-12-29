import { sanitizeCustomFont } from '../customFont'
import { useState } from 'react'
import { useKoharu } from '../context/KoharuContext'
import type { AmbientEffect, FontFamily, FontScale } from '../types'

export function ReaderSettings() {
  const { fontFamily, customFont, fontScale, ambientEffect, updateReader } = useKoharu()
  const [draft, setDraft] = useState<string | null>(null)
  const field = 'mt-1 block w-full rounded-xl bg-[hsl(var(--muted))] p-2.5'
  return (
    <div className="grid gap-3 text-sm font-medium">
      <label>阅读字体
        <select className={field} value={fontFamily} onChange={e => updateReader({ font_family: e.target.value as FontFamily })}>
          <option value="rounded">圆润幼圆</option>
          <option value="sans">现代黑体</option>
          <option value="serif">书卷宋体</option>
          <option value="kaiti">手写楷体</option>
          <option value="mono">极客等宽</option>
          <option value="custom">自定义本地字体</option>
        </select>
      </label>
      {fontFamily === 'custom' && <label>本机已安装的字体名称
        <input className={field} placeholder="寒蝉全圆体、霞鹜文楷或苹方" maxLength={80} value={draft ?? customFont}
          onBlur={() => setDraft(null)}
          onChange={e => {
            setDraft(e.target.value)
            updateReader({ custom_font: sanitizeCustomFont(e.target.value) })
          }} />
      </label>}
      <label>阅读字号
        <select className={field} value={fontScale} onChange={e => updateReader({ font_scale: e.target.value as FontScale })}>
          <option value="compact">紧凑</option>
          <option value="standard">标准</option>
          <option value="large">大号</option>
          <option value="xlarge">特大</option>
        </select>
      </label>
      <label>环境动效
        <select className={field} value={ambientEffect} onChange={e => updateReader({ ambient_effect: e.target.value as AmbientEffect })}>
          <option value="sakura">落樱</option>
          <option value="snow">细雪</option>
          <option value="firefly">流萤</option>
          <option value="off">关闭</option>
        </select>
      </label>
    </div>
  )
}
