import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import type { BlogCategoryItem, BlogSiteConfig } from '../types'

const FESTIVAL_OFF_KEY = 'koharu_festival_off'

export const DEFAULT_SITE_CONFIG: BlogSiteConfig = {
  id: 1,
  site_title: 'USST XCPC 博客园',
  site_subtitle: '记录每一道 AC 与每一次成长',
  hero_cover_url: null,
  footer_copyright: '© USST XCPC',
  footer_note: 'USST XCPC Blog Garden · Koharu Style',
  broadcast_enabled: false,
  broadcast_title: '',
  broadcast_content: '',
  broadcast_level: 'info',
  broadcast_version: 1,
  broadcast_expires_at: null,
  broadcast_active: false,
  comments_enabled: true,
  festival_mode: 'none',
  analytics_enabled: true,
  updated_at: null,
}

function readFestivalDismissed(): boolean {
  try {
    return localStorage.getItem(FESTIVAL_OFF_KEY) === '1'
  } catch {
    return false
  }
}

interface SiteConfigContextValue {
  siteConfig: BlogSiteConfig
  categories: BlogCategoryItem[]
  categoriesLoaded: boolean
  loading: boolean
  refreshSiteConfig: () => Promise<BlogSiteConfig | null>
  refreshCategories: (includeDisabled?: boolean) => Promise<BlogCategoryItem[]>
  festivalDismissed: boolean
  setFestivalDismissed: (dismissed: boolean) => void
}

const SiteConfigContext = createContext<SiteConfigContextValue>({
  siteConfig: DEFAULT_SITE_CONFIG,
  categories: [],
  categoriesLoaded: false,
  loading: false,
  refreshSiteConfig: async () => null,
  refreshCategories: async () => [],
  festivalDismissed: false,
  setFestivalDismissed: () => {},
})

export function SiteConfigProvider({ children }: { children: ReactNode }) {
  const [siteConfig, setSiteConfig] = useState<BlogSiteConfig>(DEFAULT_SITE_CONFIG)
  const [categories, setCategories] = useState<BlogCategoryItem[]>([])
  const [categoriesLoaded, setCategoriesLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [festivalDismissed, setFestivalDismissedState] = useState<boolean>(readFestivalDismissed)

  const refreshSiteConfig = useCallback(async () => {
    try {
      const cfg = await api.getSiteConfig()
      setSiteConfig(cfg)
      return cfg
    } catch {
      return null
    }
  }, [])

  const refreshCategories = useCallback(async (includeDisabled = false) => {
    try {
      const res = await api.listCategories(includeDisabled)
      setCategories(res.items)
      setCategoriesLoaded(true)
      return res.items
    } catch {
      return []
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.allSettled([api.getSiteConfig(), api.listCategories()])
      .then(([cfgRes, catRes]) => {
        if (cancelled) return
        if (cfgRes.status === 'fulfilled') setSiteConfig(cfgRes.value)
        if (catRes.status === 'fulfilled') {
          setCategories(catRes.value.items)
          setCategoriesLoaded(true)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const setFestivalDismissed = useCallback((dismissed: boolean) => {
    setFestivalDismissedState(dismissed)
    try {
      localStorage.setItem(FESTIVAL_OFF_KEY, dismissed ? '1' : '0')
    } catch {
      // ignore
    }
  }, [])

  return (
    <SiteConfigContext.Provider
      value={{
        siteConfig,
        categories,
        categoriesLoaded,
        loading,
        refreshSiteConfig,
        refreshCategories,
        festivalDismissed,
        setFestivalDismissed,
      }}
    >
      {children}
    </SiteConfigContext.Provider>
  )
}

export function useSiteConfig() {
  return useContext(SiteConfigContext)
}
