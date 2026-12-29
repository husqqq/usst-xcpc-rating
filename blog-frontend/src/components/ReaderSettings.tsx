import { useState } from 'react'
import { useI18n, type Locale } from '../context/I18nContext'
import { useKoharu } from '../context/KoharuContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { sanitizeCustomFont } from '../customFont'
import type { AmbientEffect, FontFamily, FontScale } from '../types'

export function ReaderSettings() {
  const { fontFamily, customFont, fontScale, ambientEffect, updateReader } = useKoharu()
  const { locale, setLocale, t } = useI18n()
  const { siteConfig, festivalDismissed, setFestivalDismissed } = useSiteConfig()
  const [draft, setDraft] = useState<string | null>(null)
  const field = 'mt-1 block w-full rounded-xl bg-[hsl(var(--muted))] p-2.5'
  return (
    <div className="grid gap-3 text-sm font-medium">
      <MotionNotice />
      <label>
        {t('language')}
        <select
          className={field}
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
        >
          <option value="zh-CN">简体中文</option>
          <option value="en">English</option>
        </select>
      </label>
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
      {siteConfig.festival_mode !== 'none' && (
        <label className="flex cursor-pointer items-center justify-between rounded-xl bg-[hsl(var(--muted)/0.65)] px-3.5 py-2.5 text-xs font-medium">
          <span>{t('festival')}</span>
          <span className="flex items-center gap-2">
            <span className="text-[hsl(var(--muted-foreground))]">
              {festivalDismissed ? t('festivalOff') : t('festivalOn')}
            </span>
            <input
              type="checkbox"
              checked={!festivalDismissed}
              onChange={(e) => setFestivalDismissed(!e.target.checked)}
              className="h-4 w-4 accent-[#e9546b]"
            />
          </span>
        </label>
      )}
    </div>
  )
}

function MotionNotice() {
  const { motionLevel, setMotionLevel } = useKoharu()
  if (motionLevel !== 'reduced') return null
  return <div role="status" className="rounded-xl bg-[hsl(var(--primary)/0.1)] p-3">
    当前动效强度为「减弱」，点击与环境特效已暂停
    <button type="button" className="btn-shoka mt-2 block px-3 py-1" onClick={() => setMotionLevel('lively')}>恢复灵动动效</button>
  </div>
}
