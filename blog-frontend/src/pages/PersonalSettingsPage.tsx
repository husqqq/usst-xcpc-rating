import { ReaderSettings } from '../components/ReaderSettings'
import type { ModuleKey } from '../types'

const modules: Record<ModuleKey, string> = {
  moments: '杂谈', music: '歌单', bangumi: '追番', about: '关于',
  archives: '文章归档 / 分类 / 标签', social: '社交图标', stats: '数据统计栏',
}
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Camera,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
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
  BlogProfile,
  BlogProfilePatch,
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

type TabId = 'theme' | 'profile' | 'music' | 'bangumi'

const defaultTheme: BlogThemeConfig = {
  bg_mode: 'default', bg_image_url: null, bg_blur: 6, bg_opacity: 0.16,
  accent_color: '#e9546b', default_mode: 'light', wave_enabled: true, announcement: null,
}

function themeChanges(before: BlogThemeConfig, after: BlogThemeConfig) {
  const changes: BlogThemeConfig = {}
  for (const key of ['bg_mode', 'bg_image_url', 'bg_blur', 'bg_opacity', 'accent_color', 'default_mode', 'wave_enabled', 'announcement'] as const) {
    if (before[key] !== after[key]) Object.assign(changes, { [key]: after[key] })
  }
  for (const key of Object.keys(modules) as ModuleKey[]) {
    const enabled = after.visible_modules?.[key] !== false
    if (enabled !== (before.visible_modules?.[key] !== false)) {
      changes.visible_modules ??= {}
      changes.visible_modules[key] = enabled
    }
  }
  return changes
}

function canonicalSocialLinks(links?: BlogSocialLinks | null): Record<string, string> {
  if (!links) return {}
  const entries = Object.entries(links)
    .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : ''] as const)
    .filter(([, v]) => v.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))
  return Object.fromEntries(entries)
}

function sameSocialLinks(a?: BlogSocialLinks | null, b?: BlogSocialLinks | null): boolean {
  return JSON.stringify(canonicalSocialLinks(a)) === JSON.stringify(canonicalSocialLinks(b))
}

function normalizeProfile(profile: BlogProfile) {
  return {
    nickname: profile.nickname?.trim() || null,
    site_title: profile.site_title?.trim() || null,
    site_subtitle: profile.site_subtitle?.trim() || null,
    bio: profile.bio.trim(),
    about_md: profile.about_md,
    hero_cover_url: profile.hero_cover_url?.trim() || null,
    social_links: canonicalSocialLinks(profile.social_links),
    playlist: profile.playlist.map(item => ({ ...item, note: item.note ?? '' })),
    bangumi: profile.bangumi,
  }
}

function sanitizeHttpUrl(url?: string | null): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed
  return null
}

function normalizeBangumiStatus(raw: unknown): 'watching' | 'watched' | 'wish' {
  if (raw === 'watching' || raw === 'watched' || raw === 'wish') return raw
  if (raw === '在看') return 'watching'
  if (raw === '看过' || raw === '已看') return 'watched'
  if (raw === '想看') return 'wish'
  return 'watching'
}

function parseBulkBangumi(rawText: string): BangumiItem[] {
  const trimmed = rawText.trim()
  if (!trimmed) throw new Error('请输入 JSON 数组或管道符分隔的追番记录')

  if (trimmed.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error('JSON 格式有误，请检查语法')
    }
    if (!Array.isArray(parsed)) throw new Error('JSON 根节点必须是数组')
    const out: BangumiItem[] = []
    parsed.forEach((row, idx) => {
      if (!row || typeof row !== 'object') return
      const r = row as Record<string, unknown>
      const title = typeof r.title === 'string' ? r.title.trim() : ''
      if (!title) return
      const rawScore = Number(r.score)
      const score = Number.isFinite(rawScore) ? Math.min(10, Math.max(1, Math.round(rawScore))) : 8
      out.push({
        id: `${Date.now()}-${idx}`,
        title,
        status: normalizeBangumiStatus(r.status),
        score,
        progress: typeof r.progress === 'string' ? r.progress.trim() : '',
        comment: typeof r.comment === 'string' ? r.comment.trim() : '',
        cover_url: typeof r.cover_url === 'string' && r.cover_url.trim() ? r.cover_url.trim() : null,
        bangumi_url: typeof r.bangumi_url === 'string' && r.bangumi_url.trim() ? r.bangumi_url.trim() : null,
        tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [],
      })
    })
    if (out.length === 0) throw new Error('JSON 数组中没有包含有效 title 的追番条目')
    return out
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const out: BangumiItem[] = []
  lines.forEach((line, idx) => {
    const parts = line.split('|').map((p) => p.trim())
    const title = parts[0] || ''
    if (!title) return
    const rawScore = parts[2] ? Number(parts[2]) : 8
    const score = Number.isFinite(rawScore) ? Math.min(10, Math.max(1, Math.round(rawScore))) : 8
    out.push({
      id: `${Date.now()}-${idx}`,
      title,
      status: normalizeBangumiStatus(parts[1]),
      score,
      progress: parts[3] || '',
      comment: parts[4] || '',
      cover_url: parts[5] || null,
      bangumi_url: parts[6] || null,
      tags: [],
    })
  })
  if (out.length === 0) throw new Error('未解析到有效的追番条目，请检查格式')
  return out
}

function adoptIfUnchanged<T>(submitted: T, updated: T) {
  return (current: T) => current === submitted ? updated : current
}

export function PersonalSettingsPage() {
  const { sessionVersion } = useAuth()
  return <SettingsForm key={sessionVersion} />
}

function SettingsForm() {
  const { user, myProfile, profileLoading, refreshMyProfile, avatarUploading, uploadAvatar } = useAuth()
  const { dirtyReaderFields, readerVersion, profileSaving, commitProfilePatch, setActiveSpaceTheme, setClickEffect, clickEffect, wave, fontFamily, fontScale, customFont, ambientEffect } = useKoharu()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const tab: TabId = rawTab === 'profile' || rawTab === 'music' || rawTab === 'bangumi' ? rawTab : 'theme'

  const [nickname, setNickname] = useState('')
  const [siteTitle, setSiteTitle] = useState('')
  const [siteSubtitle, setSiteSubtitle] = useState('')
  const [bio, setBio] = useState('')
  const [aboutMd, setAboutMd] = useState('')
  const [heroCover, setHeroCover] = useState('')
  const displayedCover = heroCover || 'preset:sakura-spring'
  const [social, setSocial] = useState<BlogSocialLinks>({})
  const [themeCfg, setThemeCfg] = useState<BlogThemeConfig>(defaultTheme)
  const [playlist, setPlaylist] = useState<PlaylistItem[]>([])
  const [bangumi, setBangumi] = useState<BangumiItem[]>([])
  const socialRef = useRef(social)
  socialRef.current = social
  const playlistRef = useRef(playlist)
  playlistRef.current = playlist
  const bangumiRef = useRef(bangumi)
  bangumiRef.current = bangumi
  const collectionBasesRef = useRef<{
    social_links: { updatedAt: string | null }
    playlist: { updatedAt: string | null }
    bangumi: { updatedAt: string | null }
  }>({
    social_links: { updatedAt: null },
    playlist: { updatedAt: null },
    bangumi: { updatedAt: null },
  })

  // Quick-add song & bangumi inputs
  const [songTitle, setSongTitle] = useState('')
  const [songArtist, setSongArtist] = useState('')
  const [songCover, setSongCover] = useState('')
  const [songAudio, setSongAudio] = useState('')
  const [songNote, setSongNote] = useState('')
  const [songLyrics, setSongLyrics] = useState('')

  const [bgTitle, setBgTitle] = useState('')
  const [bgStatus, setBgStatus] = useState<'watching' | 'watched' | 'wish'>('watching')
  const [bgScore, setBgScore] = useState(9)
  const [bgProgress, setBgProgress] = useState('12/12')
  const [bgComment, setBgComment] = useState('')
  const [bgCover, setBgCover] = useState('')
  const [bgUrl, setBgUrl] = useState('')
  const [bulkImportOpen, setBulkImportOpen] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const [bulkError, setBulkError] = useState<string | null>(null)

  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const uploadingCountRef = useRef(0)
  const [uploadingCount, setUploadingCount] = useState(0)
  const uploading = uploadingCount > 0
  const heroSelectionSeqRef = useRef(0)
  const bgSelectionSeqRef = useRef(0)
  const songCoverSeqRef = useRef(0)
  const bgCoverSeqRef = useRef(0)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const dirty = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [loadedProfile, setLoadedProfile] = useState<typeof myProfile>(null)
  const ready = !profileLoading && !!myProfile && myProfile.user_id === user?.id && loadedProfile?.user_id === myProfile.user_id
  useEffect(() => {
    if (!myProfile) return
    if (!loadedProfile || loadedProfile.user_id !== myProfile.user_id) {
      dirty.current = false
      setLoadedProfile(myProfile)
      collectionBasesRef.current = {
        social_links: { updatedAt: myProfile.updated_at },
        playlist: { updatedAt: myProfile.updated_at },
        bangumi: { updatedAt: myProfile.updated_at },
      }
      setNickname(myProfile.nickname || '')
      setSiteTitle(myProfile.site_title || '')
      setSiteSubtitle(myProfile.site_subtitle || '')
      setBio(myProfile.bio || '')
      setAboutMd(myProfile.about_md || '')
      setHeroCover(myProfile.hero_cover_url || '')
      setSocial(myProfile.social_links || {})
      setThemeCfg({ ...defaultTheme, ...myProfile.theme_config })
      setPlaylist(myProfile.playlist || [])
      setBangumi(myProfile.bangumi || [])
      return
    }
    if (loadedProfile === myProfile) return
    const prev = loadedProfile
    const prevTheme = { ...defaultTheme, ...prev.theme_config }
    setLoadedProfile(myProfile)
    setNickname(current => current === (prev.nickname || '') ? (myProfile.nickname || '') : current)
    setSiteTitle(current => current === (prev.site_title || '') ? (myProfile.site_title || '') : current)
    setSiteSubtitle(current => current === (prev.site_subtitle || '') ? (myProfile.site_subtitle || '') : current)
    setBio(current => current === (prev.bio || '') ? (myProfile.bio || '') : current)
    setAboutMd(current => current === (prev.about_md || '') ? (myProfile.about_md || '') : current)
    setHeroCover(current => current === (prev.hero_cover_url || '') ? (myProfile.hero_cover_url || '') : current)
    if (sameSocialLinks(socialRef.current, prev.social_links)) {
      collectionBasesRef.current.social_links = { updatedAt: myProfile.updated_at }
      setSocial(myProfile.social_links || {})
    }
    if (JSON.stringify(playlistRef.current) === JSON.stringify(prev.playlist || [])) {
      collectionBasesRef.current.playlist = { updatedAt: myProfile.updated_at }
      setPlaylist(myProfile.playlist || [])
    }
    if (JSON.stringify(bangumiRef.current) === JSON.stringify(prev.bangumi || [])) {
      collectionBasesRef.current.bangumi = { updatedAt: myProfile.updated_at }
      setBangumi(myProfile.bangumi || [])
    }
    setThemeCfg(current => {
      const edits = themeChanges(prevTheme, current)
      return {
        ...defaultTheme, ...myProfile.theme_config, ...edits,
        visible_modules: { ...myProfile.theme_config.visible_modules, ...edits.visible_modules },
      }
    })
  }, [myProfile, loadedProfile])

  // Live preview of theme changes right on the settings page!
  useEffect(() => {
    setActiveSpaceTheme(themeCfg)
    return () => setActiveSpaceTheme(null)
  }, [themeCfg, setActiveSpaceTheme])

  const profileSavingRef = useRef(profileSaving)
  profileSavingRef.current = profileSaving
  const avatarUploadingRef = useRef(avatarUploading)
  avatarUploadingRef.current = avatarUploading
  const isSaving = saving || profileSaving
  const isBusy = isSaving || uploading || avatarUploading

  const saveAll = async (override?: { playlist?: PlaylistItem[]; bangumi?: BangumiItem[] }) => {
    if (!ready || savingRef.current || profileSavingRef.current || !loadedProfile) return
    if (uploadingCountRef.current > 0 || avatarUploadingRef.current) {
      setError('图片仍在上传中，请稍候完成后再保存')
      return
    }
    const version = readerVersion()
    const before = normalizeProfile(loadedProfile)
    const submitted = normalizeProfile({
      ...loadedProfile, nickname, site_title: siteTitle, site_subtitle: siteSubtitle,
      bio, about_md: aboutMd, hero_cover_url: heroCover, social_links: social,
      playlist, bangumi, ...override,
    })
    const patch: BlogProfilePatch = {}
    for (const field of Object.keys(submitted) as (keyof typeof submitted)[]) {
      if ((override && field in override) || JSON.stringify(before[field]) !== JSON.stringify(submitted[field])) {
        Object.assign(patch, { [field]: submitted[field] })
      }
    }
    // Enforce optimistic concurrency whenever replacing whole collections/maps (social_links / playlist / bangumi)
    // using each collection's preserved base version so unrelated saves never launder stale collection edits.
    const collectionFields = (['social_links', 'playlist', 'bangumi'] as const).filter((f) => f in patch)
    if (collectionFields.length > 0) {
      const staleBase = collectionFields
        .map((f) => collectionBasesRef.current[f])
        .find((b) => b.updatedAt !== loadedProfile.updated_at)
      const targetBase = staleBase ?? collectionBasesRef.current[collectionFields[0]]
      if (targetBase.updatedAt) {
        patch.expected_updated_at = targetBase.updatedAt
      } else {
        patch.expect_uninitialized = true
      }
    }

    const baseline = { ...defaultTheme, ...loadedProfile.theme_config }
    const theme = themeChanges(baseline, {
      ...themeCfg, wave_enabled: baseline.wave_enabled,
    })
    const reader = {
      font_family: fontFamily, font_scale: fontScale, custom_font: sanitizeCustomFont(customFont) || null,
      ambient_effect: ambientEffect, click_effect: clickEffect, wave_enabled: wave,
    }
    const baselineReader = {
      font_family: baseline.font_family ?? 'rounded',
      font_scale: baseline.font_scale ?? 'standard',
      custom_font: sanitizeCustomFont(baseline.custom_font) || null,
      ambient_effect: baseline.ambient_effect ?? (baseline.petals_enabled === false ? 'off' : 'sakura'),
      click_effect: baseline.click_effect ?? 'sakura',
      wave_enabled: baseline.wave_enabled ?? true,
    }
    const savedFields = dirtyReaderFields.filter(field =>
      Object.hasOwn(reader, field) && reader[field] !== baselineReader[field]
    )
    for (const field of savedFields) Object.assign(theme, { [field]: reader[field] })
    if (savedFields.includes('ambient_effect')) theme.petals_enabled = ambientEffect !== 'off'
    if (Object.keys(theme).length) patch.theme_config = theme

    const applyLocalForm = (updated: BlogProfile) => {
      setLoadedProfile(updated)
      setNickname(adoptIfUnchanged(nickname, updated.nickname || ''))
      setSiteTitle(adoptIfUnchanged(siteTitle, updated.site_title || ''))
      setSiteSubtitle(adoptIfUnchanged(siteSubtitle, updated.site_subtitle || ''))
      setBio(adoptIfUnchanged(bio, updated.bio))
      setAboutMd(adoptIfUnchanged(aboutMd, updated.about_md))
      setHeroCover(adoptIfUnchanged(heroCover, updated.hero_cover_url || ''))

      const socialSubmitted = social
      const socialCanAdopt =
        sameSocialLinks(socialRef.current, socialSubmitted) &&
        ('social_links' in patch || sameSocialLinks(socialSubmitted, loadedProfile.social_links))
      if (socialCanAdopt) {
        collectionBasesRef.current.social_links = { updatedAt: updated.updated_at }
        setSocial(updated.social_links)
      }

      const playlistSubmitted = override?.playlist ?? playlist
      const playlistCanAdopt =
        JSON.stringify(playlistRef.current) === JSON.stringify(playlistSubmitted) &&
        ('playlist' in patch || JSON.stringify(playlistSubmitted) === JSON.stringify(loadedProfile.playlist || []))
      if (playlistCanAdopt) {
        collectionBasesRef.current.playlist = { updatedAt: updated.updated_at }
        setPlaylist(updated.playlist)
      }

      const bangumiSubmitted = override?.bangumi ?? bangumi
      const bangumiCanAdopt =
        JSON.stringify(bangumiRef.current) === JSON.stringify(bangumiSubmitted) &&
        ('bangumi' in patch || JSON.stringify(bangumiSubmitted) === JSON.stringify(loadedProfile.bangumi || []))
      if (bangumiCanAdopt) {
        collectionBasesRef.current.bangumi = { updatedAt: updated.updated_at }
        setBangumi(updated.bangumi)
      }

      setThemeCfg(current => {
        const edits = themeChanges(themeCfg, current)
        return {
          ...defaultTheme, ...updated.theme_config, ...edits,
          visible_modules: { ...updated.theme_config.visible_modules, ...edits.visible_modules },
        }
      })
    }

    setError(null)
    if (!Object.keys(patch).length) {
      savingRef.current = true
      setSaving(true)
      try {
        const latestProfile = await commitProfilePatch({}, [], version)
        if (!mounted.current) return
        if (latestProfile) applyLocalForm(latestProfile)
        setMsg('当前没有需要保存的更改')
      } catch {
        if (mounted.current) setMsg('当前没有需要保存的更改')
      } finally {
        savingRef.current = false
        if (mounted.current) setSaving(false)
      }
      return
    }
    dirty.current = false
    savingRef.current = true
    setSaving(true)
    setMsg(null)
    try {
      const updated = await commitProfilePatch(patch, savedFields, version)
      if (!mounted.current || !updated) return
      applyLocalForm(updated)
      setMsg(dirty.current || readerVersion() !== version ? '已保存此前提交的设置，后续更改尚未保存' : '个人主页与样式配置已保存，访问你的个人主页立即生效 ✨')
    } catch (err) {
      dirty.current = true
      if (mounted.current) {
        const status = (err as { status?: number })?.status
        if (status === 409) {
          setError('保存冲突：个人资料、社交链接、歌单或追番已在其他标签页更新。你当前的修改已保留在表单中，请刷新核对后再保存。')
        } else {
          setError(err instanceof Error ? err.message : '保存失败')
        }
      }
    } finally {
      savingRef.current = false
      if (mounted.current) setSaving(false)
    }
  }

  const uploadImg = async (file: File, target: 'hero' | 'bg' | 'avatar') => {
    if (savingRef.current || profileSavingRef.current) return
    if (target === 'avatar') {
      if (avatarUploadingRef.current) return
      setError(null)
      setMsg(null)
      try {
        const updatedUser = await uploadAvatar(file)
        if (updatedUser && mounted.current) setMsg('头像已更新')
      } catch (err) {
        if (mounted.current) setError(err instanceof Error ? err.message : '图片上传失败')
      }
      return
    }
    uploadingCountRef.current += 1
    setUploadingCount(uploadingCountRef.current)
    setError(null)
    setMsg(null)
    const seq = target === 'hero'
      ? ++heroSelectionSeqRef.current
      : ++bgSelectionSeqRef.current
    try {
      const res = await api.uploadImage(file)
      if (!mounted.current) return
      if (target === 'hero') {
        if (seq !== heroSelectionSeqRef.current) return
        dirty.current = true
        setHeroCover(res.url)
      } else {
        if (seq !== bgSelectionSeqRef.current) return
        dirty.current = true
        setThemeCfg((prev) => ({ ...prev, bg_mode: 'wallpaper', bg_image_url: res.url }))
      }
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - 1)
      if (mounted.current) setUploadingCount(uploadingCountRef.current)
    }
  }

  const uploadMediaImage = async (file: File, target: 'song' | 'bangumi') => {
    if (savingRef.current || profileSavingRef.current) return
    const seq = target === 'song' ? ++songCoverSeqRef.current : ++bgCoverSeqRef.current
    uploadingCountRef.current += 1
    setUploadingCount(uploadingCountRef.current)
    setError(null)
    setMsg(null)
    try {
      const res = await api.uploadImage(file)
      if (!mounted.current) return
      if (target === 'song') {
        if (seq !== songCoverSeqRef.current) return
        dirty.current = true
        setSongCover(res.url)
      } else {
        if (seq !== bgCoverSeqRef.current) return
        dirty.current = true
        setBgCover(res.url)
      }
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - 1)
      if (mounted.current) setUploadingCount(uploadingCountRef.current)
    }
  }

  const cover = (
    <HeroCover coverUrl={displayedCover} compact>
      <h1 className="motion-rise cover-title-shadow font-koharu-round text-3xl font-extrabold sm:text-4xl">
        个人主页设置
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
  ]

  return (
    <TwoColumnLayout cover={cover}>
      <div onChangeCapture={() => { dirty.current = true }} className="mx-auto max-w-4xl space-y-6">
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
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void saveAll()}
              className="btn-shoka inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              <Save className="h-3.5 w-3.5" /> {uploading ? '图片上传中...' : isSaving ? '保存中...' : '保存设置'}
            </button>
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
                  const selected = displayedCover === `preset:${p.key}`
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => {
                        ++heroSelectionSeqRef.current
                        dirty.current = true
                        setMsg(null)
                        setHeroCover(`preset:${p.key}`)
                      }}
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
                  disabled={isSaving}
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
                    onClick={() => {
                      ++bgSelectionSeqRef.current
                      dirty.current = true
                      setMsg(null)
                      setThemeCfg((prev) => ({ ...prev, bg_mode: m.id }))
                    }}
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
                        disabled={isSaving}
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
                      onClick={() => {
                        ++bgSelectionSeqRef.current
                        dirty.current = true
                        setMsg(null)
                        setThemeCfg((prev) => ({ ...prev, bg_image_url: displayedCover }))
                      }}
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
                <p className="text-sm">关闭后，访客在你的个人主页、社区动态和排行榜中都看不到该模块的数据，你仍可预览。</p>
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
              <div className="space-y-2">
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  当前账号：<strong className="text-[hsl(var(--foreground))]">{user.display_name}</strong>（{user.student_id || user.username}）· 与 USST XCPC 共用集训队账号
                </p>
                <label className="btn-shoka inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold">
                  <Camera className="h-3.5 w-3.5" /> {avatarUploading ? '头像上传中...' : '更换头像'}
                  <input
                    type="file"
                    disabled={isSaving || avatarUploading}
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
                    disabled={isSaving}
                    value={social[k] || ''}
                    onChange={(e) => setSocial((prev) => ({ ...prev, [k]: e.target.value }))}
                    placeholder={ph}
                    className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60"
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
              <input disabled={isSaving} value={songTitle} onChange={(e) => setSongTitle(e.target.value)} placeholder="歌名 *" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60" />
              <input disabled={isSaving} value={songArtist} onChange={(e) => setSongArtist(e.target.value)} placeholder="歌手 *" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60" />
              <div className="flex gap-2">
                <input
                  disabled={isSaving}
                  value={songCover}
                  onChange={(e) => {
                    ++songCoverSeqRef.current
                    setSongCover(e.target.value)
                  }}
                  placeholder="专辑封面 URL（选填）"
                  className="min-w-0 flex-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60"
                />
                <label className={`inline-flex shrink-0 items-center gap-1 rounded-xl bg-[hsl(var(--muted))] px-3 py-2 text-xs font-semibold ${isSaving ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:text-[hsl(var(--primary))]'}`}>
                  <Upload className="h-3.5 w-3.5" /> 上传封面
                  <input
                    type="file"
                    disabled={isSaving}
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void uploadMediaImage(f, 'song')
                    }}
                  />
                </label>
              </div>
              <input disabled={isSaving} value={songAudio} onChange={(e) => setSongAudio(e.target.value)} placeholder="音频 MP3 URL（留空使用内置氛围旋律）" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60" />
              <input disabled={isSaving} value={songNote} onChange={(e) => setSongNote(e.target.value)} placeholder="推荐语 / 备注" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs sm:col-span-2 disabled:opacity-60" />
              <textarea
                disabled={isSaving}
                rows={3}
                value={songLyrics}
                onChange={(e) => setSongLyrics(e.target.value)}
                placeholder="歌词（选填，支持 LRC [00:12.00] 或纯文本歌词）"
                className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3 font-mono text-xs leading-5 sm:col-span-2 disabled:opacity-60"
              />
            </div>
            <button
              type="button"
              disabled={isBusy} onClick={() => {
                if (!songTitle.trim()) return
                ++songCoverSeqRef.current
                const next: PlaylistItem[] = [
                  ...playlist,
                  {
                    id: String(Date.now()),
                    title: songTitle.trim(),
                    artist: songArtist.trim() || '未知歌手',
                    cover_url: songCover.trim() || null,
                    audio_url: songAudio.trim() || null,
                    note: songNote.trim(),
                    lyrics: songLyrics.trim() || undefined,
                  },
                ]
                setPlaylist(next)
                setSongTitle('')
                setSongArtist('')
                setSongCover('')
                setSongAudio('')
                setSongNote('')
                setSongLyrics('')
                void saveAll({ playlist: next })
              }}
              className="btn-shoka inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" /> 添加并保存
            </button>

            <div className="space-y-2">
              {playlist.map((s) => {
                const thumb = resolveAssetUrl(s.cover_url)
                return (
                  <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-3">
                      {thumb ? (
                        <img src={thumb} alt={s.title} className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]">
                          <Music className="h-4 w-4" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-bold">{s.title} · {s.artist}</p>
                          {s.lyrics && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[hsl(var(--primary)/0.12)] px-2 py-0.5 text-xs font-medium text-[hsl(var(--primary))]">
                              <FileText className="h-3 w-3" /> 含歌词
                            </span>
                          )}
                        </div>
                        {s.note && <p className="truncate text-[hsl(var(--muted-foreground))]">{s.note}</p>}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy} onClick={() => {
                        const next = playlist.filter((x) => x.id !== s.id)
                        setPlaylist(next)
                        void saveAll({ playlist: next })
                      }}
                      className="shrink-0 text-rose-500 hover:opacity-80"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* TAB 4: Bangumi */}
        {tab === 'bangumi' && (
          <div className="koharu-surface space-y-5 rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-koharu-round text-base font-bold">管理我的追番 / 书影音</h2>
              <button
                type="button"
                onClick={() => {
                  setBulkImportOpen((v) => !v)
                  setBulkError(null)
                }}
                className="inline-flex items-center gap-1 rounded-full border border-[hsl(var(--border))] px-3.5 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))]"
              >
                <ChevronDown className={`h-3.5 w-3.5 transition ${bulkImportOpen ? 'rotate-180' : ''}`} />
                批量 / JSON 导入追番
              </button>
            </div>

            {bulkImportOpen && (
              <div className="space-y-3 rounded-xl border border-[hsl(var(--primary)/0.25)] bg-[hsl(var(--background))] p-4 text-xs">
                <p className="font-semibold text-[hsl(var(--foreground))]">
                  支持 JSON 数组（<code className="font-mono">[&#123; title, status, score, progress, comment, cover_url, bangumi_url &#125;]</code>）或多行管道符格式（<code className="font-mono">葬送的芙莉莲 | watched | 10 | 28/28 | 神作</code>）
                </p>
                <textarea
                  rows={5}
                  value={bulkText}
                  onChange={(e) => {
                    setBulkText(e.target.value)
                    setBulkError(null)
                  }}
                  placeholder={'葬送的芙莉莲 | watched | 10 | 28/28 | 神作\n孤独摇滚！ | watched | 10 | 12/12 | 音乐番神作'}
                  className="w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 font-mono text-xs leading-5"
                />
                {bulkError && <p className="text-xs font-medium text-rose-500">{bulkError}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      try {
                        const imported = parseBulkBangumi(bulkText)
                        const merged = [...bangumi]
                        const byTitle = new Map<string, number>()
                        merged.forEach((item, idx) => byTitle.set(item.title.trim().toLowerCase(), idx))
                        for (const item of imported) {
                          const key = item.title.trim().toLowerCase()
                          const existingIdx = byTitle.get(key)
                          if (existingIdx !== undefined) {
                            merged[existingIdx] = { ...merged[existingIdx], ...item, id: merged[existingIdx].id }
                          } else {
                            byTitle.set(key, merged.length)
                            merged.push(item)
                          }
                        }
                        setBangumi(merged)
                        setBulkText('')
                        setBulkError(null)
                        setBulkImportOpen(false)
                        void saveAll({ bangumi: merged })
                      } catch (err) {
                        setBulkError(err instanceof Error ? err.message : '导入解析失败')
                      }
                    }}
                    className="btn-shoka inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> 解析并导入保存
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkImportOpen(false)
                      setBulkError(null)
                    }}
                    className="rounded-full border border-[hsl(var(--border))] px-3.5 py-1.5 text-xs font-semibold text-[hsl(var(--muted-foreground))]"
                  >
                    收起
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input disabled={isSaving} value={bgTitle} onChange={(e) => setBgTitle(e.target.value)} placeholder="番剧 / 作品名 *" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60" />
              <select disabled={isSaving} value={bgStatus} onChange={(e) => setBgStatus(e.target.value as 'watching' | 'watched' | 'wish')} className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60">
                <option value="watching">在看</option>
                <option value="watched">看过</option>
                <option value="wish">想看</option>
              </select>
              <input disabled={isSaving} type="number" min={1} max={10} value={bgScore} onChange={(e) => setBgScore(Number(e.target.value))} placeholder="评分 (1-10)" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60" />
              <input disabled={isSaving} value={bgProgress} onChange={(e) => setBgProgress(e.target.value)} placeholder="进度如 12/12" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60" />
              <div className="flex gap-2 sm:col-span-2">
                <input
                  disabled={isSaving}
                  value={bgCover}
                  onChange={(e) => {
                    ++bgCoverSeqRef.current
                    setBgCover(e.target.value)
                  }}
                  placeholder="封面图 URL（选填）"
                  className="min-w-0 flex-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60"
                />
                <label className={`inline-flex shrink-0 items-center gap-1 rounded-xl bg-[hsl(var(--muted))] px-3 py-2 text-xs font-semibold ${isSaving ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:text-[hsl(var(--primary))]'}`}>
                  <Upload className="h-3.5 w-3.5" /> 上传封面
                  <input
                    type="file"
                    disabled={isSaving}
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void uploadMediaImage(f, 'bangumi')
                    }}
                  />
                </label>
              </div>
              <input disabled={isSaving} value={bgUrl} onChange={(e) => setBgUrl(e.target.value)} placeholder="Bangumi.tv / 详情链接（选填）" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs disabled:opacity-60" />
              <input disabled={isSaving} value={bgComment} onChange={(e) => setBgComment(e.target.value)} placeholder="一句话安利 / 短评" className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-xs sm:col-span-2 disabled:opacity-60" />
            </div>
            <button
              type="button"
              disabled={isBusy} onClick={() => {
                if (!bgTitle.trim()) return
                ++bgCoverSeqRef.current
                const next: BangumiItem[] = [
                  ...bangumi,
                  {
                    id: String(Date.now()),
                    title: bgTitle.trim(),
                    cover_url: bgCover.trim() || null,
                    status: bgStatus,
                    score: Math.min(10, Math.max(1, bgScore)),
                    progress: bgProgress.trim(),
                    comment: bgComment.trim(),
                    tags: [],
                    bangumi_url: bgUrl.trim() || null,
                  },
                ]
                setBangumi(next)
                setBgTitle('')
                setBgCover('')
                setBgUrl('')
                setBgComment('')
                void saveAll({ bangumi: next })
              }}
              className="btn-shoka inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" /> 添加并保存
            </button>

            <div className="space-y-2">
              {bangumi.map((b) => {
                const thumb = resolveAssetUrl(b.cover_url)
                const safeLink = sanitizeHttpUrl(b.bangumi_url)
                return (
                  <div key={b.id} className="flex items-center justify-between gap-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-4 py-2.5 text-xs">
                    <div className="flex min-w-0 items-center gap-3">
                      {thumb ? (
                        <img src={thumb} alt={b.title} className="h-12 w-9 shrink-0 rounded-md object-cover" />
                      ) : (
                        <span className="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--primary)/0.12)] text-[hsl(var(--primary))]">
                          <Tv className="h-4 w-4" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-bold">{b.title} · ★{b.score} ({b.progress})</p>
                          {safeLink && (
                            <a
                              href={safeLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-blue)] hover:underline"
                            >
                              条目链接 <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        {b.comment && <p className="truncate text-[hsl(var(--muted-foreground))]">{b.comment}</p>}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy} onClick={() => {
                        const next = bangumi.filter((x) => x.id !== b.id)
                        setBangumi(next)
                        void saveAll({ bangumi: next })
                      }}
                      className="shrink-0 text-rose-500 hover:opacity-80"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </TwoColumnLayout>
  )
}
