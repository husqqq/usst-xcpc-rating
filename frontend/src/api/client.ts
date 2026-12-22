import type {
  QuickSyncResponse,
  Sheet,
  SheetTagInfo,
  Detail,
  SheetEdit,
  Preview,
  SheetItemsPayload,
  ProblemQuery,
  ProblemData,
  ExternalPlatform,
  AdminContestRosterResponse,
  AdminHonorAwardCreate,
  AdminHonorBatchImportResponse,
  AdminHonorImportPreviewResponse,
  AdminLogsResponse,
  AdminMember,
  AdminOfflineContestCreate,
  AdminSeasonBackfillResponse,
  AdminSeasonBackfillsResponse,
  AdminUpdateContestRosterRequest,
  CanonicalContestPayload,
  ContestDetailResponse,
  ContestImportPreviewResponse,
  ContestSummary,
  ExternalRatingOut,
  HonorAwardOut,
  HonorContestOption,
  HonorContestOut,
  HonorsResponse,
  LeaderboardResponse,
  OfflineContestOut,
  OnlineContestDetailResponse,
  OnlineContestSummary,
  AdminSeasonBackfillJob,
  AtCoderSessionStatus,
  PracticeRatingConfigApi,
  AtCoderVerifyResponse,
  PracticeSyncJobOut,
  PracticeTierStepApi,
  SeasonOut,
  SeasonReplayStatusOut,
  SkippedMember,
  UpcomingContestCard,
  UserProfileResponse,
  UserSummary,
} from '../types'

type SheetResult = Detail & { recalculated_users: number }
type ProblemRecord = ProblemData & { id: number }

interface LoginResponse {
  access_token: string
  token_type: string
  user: UserSummary
}

const TOKEN_KEY = 'usst_rating_token'
const BASE_PREFIX = import.meta.env.BASE_URL.replace(/\/+$/, '')

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken()
  const headers = new Headers(options.headers || {})
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const url = path.startsWith('/') ? `${BASE_PREFIX}${path}` : path
  const res = await fetch(url, { ...options, headers })
  if (!res.ok) {
    let message = `HTTP ${res.status}`
    try {
      const err = await res.json()
      if (typeof err.detail === 'string') {
        message = err.detail
      } else if (Array.isArray(err.detail)) {
        message = err.detail.map((d: { msg?: string }) => d.msg || JSON.stringify(d)).join('; ')
      }
    } catch {
      // keep default HTTP status message
    }
    throw new Error(message)
  }
  if (res.status === 204) {
    return undefined as T
  }
  return (await res.json()) as T
}

export const api = {
  listSheets: (includeUnpublished = false) =>
    request<Sheet[]>('/api/sheets?include_unpublished=' + includeUnpublished),
  getSheet: (slug: string) => request<Detail>('/api/sheets/' + encodeURIComponent(slug)),
  adminCreateSheet: (payload: SheetEdit) =>
    request<Detail>('/api/admin/sheets', { method: 'POST', body: JSON.stringify(payload) }),
  adminUpdateSheet: (id: number, payload: Partial<SheetEdit>) =>
    request<Detail>('/api/admin/sheets/' + id, { method: 'PATCH', body: JSON.stringify(payload) }),
  adminDeleteSheet: (id: number) => request<{ ok: true }>('/api/admin/sheets/' + id, { method: 'DELETE' }),
  adminListSheetTags: () => request<SheetTagInfo[]>('/api/admin/sheet-tags'),
  adminCreateSheetTag: (name: string) =>
    request<SheetTagInfo[]>('/api/admin/sheet-tags', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  adminRenameSheetTag: (oldName: string, newName: string) =>
    request<{ tags: SheetTagInfo[]; updated_sheets: number }>(
      '/api/admin/sheet-tags/' + encodeURIComponent(oldName),
      { method: 'PATCH', body: JSON.stringify({ new_name: newName }) }
    ),
  adminDeleteSheetTag: (name: string) =>
    request<{ tags: SheetTagInfo[]; updated_sheets: number }>(
      '/api/admin/sheet-tags/' + encodeURIComponent(name),
      { method: 'DELETE' }
    ),
  adminParseSheetImport: (text: string) =>
    request<{ items: Preview[] }>('/api/admin/sheets/parse-import', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  adminReplaceSheetItems: (id: number, payload: SheetItemsPayload) =>
    request<SheetResult>(`/api/admin/sheets/${id}/items`, { method: 'PUT', body: JSON.stringify(payload) }),
  adminAppendSheetItems: (id: number, payload: SheetItemsPayload) =>
    request<SheetResult>(`/api/admin/sheets/${id}/items/append`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminListProblems: (params: ProblemQuery = {}) => {
    const query = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v !== undefined) query.set(k, String(v))
    return request<{ total: number; items: ProblemRecord[] }>('/api/admin/problems?' + query)
  },
  adminUpdateProblemDifficulty: (
    id: number,
    payload: { manual_difficulty: number | null; recalculate?: boolean }
  ) =>
    request<ProblemRecord & { recalculated_users: number }>(`/api/admin/problems/${id}/difficulty`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Auth
  login: (username: string, password: string) =>
    request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  getMe: () => request<UserSummary>('/api/auth/me'),
  changePassword: async (old_password: string, new_password: string) => {
    const res = await request<LoginResponse>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ old_password, new_password }),
    })
    setStoredToken(res.access_token)
    return res
  },

  // Public
  listSeasons: () => request<SeasonOut[]>('/api/seasons'),
  getLeaderboard: (params?: {
    season_id?: number
    grade?: string
    search?: string
    only_played?: boolean
    sort_by?: 'total' | 'contest' | 'practice'
    practice_period?: 'all' | 'month' | 'week' | 'day'
  }) => {
    const q = new URLSearchParams()
    if (params?.season_id) q.set('season_id', String(params.season_id))
    if (params?.grade) q.set('grade', params.grade)
    if (params?.search) q.set('search', params.search)
    if (params?.only_played) q.set('only_played', 'true')
    if (params?.sort_by) q.set('sort_by', params.sort_by)
    if (params?.practice_period) q.set('practice_period', params.practice_period)
    const qs = q.toString()
    return request<LeaderboardResponse>(`/api/leaderboard${qs ? `?${qs}` : ''}`)
  },
  getPracticeRatingConfig: () => request<PracticeRatingConfigApi>('/api/practice-rating/config'),
  listContests: (season_id?: number) =>
    request<ContestSummary[]>(`/api/contests${season_id ? `?season_id=${season_id}` : ''}`),
  getContestDetail: (slug: string) => request<ContestDetailResponse>(`/api/contests/${encodeURIComponent(slug)}`),
  getUserProfile: (studentId: string, season_id?: number) =>
    request<UserProfileResponse>(
      `/api/users/${encodeURIComponent(studentId)}${season_id ? `?season_id=${season_id}` : ''}`
    ),
  getHonors: (params?: {
    category?: string
    contest_id?: number
    award_level?: string
    year?: number
    search?: string
  }) => {
    const q = new URLSearchParams()
    if (params?.category) q.set('category', params.category)
    if (params?.contest_id) q.set('contest_id', String(params.contest_id))
    if (params?.award_level) q.set('award_level', params.award_level)
    if (params?.year) q.set('year', String(params.year))
    if (params?.search) q.set('search', params.search)
    const qs = q.toString()
    return request<HonorsResponse>(`/api/honors${qs ? `?${qs}` : ''}`)
  },
  getUpcomingContests: () => request<UpcomingContestCard[]>('/api/upcoming-contests'),
  getOnlineContestSettings: () => request<{ upcoming_days: number | null }>('/api/online-contests/settings'),
  listOnlineContests: (params?: {
    platform?: string
    phase?: string
    include_hidden?: boolean
    current_season_only?: boolean
    limit?: number
  }) => {
    const q = new URLSearchParams()
    if (params?.platform) q.set('platform', params.platform)
    if (params?.phase) q.set('phase', params.phase)
    if (params?.include_hidden) q.set('include_hidden', 'true')
    if (params?.current_season_only) q.set('current_season_only', 'true')
    if (params?.limit) q.set('limit', String(params.limit))
    const qs = q.toString()
    return request<OnlineContestSummary[]>(`/api/online-contests${qs ? `?${qs}` : ''}`)
  },
  getOnlineContestDetail: (platform: string, externalId: string) =>
    request<OnlineContestDetailResponse>(
      `/api/online-contests/${encodeURIComponent(platform)}/${encodeURIComponent(externalId)}`
    ),
  refreshOnlineContest: (platform: string, externalId: string) =>
    request<OnlineContestDetailResponse>(
      `/api/online-contests/${encodeURIComponent(platform)}/${encodeURIComponent(externalId)}/refresh`,
      { method: 'POST' }
    ),

  // Member Profile
  bindHandles: (payload: {
    cf_handle?: string | null
    atcoder_handle?: string | null
    nowcoder_handle?: string | null
    hydro_handle?: string | null
    cf_handles: string[]
    atcoder_handles: string[]
    nowcoder_handles: string[]
    hydro_handles: string[]
    verify_online?: boolean
  }) =>
    request<ExternalRatingOut[]>('/api/profile/handles', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  refreshExternal: () => request<ExternalRatingOut[]>('/api/profile/refresh-external', { method: 'POST' }),
  verifyAtCoderProblems: (text: string) =>
    request<AtCoderVerifyResponse>('/api/profile/atcoder-verify', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  syncTodaySolves: () =>
    request<QuickSyncResponse>('/api/profile/sync-today', {
      method: 'POST',
    }),
  syncSheetSolves: (sheetSlug?: string) =>
    request<QuickSyncResponse>('/api/profile/sync-sheets', {
      method: 'POST',
      body: JSON.stringify(sheetSlug ? { sheet_slug: sheetSlug } : {}),
    }),
  getPracticeSyncStatus: () => request<PracticeSyncJobOut>('/api/profile/practice-sync'),
  triggerPracticeSync: (platforms?: string[]) =>
    request<PracticeSyncJobOut>('/api/profile/practice-sync', {
      method: 'POST',
      body: JSON.stringify(platforms && platforms.length > 0 ? { platforms } : {}),
    }),
  uploadMyAvatar: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<UserSummary>('/api/profile/avatar', { method: 'POST', body: fd })
  },
  deleteMyAvatar: () => request<UserSummary>('/api/profile/avatar', { method: 'DELETE' }),

  // Admin
  adminListUsers: () => request<AdminMember[]>('/api/admin/users'),
  adminDeleteUser: (member: AdminMember) =>
    request<void>(`/api/admin/users/${encodeURIComponent(member.student_id)}?expected_user_id=${member.id}`, {
      method: 'DELETE',
    }),
  adminCreateUser: (payload: {
    student_id: string
    display_name: string
    grade?: string
    password?: string
    is_active?: boolean
  }) =>
    request<{ user: UserSummary; initial_password: string }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminBatchCreateUsers: (
    users: { student_id: string; display_name: string; grade?: string; password?: string }[]
  ) =>
    request<{
      created: { user: UserSummary; initial_password: string }[]
      skipped: SkippedMember[]
    }>('/api/admin/users/batch', {
      method: 'POST',
      body: JSON.stringify({ users }),
    }),
  adminUpdateUser: (
    studentId: string,
    payload: {
      display_name?: string
      grade?: string
      is_active?: boolean
      clear_cf_handle?: boolean
      clear_atcoder_handle?: boolean
      clear_nowcoder_handle?: boolean
      clear_hydro_handle?: boolean
      cf_handle?: string | null
      atcoder_handle?: string | null
      nowcoder_handle?: string | null
      hydro_handle?: string | null
      cf_handles?: string[]
      atcoder_handles?: string[]
      nowcoder_handles?: string[]
      hydro_handles?: string[]
    }
  ) =>
    request<UserSummary>(`/api/admin/users/${encodeURIComponent(studentId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminResetPassword: (studentId: string, new_password?: string) =>
    request<{ student_id: string; new_password: string }>(
      `/api/admin/users/${encodeURIComponent(studentId)}/reset-password`,
      {
        method: 'POST',
        body: JSON.stringify({ new_password: new_password || null }),
      }
    ),
  adminUploadUserAvatar: (studentId: string, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<UserSummary>(`/api/admin/users/${encodeURIComponent(studentId)}/avatar`, {
      method: 'POST',
      body: fd,
    })
  },
  adminDeleteUserAvatar: (studentId: string) =>
    request<UserSummary>(`/api/admin/users/${encodeURIComponent(studentId)}/avatar`, {
      method: 'DELETE',
    }),
  adminResetSeason: (payload: { name: string; initial_rating: number; start_at?: string }) =>
    request<SeasonOut>('/api/admin/seasons/reset', {
      method: 'POST',
      body: JSON.stringify({ ...payload, algorithm: 'elo_mmr', set_as_current: true }),
    }),
  adminUpdateSeason: (seasonId: number, payload: { start_at?: string; end_at?: string | null }) =>
    request<SeasonOut>(`/api/admin/seasons/${seasonId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminGetPracticeRatingConfig: () => request<PracticeRatingConfigApi>('/api/admin/practice-rating/config'),
  adminUpdatePracticeRatingConfig: (payload: PracticeRatingConfigApi) =>
    request<PracticeRatingConfigApi>('/api/admin/practice-rating/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  adminGetSeasonPracticeBackfill: () => request<AdminSeasonBackfillJob>('/api/admin/practice-rating/backfill'),
  adminStartSeasonPracticeBackfill: (payload?: {
    since?: string | null
    force?: boolean
    all_contests?: boolean
  }) =>
    request<AdminSeasonBackfillJob>('/api/admin/practice-rating/backfill', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),
  adminRecalculatePracticeRating: () =>
    request<{ users_count: number }>('/api/admin/practice-rating/recalculate', {
      method: 'POST',
    }),
  adminGetLogs: (params?: {
    channel?: 'app' | 'error'
    limit?: number
    level?: string
    search?: string
    exclude?: string[]
  }) => {
    const q = new URLSearchParams()
    if (params?.channel) q.set('channel', params.channel)
    if (params?.limit) q.set('limit', String(params.limit))
    if (params?.level) q.set('level', params.level)
    if (params?.search) q.set('search', params.search)
    for (const value of params?.exclude ?? []) {
      const item = value.trim()
      if (item) q.append('exclude', item)
    }
    const qs = q.toString()
    return request<AdminLogsResponse>(`/api/admin/logs${qs ? `?${qs}` : ''}`)
  },
  adminActivateSeason: (seasonId: number) =>
    request<SeasonOut>(`/api/admin/seasons/${seasonId}/activate`, { method: 'POST' }),
  adminFreezeSeason: (seasonId: number) =>
    request<SeasonOut>(`/api/admin/seasons/${seasonId}/freeze`, { method: 'POST' }),
  adminRecalculateSeason: (seasonId: number) =>
    request<SeasonReplayStatusOut>(`/api/admin/seasons/${seasonId}/recalculate`, { method: 'POST' }),
  adminGetReplayStatus: (seasonId: number) =>
    request<SeasonReplayStatusOut>(`/api/admin/seasons/${seasonId}/replay-status`),
  adminPreviewContest: (formData: FormData) =>
    request<ContestImportPreviewResponse>('/api/admin/contests/preview', {
      method: 'POST',
      body: formData,
    }),
  adminImportContest: (payload: CanonicalContestPayload) =>
    request<ContestSummary>('/api/admin/contests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateContest: (contestId: number, payload: { weight?: number; is_rated?: boolean }) =>
    request<ContestSummary>(`/api/admin/contests/${contestId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminUpdateContestWeight: (contestId: number, weight: number) =>
    request<ContestSummary>(`/api/admin/contests/${contestId}`, {
      method: 'PATCH',
      body: JSON.stringify({ weight }),
    }),
  adminGetContestRoster: (contestId: number) =>
    request<AdminContestRosterResponse>(`/api/admin/contests/${contestId}/roster`),
  adminUpdateContestRoster: (contestId: number, payload: AdminUpdateContestRosterRequest) =>
    request<ContestSummary>(`/api/admin/contests/${contestId}/roster`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  adminGetSeasonPendingBackfills: (seasonId: number) =>
    request<AdminSeasonBackfillsResponse>(`/api/admin/seasons/${seasonId}/pending-backfills`),
  adminBackfillSeasonMembers: (seasonId: number, student_ids: string[]) =>
    request<AdminSeasonBackfillResponse>(`/api/admin/seasons/${seasonId}/backfill-members`, {
      method: 'POST',
      body: JSON.stringify({ student_ids }),
    }),
  adminDeleteContest: (contestId: number) =>
    request<void>(`/api/admin/contests/${contestId}`, { method: 'DELETE' }),
  adminSyncExternal: () =>
    request<
      Partial<Record<ExternalPlatform, { total: number; ok: number; failed: number }>> & {
        practice_recalculated_users: number
      }
    >('/api/admin/sync-external', {
      method: 'POST',
    }),

  // Admin Honors
  adminListHonorContests: () => request<HonorContestOption[]>('/api/admin/honors/contests'),
  adminCreateHonorAward: (payload: AdminHonorAwardCreate) =>
    request<HonorAwardOut>('/api/admin/honors/awards', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateHonorContest: (
    contestId: number,
    payload: {
      title?: string
      contest_month?: string
      gplt_cutoff_nat1?: number | null
      gplt_cutoff_nat2?: number | null
      gplt_cutoff_nat3?: number | null
    }
  ) =>
    request<HonorContestOut>(`/api/admin/honors/contests/${contestId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminDeleteHonorAward: (awardId: number) =>
    request<void>(`/api/admin/honors/awards/${awardId}`, { method: 'DELETE' }),
  adminPreviewHonorImport: (formData: FormData) =>
    request<AdminHonorImportPreviewResponse>('/api/admin/honors/import/preview', {
      method: 'POST',
      body: formData,
    }),
  adminCommitHonorImport: (items: AdminHonorAwardCreate[]) =>
    request<AdminHonorBatchImportResponse>('/api/admin/honors/import/commit', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),

  // Admin Online & Offline Contests
  adminSyncOnlineContests: () =>
    request<Record<string, unknown>>('/api/admin/online-contests/sync', { method: 'POST' }),
  adminSetOnlineContestHidden: (contestId: number, is_hidden: boolean) =>
    request<{ id: number; platform: string; external_id: string; is_hidden: boolean }>(
      `/api/admin/online-contests/${contestId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ is_hidden }),
      }
    ),
  adminUpdateOnlineContest: (
    contestId: number,
    payload: {
      is_hidden?: boolean
      practice_enabled?: boolean | null
      practice_tier_override?: string | null
      practice_steps_override?: PracticeTierStepApi[] | null
    }
  ) =>
    request<{
      id: number
      platform: string
      external_id: string
      is_hidden: boolean
      practice_enabled: boolean | null
      practice_tier_override: string | null
      practice_steps_override: PracticeTierStepApi[] | null
    }>(`/api/admin/online-contests/${contestId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminUpdateOnlineContestSettings: (upcoming_days: number | null) =>
    request<{ upcoming_days: number | null }>('/api/admin/online-contests/settings', {
      method: 'PUT',
      body: JSON.stringify({ upcoming_days }),
    }),
  adminGetAtCoderSession: () => request<AtCoderSessionStatus>('/api/admin/online-contests/atcoder-session'),
  adminUpdateAtCoderSession: (payload: { revel_session: string | null; verify?: boolean }) =>
    request<AtCoderSessionStatus>('/api/admin/online-contests/atcoder-session', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  adminListOfflineContests: () => request<OfflineContestOut[]>('/api/admin/offline-contests'),
  adminCreateOfflineContest: (payload: AdminOfflineContestCreate) =>
    request<OfflineContestOut>('/api/admin/offline-contests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateOfflineContest: (id: number, payload: Partial<AdminOfflineContestCreate>) =>
    request<OfflineContestOut>(`/api/admin/offline-contests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminDeleteOfflineContest: (id: number) =>
    request<void>(`/api/admin/offline-contests/${id}`, { method: 'DELETE' }),
}
