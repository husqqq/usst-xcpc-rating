import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export type Locale = 'zh-CN' | 'en'

const LOCALE_KEY = 'koharu_locale'

const DICTIONARY: Record<Locale, Record<string, string>> = {
  'zh-CN': {
    home: '首页',
    moments: '杂谈',
    articles: '文章',
    archives: '归档',
    categories: '分类',
    tags: '标签',
    authors: '博主',
    music: '歌单',
    bangumi: '追番',
    about: '关于',
    studio: '写作室',
    media: '媒体库',
    settings: '主页设置',
    accountSettings: '主页与账号设置',
    admin: '广场管理',
    login: '登录',
    logout: '退出登录',
    search: '全站搜索',
    notifications: '消息通知',
    rss: 'RSS 订阅',
    sitemap: 'Sitemap',
    rating: 'Rating',
    portal: '主站',
    write: '写新博客',
    broadcast: '全站公告',
    festival: '节日氛围特效',
    myProfile: '我的个人主页',
    myStudioDrafts: '写作室 & 私密/草稿',
    markAllRead: '全部已读',
    noNotifications: '暂无新通知',
    commentedOn: '评论了你的文章',
    repliedOn: '回复了你的评论',
    unreadCount: '未读消息',
    language: '界面语言',
    festivalOn: '开启',
    festivalOff: '关闭',
    dismiss: '关闭公告',
    navAndHome: '导航与主页',
    openSidebar: '打开侧边栏',
    closeSidebar: '关闭侧边栏',
    visualSettings: '视觉与动效设置',
    toggleLight: '切换春樱浅色',
    toggleDark: '切换夜樱暗色',
    series: '专栏',
    toc: '目录',
    blogger: '博主',
    plaza: '博客园广场',
    mySpace: '我的空间',
    myAccountAndStudio: '我的账户与创作',
    creationAndManage: '创作与管理',
    backToPlaza: '返回博客园广场',
    authorRss: '博主 RSS',
    plazaRss: '全站 RSS',
    moreTools: '更多工具',
    more: '更多',
    tocAndAuthor: '目录 / 博主',
    plazaStyle: '全站浏览样式',
    spaceTheme: '个人主页装扮',
    authorPinned: '个人主页置顶',
    plazaPinned: '全站置顶',
    showInPlaza: '同时发布到全站广场',
    plazaHidden: '已被管理员撤出广场',
    onlyInSpace: '仅个人主页',
    hideFromPlaza: '撤出广场',
    restoreToPlaza: '解除广场撤下',
    coverPreviewCrop: '预览与框选头图',
    desktopBanner: '桌面横幅',
    mobileBanner: '手机横幅',
    activeBloggers: '广场活跃博主',
    allBloggers: '全部博主',
    plazaArchives: '全站文章归档',
    myArchives: '我的文章归档',
    allMoments: '全站杂谈',
    myMoments: '只看我的',
    goToMyHome: '前往我的主页',
    moduleHidden: '已隐藏',
  },
  en: {
    home: 'Home',
    moments: 'Moments',
    articles: 'Articles',
    archives: 'Archives',
    categories: 'Categories',
    tags: 'Tags',
    authors: 'Bloggers',
    music: 'Music',
    bangumi: 'Bangumi',
    about: 'About',
    studio: 'Studio',
    media: 'Media',
    settings: 'Site Settings',
    accountSettings: 'Profile & Settings',
    admin: 'Admin',
    login: 'Sign In',
    logout: 'Sign Out',
    search: 'Search',
    notifications: 'Notifications',
    rss: 'RSS Feed',
    sitemap: 'Sitemap',
    rating: 'Rating',
    portal: 'Portal',
    write: 'Write Post',
    broadcast: 'Announcement',
    festival: 'Festival Effects',
    myProfile: 'My Homepage',
    myStudioDrafts: 'Studio & Drafts',
    markAllRead: 'Mark all read',
    noNotifications: 'No notifications yet',
    commentedOn: 'commented on your post',
    repliedOn: 'replied to your comment',
    unreadCount: 'Unread',
    language: 'Language',
    festivalOn: 'Enabled',
    festivalOff: 'Disabled',
    dismiss: 'Dismiss',
    navAndHome: 'Navigation',
    openSidebar: 'Open sidebar',
    closeSidebar: 'Close sidebar',
    visualSettings: 'Appearance & Motion',
    toggleLight: 'Switch to Light',
    toggleDark: 'Switch to Dark',
    series: 'Series',
    toc: 'TOC',
    blogger: 'Author',
    plaza: 'Blog Plaza',
    mySpace: 'My Space',
    myAccountAndStudio: 'Account & Studio',
    creationAndManage: 'Create & Manage',
    backToPlaza: 'Back to Blog Plaza',
    authorRss: 'Author RSS',
    plazaRss: 'Plaza RSS',
    moreTools: 'More Tools',
    more: 'More',
    tocAndAuthor: 'TOC / Author',
    plazaStyle: 'Plaza Appearance',
    spaceTheme: 'Space Theme',
    authorPinned: 'Pin on Space',
    plazaPinned: 'Plaza Pinned',
    showInPlaza: 'Show in Blog Plaza',
    plazaHidden: 'Hidden from Plaza',
    onlyInSpace: 'Space Only',
    hideFromPlaza: 'Hide from Plaza',
    restoreToPlaza: 'Restore to Plaza',
    coverPreviewCrop: 'Preview & Crop Cover',
    desktopBanner: 'Desktop Banner',
    mobileBanner: 'Mobile Banner',
    activeBloggers: 'Active Plaza Bloggers',
    allBloggers: 'All Bloggers',
    plazaArchives: 'Plaza Archives',
    myArchives: 'My Archives',
    allMoments: 'All Moments',
    myMoments: 'My Moments',
    goToMyHome: 'Go to My Space',
    moduleHidden: 'Hidden',
  },
}

function readStoredLocale(): Locale {
  try {
    const val = localStorage.getItem(LOCALE_KEY)
    return val === 'en' ? 'en' : 'zh-CN'
  } catch {
    return 'zh-CN'
  }
}

interface I18nContextValue {
  locale: Locale
  setLocale: (locale: Locale) => void
  toggleLocale: () => void
  t: (key: string, fallback?: string) => string
}

const fallbackTranslate = (locale: Locale) => (key: string, fallback?: string): string =>
  DICTIONARY[locale][key] ?? DICTIONARY['zh-CN'][key] ?? fallback ?? key

const I18nContext = createContext<I18nContextValue>({
  locale: 'zh-CN',
  setLocale: () => {},
  toggleLocale: () => {},
  t: fallbackTranslate('zh-CN'),
})

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readStoredLocale)

  useEffect(() => {
    document.documentElement.lang = locale
    try {
      localStorage.setItem(LOCALE_KEY, locale)
    } catch {
      // ignore storage errors
    }
  }, [locale])

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next)
  }, [])

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === 'zh-CN' ? 'en' : 'zh-CN'))
  }, [])

  const t = useCallback(
    (key: string, fallback?: string) =>
      DICTIONARY[locale][key] ?? DICTIONARY['zh-CN'][key] ?? fallback ?? key,
    [locale]
  )

  return (
    <I18nContext.Provider value={{ locale, setLocale, toggleLocale, t }}>
      {children}
    </I18nContext.Provider>
  )
}

export function useI18n() {
  return useContext(I18nContext)
}
