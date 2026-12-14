export interface UserSummary {
  id: number
  username: string
  student_id: string | null
  display_name: string
  grade: string | null
  role: 'admin' | 'member'
  is_active: boolean
  cf_handle: string | null
  atcoder_handle: string | null
  created_at: string
}

export interface SeasonOut {
  id: number
  name: string
  is_current: boolean
  initial_rating: number
  algorithm: string
  algorithm_config: Record<string, unknown>
  created_at: string
  contests_count: number
}

export interface ExternalRatingOut {
  platform: 'codeforces' | 'atcoder' | string
  handle: string
  current_rating: number | null
  max_rating: number | null
  rank_title: string | null
  history_json: Record<string, unknown>[] | null
  sync_status: string
  last_error: string | null
  synced_at: string | null
}

export interface LeaderboardRow {
  rank: number
  student_id: string
  display_name: string
  grade: string | null
  current_rating: number
  max_rating: number
  contests_count: number
  last_delta: number | null
  cf_handle: string | null
  cf_rating: number | null
  atcoder_handle: string | null
  atcoder_rating: number | null
}

export interface LeaderboardResponse {
  season: SeasonOut
  rows: LeaderboardRow[]
}

export interface ContestSummary {
  id: number
  season_id: number
  slug: string
  title: string
  contest_time: string
  source_type: string
  weight: number
  is_rated: boolean
  participants_count: number
}

export interface ContestStandingRow {
  rank: number
  student_id: string
  display_name: string
  grade: string | null
  is_active: boolean
  solved: number
  penalty: number
  is_rated: boolean
  old_rating: number | null
  new_rating: number | null
  delta: number | null
  perf_rating: number | null
}

export interface ContestDetailResponse {
  contest: ContestSummary
  standings: ContestStandingRow[]
}

export interface ProfileRatingPoint {
  contest_id: number
  contest_slug: string
  contest_title: string
  contest_time: string
  rank: number
  old_rating: number
  new_rating: number
  delta: number
  perf_rating: number
  sig_after: number
}

export interface UserProfileResponse {
  user: UserSummary
  season: SeasonOut
  current_rating: number
  max_rating: number
  contests_count: number
  history: ProfileRatingPoint[]
  external_ratings: ExternalRatingOut[]
}

export interface CanonicalStandingItem {
  student_id: string
  name: string | null
  rank: number | null
  solved: number
  penalty: number
  is_rated: boolean
}

export interface CanonicalContestPayload {
  schema_version: number
  contest_id: string
  title: string
  contest_time: string
  source: string
  weight: number
  is_rated: boolean
  season_id: number | null
  standings: CanonicalStandingItem[]
}

export interface PreviewStandingRow {
  student_id: string
  raw_name: string | null
  matched_user: boolean
  matched_display_name: string | null
  user_is_active: boolean | null
  rank: number
  solved: number
  penalty: number
  is_rated: boolean
}

export interface ContestImportPreviewResponse {
  canonical: CanonicalContestPayload
  rows: PreviewStandingRow[]
  unmatched_student_ids: string[]
  warnings: string[]
}
