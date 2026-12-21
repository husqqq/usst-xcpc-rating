import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { Camera, Trash2 } from 'lucide-react'
import { api } from '../api/client'
import { ExternalRatingCard } from '../components/ExternalRatingCard'
import { HonorSummaryStrip } from '../components/HonorSummaryStrip'
import { PracticeRatingCard } from '../components/PracticeRatingCard'
import { ProfileHonorsSection } from '../components/ProfileHonorsSection'
import { RatingBadge } from '../components/RatingBadge'
import { RatingChart } from '../components/RatingChart'
import { TrainingOverviewModule } from '../components/TrainingOverviewModule'
import { UserAvatar } from '../components/UserAvatar'
import { useAuth } from '../context/AuthContext'
import type { SeasonOut, UserProfileResponse } from '../types'
import { prepareAvatarFile } from '../utils/avatar'
import { formatDelta, getMemberDisplayTier, INACTIVE_TIER } from '../utils/colors'
import {
  createDefaultPracticeConfig,
  formatHalfNumber,
  fromApiPracticeConfig,
  fromApiPracticeSummary,
  type PracticeRatingConfig,
} from '../utils/practiceRating'

export function ProfilePage() {
  const { studentId } = useParams<{ studentId: string }>()
  const { user: authUser, refreshMe } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [seasons, setSeasons] = useState<SeasonOut[]>([])
  const [profile, setProfile] = useState<UserProfileResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [practiceConfig, setPracticeConfig] = useState<PracticeRatingConfig>(() =>
    createDefaultPracticeConfig()
  )

  useEffect(() => {
    api
      .getPracticeRatingConfig()
      .then((cfg) => setPracticeConfig(fromApiPracticeConfig(cfg)))
      .catch(() => {})
  }, [])

  const seasonParam = searchParams.get('season')
  const selectedSeasonId = seasonParam ? Number(seasonParam) : undefined

  useEffect(() => {
    api.listSeasons().then(setSeasons).catch(() => {})
  }, [])

  useEffect(() => {
    if (!studentId) return
    setError(null)
    api
      .getUserProfile(studentId, selectedSeasonId)
      .then(setProfile)
      .catch((e) => setError(e.message))
  }, [studentId, selectedSeasonId, authUser?.student_id, authUser?.role])

  const practiceSummary = useMemo(
    () => fromApiPracticeSummary(profile?.practice_summary, practiceConfig),
    [profile?.practice_summary, practiceConfig]
  )

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-base text-rose-700">
        {error}
      </div>
    )
  }
  if (!profile) {
    return <div className="p-16 text-center text-base text-[#86868B]">正在加载个人主页...</div>
  }

  const isActive = profile.user.is_active
  const showSeasonRating = profile.season_rating_visible ?? isActive
  const showPracticeRating = profile.practice_rating_visible ?? showSeasonRating
  const isHistoricalFrozenView = !isActive && showSeasonRating
  const isCurrentActivePractice = Boolean(
    showSeasonRating && profile.season.is_current && !profile.season.is_frozen && practiceConfig.enabled
  )
  const isPrivateInactivePractice = Boolean(
    !showSeasonRating && showPracticeRating && profile.season.is_current && !profile.season.is_frozen && practiceConfig.enabled
  )
  const displayedTotalRating = isCurrentActivePractice
    ? (profile.total_rating ?? profile.current_rating + practiceSummary.totalPoints)
    : profile.current_rating
  const tier = getMemberDisplayTier(displayedTotalRating, isActive)
  const seasonRatingTier = getMemberDisplayTier(displayedTotalRating, showSeasonRating)
  const isOwnProfile = Boolean(authUser && authUser.student_id && authUser.student_id === profile.user.student_id)
  const canEditAvatar = isOwnProfile || authUser?.role === 'admin'

  const handleUploadAvatar = async (file: File) => {
    if (!profile.user.student_id) return
    setAvatarError(null)
    setAvatarBusy(true)
    try {
      const prepared = await prepareAvatarFile(file)
      const updated = isOwnProfile
        ? await api.uploadMyAvatar(prepared)
        : await api.adminUploadUserAvatar(profile.user.student_id, prepared)
      setProfile((prev) => (prev ? { ...prev, user: { ...prev.user, avatar_url: updated.avatar_url } } : prev))
      if (isOwnProfile) await refreshMe()
    } catch (e) {
      setAvatarError(e instanceof Error ? e.message : '上传头像失败')
    } finally {
      setAvatarBusy(false)
    }
  }

  const handleRemoveAvatar = async () => {
    if (!profile.user.student_id) return
    setAvatarError(null)
    setAvatarBusy(true)
    try {
      const updated = isOwnProfile
        ? await api.deleteMyAvatar()
        : await api.adminDeleteUserAvatar(profile.user.student_id)
      setProfile((prev) => (prev ? { ...prev, user: { ...prev.user, avatar_url: updated.avatar_url } } : prev))
      if (isOwnProfile) await refreshMe()
    } catch (e) {
      setAvatarError(e instanceof Error ? e.message : '移除头像失败')
    } finally {
      setAvatarBusy(false)
    }
  }

  const cfAccounts = profile.external_ratings.filter((e) => e.platform === 'codeforces')
  const acAccounts = profile.external_ratings.filter((e) => e.platform === 'atcoder')
  const ncAccounts = profile.external_ratings.filter((e) => e.platform === 'nowcoder')
  const cfHandles = profile.user.cf_handles?.length
    ? profile.user.cf_handles
    : profile.user.cf_handle
      ? [profile.user.cf_handle]
      : cfAccounts.map((e) => e.handle)
  const acHandles = profile.user.atcoder_handles?.length
    ? profile.user.atcoder_handles
    : profile.user.atcoder_handle
      ? [profile.user.atcoder_handle]
      : acAccounts.map((e) => e.handle)
  const ncHandles = profile.user.nowcoder_handles?.length
    ? profile.user.nowcoder_handles
    : profile.user.nowcoder_handle
      ? [profile.user.nowcoder_handle]
      : ncAccounts.map((e) => e.handle)
  const hydroAccounts=profile.external_ratings.filter(e=>e.platform==='hydro')
  const hydroHandles=profile.user.hydro_handles?.length?profile.user.hydro_handles:profile.user.hydro_handle?[profile.user.hydro_handle]:hydroAccounts.map(e=>e.handle)
  const hasMultipleAccounts = hydroHandles.length>1 || cfHandles.length > 1 || acHandles.length > 1 || ncHandles.length > 1

  return (
    <div className="space-y-8">
      <div className="apple-card flex flex-col gap-5 p-7 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-5">
          <div className="flex flex-col items-center gap-1.5">
            <UserAvatar
              name={profile.user.display_name}
              avatarUrl={profile.user.avatar_url}
              rating={profile.current_rating}
              isActive={isActive}
              size="xl"
              editable={canEditAvatar}
              uploading={avatarBusy}
              onSelectFile={handleUploadAvatar}
            />
            {canEditAvatar && (
              <div className="flex items-center gap-1.5 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-1 font-medium text-[#0071E3] hover:underline">
                  <Camera className="h-3 w-3" />
                  <span>{avatarBusy ? '上传中' : profile.user.avatar_url ? '换头像' : '传头像'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    disabled={avatarBusy}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void handleUploadAvatar(f)
                    }}
                  />
                </label>
                {profile.user.avatar_url && (
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={handleRemoveAvatar}
                    title="移除头像"
                    aria-label="移除头像"
                    className="text-[#86868B] hover:text-rose-600 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl" style={{ color: tier.color }}>
                {profile.user.display_name}
              </h1>
              <span className="rounded-full bg-[#F5F5F7] px-3.5 py-1 font-mono text-sm font-medium text-[#424245]">
                学号 {profile.user.student_id}
              </span>
              {profile.user.grade && (
                <span className="rounded-full bg-[#0071E3]/10 px-3.5 py-1 text-sm font-medium text-[#0071E3]">
                  {profile.user.grade}
                </span>
              )}
              {!isActive && (
                <span
                  className={`rounded-full px-3.5 py-1 text-sm font-semibold ${INACTIVE_TIER.bgClass}`}
                  style={{ color: INACTIVE_TIER.color }}
                >
                  不活跃
                </span>
              )}
            </div>
            <p className="mt-2.5 text-base text-[#6E6E73]">
              {showSeasonRating
                ? `赛季：${profile.season.name} · 参赛 ${profile.contests_count} 场 · 最高 Rating：${profile.max_rating}${
                    isHistoricalFrozenView ? '（历史赛季定格战绩）' : ''
                  }`
                : `赛季：${profile.season.name} · 参赛 ${profile.contests_count} 场 · 状态：不活跃`}
            </p>
            {avatarError && (
              <p className="mt-2 text-sm text-rose-600">{avatarError}</p>
            )}
            <HonorSummaryStrip
              summary={profile.honor_summary}
              compact
              onJumpToDetails={() => {
                document.getElementById('profile-honors')?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'start',
                })
              }}
            />
          </div>
        </div>

        {seasons.length > 0 && (
          <select
            value={profile.season.id}
            onChange={(e) => setSearchParams({ season: e.target.value })}
            className="h-11 rounded-2xl border border-black/[0.08] bg-[#F5F5F7] px-4 text-base font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none"
          >
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Four Rating Cards (spacious 2x2 grid on desktop/tablet so handles & rank titles never squish) */}
      <div className="grid gap-5 md:grid-cols-2">
        <div className="apple-card p-6 transition-all duration-200 hover:-translate-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-[#6E6E73]">
              {isCurrentActivePractice ? '综合 Rating（竞赛分 + 练习分）' : '竞赛分'}
            </span>
            {isHistoricalFrozenView && (
              <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-medium text-[#6E6E73]">
                历史定格
              </span>
            )}
          </div>
          {showSeasonRating ? (
            <>
              <div className="mt-3 flex items-baseline gap-2.5">
                <span
                  className="text-4xl font-bold tracking-tight tabular-nums"
                  style={{ color: seasonRatingTier.color }}
                >
                  {formatHalfNumber(displayedTotalRating)}
                </span>
                <span className="text-base font-medium" style={{ color: seasonRatingTier.color }}>
                  {seasonRatingTier.title}
                </span>
              </div>
              {isCurrentActivePractice && (
                <div className="mt-2.5 inline-flex flex-wrap items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-3 py-1 font-mono text-xs font-medium text-[#424245] tabular-nums">
                  <span>竞赛分 {profile.current_rating}</span>
                  <span className="text-black/25">+</span>
                  <span className="font-semibold text-emerald-700">
                    练习分 {formatHalfNumber(practiceSummary.totalPoints)} / {formatHalfNumber(practiceSummary.seasonCap)}
                  </span>
                </div>
              )}
              <div className="mt-3 text-sm text-[#6E6E73]">
                竞赛分最高：{profile.max_rating} · 初始分：{profile.season.initial_rating}
              </div>
            </>
          ) : (
            <>
              <div className="mt-3 flex items-center gap-2.5">
                <span
                  className={`inline-flex rounded-full px-4 py-1 text-2xl font-bold tracking-tight ${INACTIVE_TIER.bgClass}`}
                  style={{ color: INACTIVE_TIER.color }}
                >
                  不活跃
                </span>
              </div>
              {isPrivateInactivePractice && (
                <div className="mt-2.5 inline-flex flex-wrap items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-3 py-1 font-mono text-xs font-medium text-[#424245] tabular-nums">
                  <span className="font-semibold text-emerald-700">
                    本赛季训练分 +{formatHalfNumber(practiceSummary.totalPoints)} / {formatHalfNumber(practiceSummary.seasonCap)}
                  </span>
                  <span className="font-sans text-[#6E6E73]">· 仅本人与管理员可见</span>
                </div>
              )}
              <div className="mt-3 text-sm text-[#6E6E73]">
                {isPrivateInactivePractice
                  ? '不活跃账号不展示于总榜，绑定外部账号后仍正常计算训练分（仅本人与管理员可见）'
                  : '不活跃账号已隐藏本赛季校内 Rating（切换历史已定格赛季可查看往届战绩）'}
              </div>
            </>
          )}
        </div>

        <ExternalRatingCard platform="codeforces" handles={cfHandles} accounts={cfAccounts} />
        <ExternalRatingCard platform="atcoder" handles={acHandles} accounts={acAccounts} />
        <ExternalRatingCard platform="nowcoder" handles={ncHandles} accounts={ncAccounts} />
        <div className="md:col-span-2"><ExternalRatingCard platform="hydro" handles={hydroHandles} accounts={hydroAccounts} solved={profile.training_summary.hydro_solved}/></div>
      </div>

      {/* Season Online Practice Rating Breakdown */}
      {showPracticeRating && (
        <PracticeRatingCard
          summary={practiceSummary}
          config={practiceConfig}
          seasonName={profile.season.name}
          isCurrentSeason={profile.season.is_current}
          isFrozen={profile.season.is_frozen}
          isOwnProfile={isOwnProfile}
          isPrivateInactive={isPrivateInactivePractice}
          hasExternalHandles={cfHandles.length > 0 || acHandles.length > 0 || ncHandles.length > 0 || hydroHandles.length>0}
          onPracticeSynced={() => {
            if (!studentId) return
            api
              .getUserProfile(studentId, selectedSeasonId)
              .then(setProfile)
              .catch(() => {})
          }}
        />
      )}

      {/* CF + AtCoder + NowCoder Combined Training Module: Overview, Heatmap, Tags & Difficulty */}
      <TrainingOverviewModule
        summary={profile.training_summary}
        hasExternalHandles={cfHandles.length > 0 || acHandles.length > 0 || ncHandles.length > 0 || hydroHandles.length>0}
        hasMultipleAccounts={hasMultipleAccounts}
      />

      {/* Honors & Awards */}
      <ProfileHonorsSection
        honors={profile.honors ?? []}
        currentStudentId={profile.user.student_id ?? ''}
      />

      {/* ECharts Rating History (visible when active or in a frozen historical season snapshot) */}
      {showSeasonRating && (
        <div className="apple-card p-6 sm:p-7">
          <h2 className="mb-4 text-xl font-semibold text-[#1D1D1F]">校内 Rating 变化曲线</h2>
          <RatingChart history={profile.history} initialRating={profile.season.initial_rating} />
        </div>
      )}

      {/* Contest History Table */}
      <div className="apple-card overflow-hidden">
        <div className="border-b border-black/[0.06] px-6 py-4">
          <h2 className="text-xl font-semibold text-[#1D1D1F]">本赛季参赛记录</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-black/[0.06]">
            <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
              <tr>
                <th className="px-5 py-4 text-left">比赛</th>
                <th className="px-5 py-4 text-left">日期</th>
                <th className="px-5 py-4 text-right">名次</th>
                <th className="px-5 py-4 text-right">表现分 Perf</th>
                <th className="px-5 py-4 text-right">赛前 → 赛后</th>
                <th className="px-5 py-4 text-right">Δ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] text-base">
              {profile.history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-base text-[#86868B]">
                    暂无参赛记录
                  </td>
                </tr>
              ) : (
                [...profile.history].reverse().map((h) => {
                  const d = formatDelta(h.delta)
                  return (
                    <tr key={h.contest_id} className="transition-colors hover:bg-[#F5F5F7]/70">
                      <td className="px-5 py-4">
                        <Link
                          to={`/contests/${encodeURIComponent(h.contest_slug)}`}
                          className="font-semibold text-[#0071E3] hover:underline"
                        >
                          {h.contest_title}
                        </Link>
                      </td>
                      <td className="px-5 py-4 text-base text-[#6E6E73]">
                        {new Date(h.contest_time).toLocaleDateString('zh-CN')}
                      </td>
                      <td className="px-5 py-4 text-right font-mono tabular-nums">{h.rank}</td>
                      <td className="px-5 py-4 text-right font-mono text-[#424245] tabular-nums">
                        {showSeasonRating ? h.perf_rating : '-'}
                      </td>
                      <td className="px-5 py-4 text-right font-mono text-base">
                        {showSeasonRating ? (
                          <>
                            <span className="text-[#86868B]">{h.old_rating}</span>
                            <span className="mx-2 text-[#C7C7CC]">→</span>
                            <RatingBadge rating={h.new_rating} />
                          </>
                        ) : (
                          <span
                            className={`inline-flex rounded-full px-3 py-0.5 font-sans text-sm font-semibold ${INACTIVE_TIER.bgClass}`}
                            style={{ color: INACTIVE_TIER.color }}
                          >
                            不活跃
                          </span>
                        )}
                      </td>
                      <td className={`px-5 py-4 text-right font-mono tabular-nums ${showSeasonRating ? d.className : 'text-[#86868B]'}`}>
                        {showSeasonRating ? d.text : '-'}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
