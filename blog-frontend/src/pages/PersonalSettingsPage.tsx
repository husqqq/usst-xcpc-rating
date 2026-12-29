import { ReaderSettings } from '../components/ReaderSettings'
import type { ModuleKey } from '../types'

const modules: Record<ModuleKey, string> = {
  moments: '杂谈', music: '歌单', bangumi: '追番', about: '关于',
  archives: '文章归档 / 分类 / 标签', social: '社交图标', stats: '数据统计栏',
}
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Camera,
  Check,
  KeyRound,
  Lock,
  Music,
  Palette,
  Plus,
  Save,
  Trash2,
  Tv,
  Upload,
  User as UserIcon,
} from 'lucide-react'
import { api, COVER_PRESETS, resolveAssetUrl } from '../api'
import { HeroCover } from '../components/HeroCover'
import { TwoColumnLayout } from '../components/TwoColumnLayout'
import { sanitizeCustomFont } from '../customFont'
import { useAuth } from '../context/AuthContext'
import { useKoharu } from '../context/KoharuContext'
import type {
  BangumiItem,
  BlogSocialLinks,
  BlogThemeConfig,
  ClickEffectMode,
  PageBgMode,
  PlaylistItem,
} from '../types'

const ACCENT_SWATCHES = [
  { name: '春樱粉', hex: '#e9546b' },
  { name: '晴空蓝', hex: '#38a1db' },
  { name: '紫藤紫', hex: '#9333ea' },
  { name: '珊瑚橘', hex: '#ec8c69' },
  { name: '青柠绿', hex: '#14b8a6' },
  { name: '玫红', hex: '#db2777' },
]

type TabId = 'theme' | 'profile' | 'music' | 'bangumi' | 'account'

export function PersonalSettingsPage() {
  const { user, myProfile, profileLoading, refreshMyProfile, refreshMe, setMyProfile } = useAuth()
  const { syncFromProfile, setActiveSpaceTheme, setClickEffect, clickEffect, wave, fontFamily, fontScale, customFont, ambientEffect } = useKoharu()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = (searchParams.get('tab') as TabId) || 'theme'

  const [nickname, setNickname] = useState('')
  const [siteTitle, setSiteTitle] = useState('')
  const [siteSubtitle, setSiteSubtitle] = useState('')
  const [bio, setBio] = useState('')
  const [aboutMd, setAboutMd] = useState('')
  const [heroCover, setHeroCover] = useState('preset:sakura-spring')
  const [social, setSocial] = useState<BlogSocialLinks>({})
  const [themeCfg, setThemeCfg] = useState<BlogThemeConfig>({
    bg_mode: 'default',
    bg_image_url: null,
    bg_blur: 6,
    bg_opacity: 0.16,
    accent_color: '#e9546b',
    default_mode: 'light',
    click_effect: 'sakura',
    petals_enabled: true,
    wave_enabled: true,
  })
  const [playlist, setPlaylist] = useState<PlaylistItem[]>([])
  const [bangumi, setBangumi] = useState<BangumiItem[]>([])

  // Quick-add song & bangumi inputs
  const [songTitle, setSongTitle] = useState('')
  const [songArtist, setSongArtist] = useState('')
  const [songAudio, setSongAudio] = useState('')
  const [songNote, setSongNote] = useState('')

  const [bgTitle, setBgTitle] = useState('')
  const [bgStatus, setBgStatus] = useState<'watching' | 'watched' | 'wish'>('watching')
  const [bgScore, setBgScore] = useState(9)
  const [bgProgress, setBgProgress] = useState('12/12')
  const [bgComment, setBgComment] = useState('')

  // Account password form
  const [curPwd, setCurPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [pwdMsg, setPwdMsg] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [loadedProfile, setLoadedProfile] = useState<typeof myProfile>(null)
  const ready = !profileLoading && !!myProfile && myProfile.user_id === user?.id && loadedProfile === myProfile
  useEffect(() => {
    setLoadedProfile(myProfile)
    if (!myProfile) return
    setNickname(myProfile.nickname || '')
    setSiteTitle(myProfile.site_title || '')
    setSiteSubtitle(myProfile.site_subtitle || '')
    setBio(myProfile.bio || '')
    setAboutMd(myProfile.about_md || '')
    setHeroCover(myProfile.hero_cover_url || 'preset:sakura-spring')
    setSocial(myProfile.social_links || {})
    setThemeCfg({
      bg_mode: 'default',
      bg_blur: 6,
      bg_opacity: 0.16,
      accent_color: '#e9546b',
      default_mode: 'light',
      click_effect: 'sakura',
      petals_enabled: true,
      wave_enabled: true,
      ...(myProfile.theme_config || {}),
    })
    setPlaylist(myProfile.playlist || [])
    setBangumi(myProfile.bangumi || [])
  }, [myProfile])

  // Live preview of theme changes right on the settings page!
  useEffect(() => {
    setActiveSpaceTheme(themeCfg)
    return () => setActiveSpaceTheme(null)
  }, [themeCfg, setActiveSpaceTheme])

  const saveAll = async (override?: { playlist?: PlaylistItem[]; bangumi?: BangumiItem[] }) => {
    if (!ready || saving) return
    setSaving(true)
    setError(null)
    setMsg(null)
    try {
      const updated = await api.updateMyBlogProfile({
        nickname: nickname.trim() || null,
        site_title: siteTitle.trim() || null,
        site_subtitle: siteSubtitle.trim() || null,
        bio: bio.trim(),
        about_md: aboutMd,
        hero_cover_url: heroCover.trim() || null,
        social_links: Object.fromEntries(Object.entries(social).filter(([, v]) => v && v.trim())),
        theme_config: {
          ...themeCfg, font_family: fontFamily, font_scale: fontScale, custom_font: sanitizeCustomFont(customFont) || null,
          ambient_effect: ambientEffect, petals_enabled: ambientEffect === 'sakura',
          click_effect: clickEffect, wave_enabled: wave,
        },
        playlist: (override?.playlist ?? playlist).map(item => ({ ...item, note: item.note ?? '' })),
        bangumi: override?.bangumi ?? bangumi,
      })
      setMyProfile(updated)
      syncFromProfile(updated.theme_config, updated.updated_at)
      setMsg('个人主页与样式配置已保存，访问你的个人主页立即生效 ✨')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const uploadImg = async (file: File, target: 'hero' | 'bg' | 'avatar') => {
    setUploading(true)
    setError(null)
    try {
      if (target === 'avatar') {
        await api.uploadAvatar(file)
        await refreshMe()
        setMsg('头像已更新')
      } else {
        const res = await api.uploadImage(file)
        if (target === 'hero') setHeroCover(res.url)
        else setThemeCfg((prev) => ({ ...prev, bg_mode: 'wallpaper', bg_image_url: res.url }))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      setUploading(false)
    }
  }

  const submitPwd = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwdMsg(null)
    setError(null)
    try {
      await api.changePassword(curPwd, newPwd)
      setCurPwd('')
      setNewPwd('')
      setPwdMsg('密码修改成功，请使用新密码登录。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '修改密码失败')
    }
  }

  const cover = (
    <HeroCover coverUrl={heroCover} compact>
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-3xl font-extrabold sm:text-4xl">
        个人主页与账号设置
      </h1>
      <p className="motion-rise shadow-text mt-2 text-sm text-white/90" style={{ '--i': 1 } as React.CSSProperties}>
        自由定制你的头图、背景壁纸、主题色、点击动效、个人歌单与追番墙
      </p>
    </HeroCover>
  )

  if (profileLoading || (user && myProfile?.user_id === user.id && !ready)) {
    return (
      <TwoColumnLayout cover={cover}>
        <div role="status" className="koharu-surface mx-auto h-64 max-w-4xl animate-pulse rounded-2xl p-8">正在加载个人设置…</div>
      </TwoColumnLayout>
    )
  }

  if (!user) {
    return (
      <TwoColumnLayout cover={cover}>
        <div className="koharu-surface mx-auto max-w-md rounded-2xl p-10 text-center">
          <Lock className="mx-auto h-10 w-10 text-[hsl(var(--primary))]" />
          <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]">请先登录后再自定义主页</p>
          <Link to="/login" className="btn-shoka mt-5 inline-flex rounded-full px-6 py-2 text-xs font-semibold">
            去登录
          </Link>
        </div>
      </TwoColumnLayout>
    )
  }

  if (!ready) {
    return (
      <TwoColumnLayout cover={cover}>
        <div role="alert" className="koharu-surface rounded-2xl p-8 text-center">
          个人设置加载失败 <button className="btn-shoka" onClick={() => void refreshMyProfile()}>重新加载</button>
        </div>
      </TwoColumnLayout>
    )
  }

  const myKey = user.student_id || user.username
  const avatarSrc = resolveAssetUrl(user.avatar_url)

  const navTabs: { id: TabId; label: string; icon: typeof Palette }[] = [
    { id: 'theme', label: '主题与主页模块', icon: Palette },
    { id: 'profile', label: '个人资料与关于', icon: UserIcon },
    { id: 'music', label: '我的歌单', icon: Music },
    { id: 'bangumi', label: '我的追番', icon: Tv },
    { id: 'account', label: '账号与密码', icon: KeyRound },
  ]

  return (
    <TwoColumnLayout cover={cover}>
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Top Tabs + Save */}
        <div className="koharu-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5">
          <div className="flex flex-wrap gap-1.5">
            {navTabs.map((t) => {
              const Icon = t.icon
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSearchParams(t.id === 'theme' ? {} : { tab: t.id })}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    tab === t.id
                      ? 'btn-shoka shadow-xs'
                      : 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--primary))]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" /> {t.label}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-2">
            <Link
              to={`/u/${encodeURIComponent(myKey)}`}
              className="rounded-full border border-[hsl(var(--border))] px-3.5 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
            >
              预览我的主页 →
            </Link>
            {tab !== 'account' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveAll()}
                className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
              >
                <Save className="h-3.5 w-3.5" /> {saving ? '保存中...' : '保存设置'}
              </button>
            )}
          </div>
        </div>

        {msg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-600 dark:text-emerald-300">
            <Check className="h-4 w-4" /> {msg}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-500">
            {error}
          </div>
        )}

        {/* TAB 1: Hero Cover + Page Background Style + Accent + Click Effect */}
        {tab === 'theme' && (
          <div className="koharu-surface space-y-6 rounded-2xl p-6">
            <div className="space-y-3">
              <h2 className="font-koharu-round text-base font-bold">1. 主页头图（Hero Banner）</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {COVER_PRESETS.map((p) => {
                  const selected = heroCover === `preset:${p.key}`
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => setHeroCover(`preset:${p.key}`)}
                      className={`group relative overflow-hidden rounded-xl border-2 text-left transition ${
                        selected ? 'border-[hsl(var(--primary))] shadow-md' : 'border-transparent opacity-85 hover:opacity-100'
                      }`}
                    >
                      <img src={p.url} alt={p.name} className="h-24 w-full object-cover" />
                      <div className="bg-[hsl(var(--card))] px-2.5 py-1.5">
                        <p className="text-xs font-bold">{p.name}</p>
                        <p className="text-xs text-[hsl(var(--muted-foreground))]">{p.tag}</p>
                      </div>
                    </button>
                  )
                })}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-4 py-2 text-xs font-semibold hover:text-[hsl(var(--primary))]">
                <Upload className="h-3.5 w-3.5" /> {uploading ? '上传中...' : '上传自定义头图（支持 JPG/PNG/WebP/GIF）'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void uploadImg(f, 'hero')
                  }}
                />
              </label>
            </div>

            <div className="space-y-3 border-t border-[hsl(var(--border))] pt-5">
              <h2 className="font-koharu-round text-base font-bold">2. 页面背景样式（实时预览）</h2>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {(
                  [
                    { id: 'default', label: '纯净樱白/夜樱' },
                    { id: 'sakura-mesh', label: '樱雾流光渐变' },
                    { id: 'dots', label: '樱花细腻波点' },
                    { id: 'wallpaper', label: '自定义壁纸背景' },
                  ] as { id: PageBgMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setThemeCfg((prev) => ({ ...prev, bg_mode: m.id }))}
                    className={`rounded-xl py-2.5 text-xs font-semibold transition ${
                      themeCfg.bg_mode === m.id ? 'btn-shoka shadow-xs' : 'bg-[hsl(var(--muted))] hover:text-[hsl(var(--primary))]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {themeCfg.bg_mode === 'wallpaper' && (
                <div className="space-y-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="btn-shoka inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold">
                      <Upload className="h-3.5 w-3.5" /> 上传背景壁纸图片
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          e.target.value = ''
                          if (f) void uploadImg(f, 'bg')
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setThemeCfg((prev) => ({ ...prev, bg_image_url: heroCover }))
                      }
                      className="rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 text-xs font-medium hover:text-[hsl(var(--primary))]"
                    >
                      使用当前头图作为壁纸
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="space-y-1 text-xs">
                      <span>背景模糊度：{themeCfg.bg_blur ?? 6}px</span>
                      <input
                        type="range"
                        min={0}
                        max={24}
                        value={themeCfg.bg_blur ?? 6}
                        onChange={(e) => setThemeCfg((p) => ({ ...p, bg_blur: Number(e.target.value) }))}
                        className="w-full accent-[#e9546b]"
                      />
                    </label>
                    <label className="space-y-1 text-xs">
                      <span>背景透明度：{Math.round((themeCfg.bg_opacity ?? 0.16) * 100)}%</span>
                      <input
                        type="range"
                        min={5}
                        max={60}
                        value={Math.round((themeCfg.bg_opacity ?? 0.16) * 100)}
                        onChange={(e) => setThemeCfg((p) => ({ ...p, bg_opacity: Number(e.target.value) / 100 }))}
                        className="w-full accent-[#e9546b]"
                      />
                    </label>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-5 border-t border-[hsl(var(--border))] pt-5 sm:grid-cols-2">
              <div className="space-y-2.5">
                <h2 className="font-koharu-round text-base font-bold">3. 主页主题强调色</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {ACCENT_SWATCHES.map((s) => (
                    <button
                      key={s.hex}
                      type="button"
                      onClick={() => setThemeCfg((p) => ({ ...p, accent_color: s.hex }))}
                      title={s.name}
                      style={{ backgroundColor: s.hex }}
                      className={`h-8 w-8 rounded-full transition hover:scale-110 ${
                        themeCfg.accent_color === s.hex ? 'ring-2 ring-offset-2 ring-[hsl(var(--foreground))]' : ''
                      }`}
                    />
                  ))}
                  <input
                    type="color"
                    value={themeCfg.accent_color || '#e9546b'}
                    onChange={(e) => setThemeCfg((p) => ({ ...p, accent_color: e.target.value }))}
                    className="h-8 w-8 cursor-pointer rounded-full border-0 bg-transparent"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <h2 className="font-koharu-round text-base font-bold">4. 默认点击动效</h2>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'sakura', label: '樱花绽放' },
                      { id: 'sparkle', label: '星光烟花' },
                      { id: 'hearts', label: '樱色爱心' },
                      { id: 'ripple', label: '水波涟漪' },
                      { id: 'off', label: '关闭' },
                    ] as { id: ClickEffectMode; label: string }[]
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setThemeCfg((p) => ({ ...p, click_effect: c.id }))
                        setClickEffect(c.id)
                      }}
                      className={`rounded-xl py-2 text-xs font-semibold ${
                        clickEffect === c.id ? 'btn-shoka' : 'bg-[hsl(var(--muted))]'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="space-y-4">
              <h2 className="font-bold">5. 我的阅读偏好</h2>
              <p className="text-sm">仅影响你自己的阅读体验。本机即时生效，保存后同步到账户。</p>
              <ReaderSettings />
              <label className="block font-bold">6. 主页公告
                <textarea className="mt-2 block w-full rounded-xl bg-[hsl(var(--muted))] p-3 font-normal"
                  maxLength={240} placeholder="留空则不显示公告" value={themeCfg.announcement ?? ''}
                  onChange={e => setThemeCfg({ ...themeCfg, announcement: e.target.value || null })} />
                <span className="block text-right text-xs font-normal">{themeCfg.announcement?.length ?? 0}/240</span>
              </label>
              <fieldset className="space-y-3">
                <legend className="font-bold">7. 主页模块显示开关</legend>
                {(Object.keys(modules) as ModuleKey[]).map(key => (
                  <label key={key} className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    {modules[key]}
                    <input type="checkbox" role="switch" checked={themeCfg.visible_modules?.[key] !== false}
                      className="h-6 w-11 shrink-0 appearance-none rounded-full bg-slate-400 p-1 transition before:block before:size-4 before:rounded-full before:bg-white before:transition checked:bg-[hsl(var(--primary))] checked:before:translate-x-5"
                      onChange={e => setThemeCfg({ ...themeCfg, visible_modules: { ...themeCfg.visible_modules, [key]: e.target.checked } })} />
                  </label>
                ))}
              </fieldset>
            </div>
          </div>
        )}

        {/* TAB 2: Profile, Bio, Social Links, About Markdown */}
        {tab === 'profile' && (
          <div className="koharu-surface space-y-5 rounded-2xl p-6">
            <div className="flex items-center gap-4">
              {avatarSrc ? (
                <img src={avatarSrc} alt="" className="h-16 w-16 rounded-full object-cover ring-2 ring-[hsl(var(--primary)/0.4)]" />
              ) : (
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-[#ed6ea0] to-[#ec8c69] text-xl font-bold text-white">
                  {(nickname || user.display_name).slice(0, 1)}
                </span>
              )}
              <label className="btn-shoka inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold">
                <Camera className="h-3.5 w-3.5" /> 更换头像
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void uploadImg(f, 'avatar')
                  }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[hsl(var(--muted-foreground))]">博客昵称</span>
                <input
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={user.display_name}
                  className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2 text-sm"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-[hsl(var(--muted-foreground))]">个人主页标题</span>
                <input
                  type="text"
                  value={siteTitle}
                  onChange={(e) => setSiteTitle(e.target.value)}
                  placeholder="例如：林月物语 / 知行的算法花园"
                  className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2 text-sm"
                />
              </label>
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="font-semibold text-[hsl(var(--muted-foreground))]">个人简介（侧栏展示，可用 / 分隔）</span>
                <input
                  type="text"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="ACM / DP / ACG / 深色模式强迫症 / INFP"
                  className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2 text-sm"
                />
              </label>
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="font-semibold text-[hsl(var(--muted-foreground))]">主页头图副标题</span>
                <input
                  type="text"
                  value={siteSubtitle}
                  onChange={(e) => setSiteSubtitle(e.target.value)}
                  placeholder="例如：Stay Hungry, Keep ACing"
                  className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2 text-sm"
                />
              </label>
            </div>

            <div className="space-y-3 border-t border-[hsl(var(--border))] pt-4">
              <h3 className="text-xs font-bold text-[hsl(var(--muted-foreground))]">社交图标链接（显示在侧栏头像下方）</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(
                  [
                    ['github', 'GitHub URL'],
                    ['bilibili', 'Bilibili 主页 URL'],
                    ['netease', '网易云音乐 URL'],
                    ['codeforces', 'Codeforces 主页 URL'],
                    ['email', '联系邮箱 (example@usst.edu.cn)'],
                    ['website', '个人网站 URL'],
                  ] as [keyof BlogSocialLinks, string][]
                ).map(([k, ph]) => (
                  <input
                    key={k}
                    type="text"
                    value={social[k] || ''}
                    onChange={(e) => setSocial((prev) => ({ ...prev, [k]: e.target.value }))}
                    placeholder={ph}
                    className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs"
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-[hsl(var(--border))] pt-4">
              <h3 className="text-xs font-bold text-[hsl(var(--muted-foreground))]">「关于我」页面正文（Markdown）</h3>
              <textarea
                rows={6}
                value={aboutMd}
                onChange={(e) => setAboutMd(e.target.value)}
                placeholder="## 关于我&#10;&#10;介绍你的算法方向、喜欢的番剧、技术栈..."
                className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3.5 font-mono text-xs leading-6"
              />
            </div>
          </div>
        )}

        {/* TAB 3: Music Playlist */}
        {tab === 'music' && (
          <div className="koharu-surface space-y-5 rounded-2xl p-6">
            <h2 className="font-koharu-round text-base font-bold">管理我的个人歌单（同步至「歌单」页与悬浮播放器）</h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input value={songTitle} onChange={(e) => setSongTitle(e.target.value)} placeholder="歌名 *" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs" />
              <input value={songArtist} onChange={(e) => setSongArtist(e.target.value)} placeholder="歌手 *" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs" />
              <input value={songAudio} onChange={(e) => setSongAudio(e.target.value)} placeholder="音频 MP3 URL（留空使用内置氛围旋律）" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs" />
              <input value={songNote} onChange={(e) => setSongNote(e.target.value)} placeholder="推荐语 / 备注" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs" />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!songTitle.trim()) return
                const next: PlaylistItem[] = [
                  ...playlist,
                  {
                    id: String(Date.now()),
                    title: songTitle.trim(),
                    artist: songArtist.trim() || '未知歌手',
                    audio_url: songAudio.trim() || null,
                    note: songNote.trim(),
                  },
                ]
                setPlaylist(next)
                setSongTitle('')
                setSongArtist('')
                setSongAudio('')
                setSongNote('')
                void saveAll({ playlist: next })
              }}
              className="btn-shoka inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" /> 添加并保存
            </button>

            <div className="space-y-2">
              {playlist.map((s) => (
                <div key={s.id} className="flex items-center justify-between rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-2.5 text-xs">
                  <div>
                    <p className="font-bold">{s.title} · {s.artist}</p>
                    {s.note && <p className="text-[hsl(var(--muted-foreground))]">{s.note}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = playlist.filter((x) => x.id !== s.id)
                      setPlaylist(next)
                      void saveAll({ playlist: next })
                    }}
                    className="text-rose-500 hover:opacity-80"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: Bangumi */}
        {tab === 'bangumi' && (
          <div className="koharu-surface space-y-5 rounded-2xl p-6">
            <h2 className="font-koharu-round text-base font-bold">管理我的追番 / 书影音</h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input value={bgTitle} onChange={(e) => setBgTitle(e.target.value)} placeholder="番剧 / 作品名 *" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs" />
              <select value={bgStatus} onChange={(e) => setBgStatus(e.target.value as 'watching' | 'watched' | 'wish')} className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs">
                <option value="watching">在看</option>
                <option value="watched">看过</option>
                <option value="wish">想看</option>
              </select>
              <input type="number" min={1} max={10} value={bgScore} onChange={(e) => setBgScore(Number(e.target.value))} placeholder="评分 (1-10)" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs" />
              <input value={bgProgress} onChange={(e) => setBgProgress(e.target.value)} placeholder="进度如 12/12" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs" />
              <input value={bgComment} onChange={(e) => setBgComment(e.target.value)} placeholder="一句话安利 / 短评" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs sm:col-span-2" />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!bgTitle.trim()) return
                const next: BangumiItem[] = [
                  ...bangumi,
                  {
                    id: String(Date.now()),
                    title: bgTitle.trim(),
                    status: bgStatus,
                    score: Math.min(10, Math.max(1, bgScore)),
                    progress: bgProgress.trim(),
                    comment: bgComment.trim(),
                    tags: [],
                  },
                ]
                setBangumi(next)
                setBgTitle('')
                setBgComment('')
                void saveAll({ bangumi: next })
              }}
              className="btn-shoka inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" /> 添加并保存
            </button>

            <div className="space-y-2">
              {bangumi.map((b) => (
                <div key={b.id} className="flex items-center justify-between rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-2.5 text-xs">
                  <div>
                    <p className="font-bold">{b.title} · ★{b.score} ({b.progress})</p>
                    {b.comment && <p className="text-[hsl(var(--muted-foreground))]">{b.comment}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = bangumi.filter((x) => x.id !== b.id)
                      setBangumi(next)
                      void saveAll({ bangumi: next })
                    }}
                    className="text-rose-500 hover:opacity-80"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 5: Account Security */}
        {tab === 'account' && (
          <form onSubmit={submitPwd} className="koharu-surface space-y-4 rounded-2xl p-6">
            <h2 className="font-koharu-round text-base font-bold">账号信息与密码修改</h2>
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              当前账号：<strong>{user.display_name}</strong>（{user.student_id || user.username}）· 与 USST XCPC Rating 共用集训队账号体系
            </p>
            <div className="grid max-w-md gap-3">
              <input
                type="password"
                value={curPwd}
                onChange={(e) => setCurPwd(e.target.value)}
                required
                placeholder="当前密码"
                className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2.5 text-sm"
              />
              <input
                type="password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                required
                minLength={6}
                placeholder="新密码（至少 6 位）"
                className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3.5 py-2.5 text-sm"
              />
            </div>
            {pwdMsg && <p className="text-xs font-medium text-emerald-600">{pwdMsg}</p>}
            <button type="submit" className="btn-shoka rounded-full px-5 py-2 text-xs font-semibold">
              更新密码
            </button>
          </form>
        )}
      </div>
    </TwoColumnLayout>
  )
}
