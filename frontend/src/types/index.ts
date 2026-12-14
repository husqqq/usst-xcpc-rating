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
  cf_handles?: string[]
  atcoder_handles?: string[]
  created_at: string
}

export interface AdminMember extends UserSummary {
  student_id: string
  participation_count: number
}

export interface SkippedMember {
  row: number
  student_id: string
  reason: string
}

export type ReplayStatus = 'idle' | 'queued' | 'running' | 'failed'

export interface SeasonOut {
  id: number
  name: string
  is_current: boolean
  initial_rating: number
  algorithm: string
  algorithm_config: Record<string, unknown>
  replay_status?: ReplayStatus
  replay_error?: string | null
  replay_updated_at?: string | null
  created_at: string
  contests_count: number
}

export interface SeasonReplayStatusOut {
  season_id: number
  status: ReplayStatus
  last_recalculated_records: number | null
  last_error: string | null
  updated_at: string | null
}

export interface ExternalRatingOut {
  id?: number | null
  platform: 'codeforces' | 'atcoder' | string
  handle: string
  is_primary?: boolean
  current_rating: number | null
  max_rating: number | null
  rank_title: string | null
  history_json: Record<string, unknown>[] | null
  stats_json?: Record<string, unknown> | null
  sync_status: string
  last_error: string | null
  synced_at: string | null
}

export interface HeatmapCellOut {
  date: string
  ac: number
  submissions: number
  max_diff?: number | null
}

export interface TagStatOut {
  tag: string
  count: number
}

export interface DifficultyStatOut {
  bucket: number
  label: string
  count: number
}

export interface TrainingSummaryOut {
  total_solved: number
  cf_solved: number
  atcoder_solved: number
  solved_7d: number
  solved_30d: number
  total_submissions: number
  ac_submissions: number
  active_days_365: number
  current_streak: number
  max_streak: number
  heatmap: HeatmapCellOut[]
  tags: TagStatOut[]
  difficulties: DifficultyStatOut[]
}

export interface LeaderboardRow {
  rank: number
  overall_rank?: number | null
  student_id: string
  display_name: string
  grade: string | null
  current_rating: number
  max_rating: number
  contests_count: number
  last_delta: number | null
  cf_handle: string | null
  cf_handles?: string[]
  cf_rating: number | null
  cf_max_rating?: number | null
  cf_rank_title?: string | null
  atcoder_handle: string | null
  atcoder_handles?: string[]
  atcoder_rating: number | null
  atcoder_max_rating?: number | null
  atcoder_rank_title?: string | null
}

export interface LeaderboardResponse {
  season: SeasonOut
  rows: LeaderboardRow[]
  available_grades?: string[]
  grade_counts?: Record<string, number>
  total_count?: number
}

export interface ContestSummary {
  id: number
  season_id: number
  slug: string
  title: string
  contest_time: string
  source_type: string
  scoring_mode?: 'icpc' | 'ioi' | 'award' | string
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
  score?: number | null
  award?: string | null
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
  training_summary: TrainingSummaryOut
}

export interface CanonicalStandingItem {
  student_id: string
  name: string | null
  rank: number | null
  solved: number
  penalty: number
  score?: number | null
  award?: string | null
  is_rated: boolean
}

export interface CanonicalContestPayload {
  schema_version: number
  contest_id: string
  title: string
  contest_time: string
  source: string
  scoring_mode?: 'icpc' | 'ioi' | 'award' | string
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
  score?: number | null
  award?: string | null
  is_rated: boolean
}

export interface ContestImportPreviewResponse {
  canonical: CanonicalContestPayload
  rows: PreviewStandingRow[]
  unmatched_student_ids: string[]
  warnings: string[]
}
