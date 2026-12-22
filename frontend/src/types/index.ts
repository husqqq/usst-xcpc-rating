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
  nowcoder_handle?: string | null
  hydro_handle?: string | null
  cf_handles?: string[]
  atcoder_handles?: string[]
  nowcoder_handles?: string[]
  hydro_handles?: string[]
  avatar_url?: string | null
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

export interface AdminSeasonBackfillJob {
  job_id: string | null
  status: 'idle' | 'running' | 'completed' | 'failed'
  season_id: number | null
  season_name: string | null
  since: string | null
  force: boolean
  all_contests: boolean
  total_contests: number
  processed_contests: number
  ok_contests: number
  failed_contests: number
  scored_users: number
  current_platform: string | null
  current_contest_title: string | null
  message: string | null
  error: string | null
  started_at: string | null
  updated_at: string | null
  finished_at: string | null
}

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
  is_frozen?: boolean
  frozen_at?: string | null
  start_at?: string
  end_at?: string | null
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
  platform: ExternalPlatform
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
  hydro_solved?: number
  nowcoder_solved?: number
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
  avatar_url?: string | null
  current_rating: number
  elo_rating?: number
  practice_rating?: number
  practice_today?: number
  practice_week?: number
  practice_month?: number
  practice_contests_count?: number
  total_rating?: number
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
  nowcoder_handle?: string | null
  hydro_handle?: string | null
  nowcoder_handles?: string[]
  hydro_handles?: string[]
  nowcoder_rating?: number | null
  nowcoder_max_rating?: number | null
  nowcoder_rank_title?: string | null
}

export interface LeaderboardResponse {
  season: SeasonOut
  rows: LeaderboardRow[]
  available_grades?: string[]
  grade_counts?: Record<string, number>
  total_count?: number
  is_frozen?: boolean
  frozen_at?: string | null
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
  avatar_url?: string | null
  is_active: boolean
  rating_visible?: boolean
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

export type HonorCategory = 'xcpc' | 'gplt' | 'lanqiao'
export type HonorPodium = '冠军' | '亚军' | '季军'
export type HonorDivision = 'C/C++ A组' | 'C/C++ B组' | 'Java A组' | 'Java B组' | 'Python A组' | 'Python B组'

export interface HonorMemberRef {
  student_id: string
  display_name: string
  grade: string | null
  is_active?: boolean
  avatar_url?: string | null
  current_rating: number | null
}

export interface HonorAwardOut {
  id: number
  honor_contest_id: number
  award_level: string
  award_label: string
  podium_title: string | null
  team_name: string | null
  solved_count: number | null
  total_problems: number | null
  overall_rank: number | null
  total_teams: number | null
  official_rank: number | null
  official_teams: number | null
  score: number | null
  division: HonorDivision | null
  members: HonorMemberRef[]
}

export interface HonorContestOut {
  id: number
  category: HonorCategory
  subtype: string
  subtype_label: string
  title: string
  contest_month: string
  year: number
  gplt_cutoff_nat1: number | null
  gplt_cutoff_nat2: number | null
  gplt_cutoff_nat3: number | null
  awards: HonorAwardOut[]
}

export interface HonorContestOption {
  id: number
  category: HonorCategory
  subtype: string
  subtype_label: string
  title: string
  contest_month: string
  year: number
  gplt_cutoff_nat1: number | null
  gplt_cutoff_nat2: number | null
  gplt_cutoff_nat3: number | null
  awards_count: number
}

export interface HonorXcpcSummary {
  gold: number
  silver: number
  bronze: number
  total: number
}

export interface HonorGpltSummary {
  nat1: number
  nat2: number
  nat3: number
  total: number
}

export interface HonorLanqiaoSummary extends HonorGpltSummary {
  prov1: number
  prov2: number
  prov3: number
  national_total: number
  provincial_total: number
}

export interface UserHonorSummaryOut {
  total: number
  xcpc_regional: HonorXcpcSummary
  xcpc_inv_city: HonorXcpcSummary
  gplt: HonorGpltSummary
  lanqiao: HonorLanqiaoSummary
}

export interface HonorSummaryOut extends UserHonorSummaryOut {
  contests_count: number
  members_count: number
}

export interface HonorsResponse {
  summary: HonorSummaryOut
  available_contests: HonorContestOption[]
  available_years: number[]
  contests: HonorContestOut[]
}

export interface UserHonorOut {
  award_id: number
  contest_id: number
  category: HonorCategory
  subtype: string
  subtype_label: string
  title: string
  contest_month: string
  year: number
  gplt_cutoff_nat1: number | null
  gplt_cutoff_nat2: number | null
  gplt_cutoff_nat3: number | null
  award_level: string
  award_label: string
  podium_title: string | null
  team_name: string | null
  solved_count: number | null
  total_problems: number | null
  overall_rank: number | null
  total_teams: number | null
  official_rank: number | null
  official_teams: number | null
  score: number | null
  division: HonorDivision | null
  members: HonorMemberRef[]
}

export interface AdminHonorAwardCreate {
  category: HonorCategory
  subtype: string
  title: string
  contest_month: string
  award_level: string
  podium_title?: HonorPodium | null
  member_student_ids: string[]
  gplt_cutoff_nat1?: number | null
  gplt_cutoff_nat2?: number | null
  gplt_cutoff_nat3?: number | null
  team_name?: string | null
  solved_count?: number | null
  total_problems?: number | null
  overall_rank?: number | null
  total_teams?: number | null
  official_rank?: number | null
  official_teams?: number | null
  score?: number | null
  division?: HonorDivision | null
}

export interface AdminHonorImportPreviewRow {
  row: number
  ok: boolean
  error: string | null
  item: AdminHonorAwardCreate | null
  matched_members: HonorMemberRef[]
  podium_title: string | null
}

export interface AdminHonorImportPreviewResponse {
  category: string
  rows: AdminHonorImportPreviewRow[]
  valid_items: AdminHonorAwardCreate[]
  errors: string[]
}

export interface AdminHonorBatchImportResponse {
  created_count: number
  contests_touched: number
}

export interface UserProfileResponse {
  user: UserSummary
  season: SeasonOut
  season_rating_visible?: boolean
  practice_rating_visible?: boolean
  current_rating: number
  elo_rating?: number
  practice_rating?: number
  practice_today?: number
  practice_week?: number
  practice_month?: number
  practice_contests_count?: number
  total_rating?: number
  max_rating: number
  contests_count: number
  history: ProfileRatingPoint[]
  external_ratings: ExternalRatingOut[]
  training_summary: TrainingSummaryOut
  practice_summary?: PracticeSummaryApi | null
  honors?: UserHonorOut[]
  honor_summary?: UserHonorSummaryOut
}

export type PracticeRuleMatchApi = { kind: 'exact'; count: number } | { kind: 'from_top'; offset: number }

export interface PracticeTierStepApi {
  match: PracticeRuleMatchApi
  points: number
}

export interface PracticeTierConfigApi {
  key: string
  platform: 'codeforces' | 'atcoder' | 'nowcoder'
  label: string
  short_label: string
  description: string
  enabled: boolean
  steps: PracticeTierStepApi[]
}

export interface PracticeSyncScheduleApi {
  hot_days: number
  hot_hours: number
  warm_days: number
  warm_hours: number
  cold_days: number
  cold_hours: number
}

export interface AtCoderSessionStatus {
  configured: boolean
  source: 'db' | 'env' | 'none'
  status: 'active' | 'expired' | 'unconfigured'
  account_handle: string | null
  updated_at: string | null
  last_verified_at: string | null
  last_error: string | null
}

export interface PracticeRatingConfigApi extends ProblemRules {
  enabled: boolean
  daily_cap: number
  weekly_cap: number
  season_cap: number
  season_start_at: string | null
  merge_subproblems: boolean
  sync_schedule: PracticeSyncScheduleApi
  tiers: Record<string, PracticeTierConfigApi>
}

export type PracticeContributionApi = {
  id: string
  platform: ExternalPlatform
  title: string
  ac_time: number
  ac_date: string
  week_key: string
  raw_points: number
  matched_label: string
} & (
  | {
      source: 'problem'
      problem_key: string
      url: string
      effective_difficulty: number | null
      official_score: number | null
      is_manual_difficulty: boolean
    }
  | {
      source?: 'contest'
      contest_id: number
      external_id: string
      tier_key: string | null
      contest_date: string
      participation_type: string
      total_slots: number
      solved_slots: number
      slot_labels: string[]
    }
)

export interface PracticeDailyLedgerApi {
  date: string
  week_key: string
  raw_points: number
  after_daily_cap: number
  daily_capped: boolean
  contests: string[]
}

export interface PracticeWeeklyLedgerApi {
  week_key: string
  week_label: string
  sum_daily_points: number
  after_weekly_cap: number
  weekly_capped: boolean
  days_count: number
}

export interface PracticeSummaryApi {
  problems_scored_count: number
  problem_daily_cap: number | null
  total_points: number
  raw_points_total: number
  season_cap: number
  today_points: number
  daily_cap: number
  this_week_points: number
  weekly_cap: number
  contests_scored_count: number
  contributions: PracticeContributionApi[]
  daily_ledger: PracticeDailyLedgerApi[]
  weekly_ledger: PracticeWeeklyLedgerApi[]
}

export interface MyContestProgressApi {
  solved_count: number
  total_count: number
  merged_slots: number
  total_slots: number
  has_merged_subproblems: boolean
  participation_type: 'official' | 'virtual' | 'upsolve' | 'none' | string
  earned_points: number
  matched_label: string | null
}

export type MatchStatus = 'matched_id' | 'matched_name' | 'ambiguous_name' | 'unmatched' | 'manual'

export interface MatchCandidate {
  student_id: string
  display_name: string
  grade: string | null
  is_active: boolean
}

export interface CanonicalStandingItem {
  row_key?: string | null
  student_id: string | null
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
  rank_mode?: 'auto' | 'explicit'
  weight: number
  is_rated: boolean
  season_id: number | null
  standings: CanonicalStandingItem[]
  row_bindings?: Record<string, string | null>
}

export interface PreviewStandingRow {
  row_key: string
  student_id: string | null
  raw_name: string | null
  matched_user: boolean
  matched_student_id?: string | null
  matched_display_name: string | null
  matched_grade?: string | null
  user_is_active: boolean | null
  match_status?: MatchStatus
  candidates?: MatchCandidate[]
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

export interface AdminContestRosterRow {
  row_key: string
  student_id: string | null
  bound_student_id?: string | null
  raw_name: string | null
  matched_user: boolean
  matched_display_name: string | null
  grade: string | null
  user_is_active: boolean | null
  match_status?: MatchStatus
  candidates?: MatchCandidate[]
  included: boolean
  raw_rank: number
  solved: number
  penalty: number
  score?: number | null
  award?: string | null
  is_rated: boolean
}

export interface AdminContestRosterResponse {
  contest_id: number
  season_id: number
  title: string
  scoring_mode: string
  is_rated: boolean
  has_raw_import: boolean
  rows: AdminContestRosterRow[]
}

export interface AdminContestRosterAssignment {
  row_key: string
  student_id: string
  is_rated: boolean
}

export interface AdminUpdateContestRosterRequest {
  assignments?: AdminContestRosterAssignment[]
  included_student_ids?: string[]
  entry_rated_overrides?: Record<string, boolean>
}

export interface AdminPendingBackfillContestRef {
  contest_id: number
  slug: string
  title: string
  contest_time: string
  is_rated: boolean
  scoring_mode: string
  solved: number
  penalty: number
  score?: number | null
  award?: string | null
  entry_is_rated: boolean
}

export interface AdminPendingBackfillMember {
  student_id: string
  display_name: string
  grade: string | null
  is_active: boolean
  contests: AdminPendingBackfillContestRef[]
}

export interface AdminSeasonBackfillsResponse {
  season_id: number
  contest_pending_counts: Record<string, number>
  contest_ambiguous_counts?: Record<string, number>
  members: AdminPendingBackfillMember[]
}

export interface AdminSeasonBackfillResponse {
  season_id: number
  updated_contests_count: number
  added_entries_count: number
  replay_queued: boolean
}

export type OnlinePlatform = 'codeforces' | 'atcoder' | 'nowcoder'
export type OnlineContestPhase = 'BEFORE' | 'CODING' | 'FINISHED'
export type OnlineParticipationType = 'official' | 'virtual' | 'upsolve'

export interface OnlineContestProblem {
  index: string
  problem_id?: string | null
  title?: string | null
  url?: string | null
  rating?: number | null
  points?: number | null
}

export interface OnlineProblemCell {
  ac_time?: number | null
  status: 'ac' | 'upsolved' | 'wa' | 'none'
  time_seconds?: number | null
  wrong_count?: number
  points?: number | null
  first_blood?: boolean
}

export interface OnlineContestSummary {
  id: number
  platform: OnlinePlatform | string
  external_id: string
  title: string
  phase: OnlineContestPhase | string
  start_time: string
  duration_seconds: number
  url: string
  problems_count: number
  participants_count: number
  bound_members_count: number
  standings_synced_at: string | null
  is_hidden?: boolean
  practice_tier?: string | null
  practice_tier_label?: string | null
  practice_enabled?: boolean | null
  practice_tier_override?: string | null
  practice_steps_override?: PracticeTierStepApi[] | null
  practice_effective_steps?: PracticeTierStepApi[]
  is_practice_eligible?: boolean
  has_custom_steps?: boolean
  my_progress?: MyContestProgressApi | null
}

export interface OnlineContestDetail extends OnlineContestSummary {
  problems: OnlineContestProblem[]
}

export interface OnlineContestResultRow {
  practice_points?: number
  merged_solved_slots?: number
  participation_type?: OnlineParticipationType
  team_rank: number | null
  global_rank: number | null
  student_id: string
  display_name: string
  grade: string | null
  avatar_url?: string | null
  is_active: boolean
  handle: string
  handle_display?: string | null
  solved_count: number
  points?: number | null
  penalty_seconds?: number | null
  old_rating?: number | null
  new_rating?: number | null
  rating_delta?: number | null
  performance?: number | null
  problems: Record<string, OnlineProblemCell>
}

export interface OnlineBoundMemberOut {
  student_id: string
  display_name: string
  grade: string | null
  avatar_url?: string | null
  handles: string[]
  primary_handle: string
  handle_display?: string | null
  current_rating: number | null
  rank_title: string | null
}

export interface OnlineContestDetailResponse {
  contest: OnlineContestDetail
  results: OnlineContestResultRow[]
  bound_members: OnlineBoundMemberOut[]
}

export interface UpcomingContestCard {
  kind: 'offline' | 'online'
  id: number
  platform?: OnlinePlatform | string | null
  external_id?: string | null
  title: string
  phase: 'BEFORE' | 'CODING' | string
  start_time: string
  duration_seconds: number
  location?: string | null
  url?: string | null
  note?: string | null
}

export interface AdminLogsResponse {
  channel: 'app' | 'error'
  file_exists: boolean
  total_matched: number
  lines: string[]
}

export interface OfflineContestOut {
  id: number
  title: string
  start_time: string
  duration_minutes: number
  location: string | null
  url: string | null
  note: string | null
  created_at: string
}

export interface AdminOfflineContestCreate {
  title: string
  start_time: string
  duration_minutes: number
  location?: string | null
  url?: string | null
  note?: string | null
}

export interface PracticeSyncJobOut {
  job_id: string | null
  status: 'idle' | 'queued' | 'running' | 'completed' | 'failed'
  trigger: 'bind' | 'manual' | 'admin' | null
  platforms: string[]
  total_contests: number
  processed_contests: number
  matched_contests: number
  failed_contests: number
  current_platform: string | null
  current_contest_title: string | null
  practice_rating_before: number | null
  practice_rating_after: number | null
  message: string | null
  error: string | null
  started_at: string | null
  finished_at: string | null
  updated_at: string | null
}

export type ExternalPlatform = 'codeforces' | 'atcoder' | 'nowcoder' | 'hydro'
export type SheetEdit = {
  slug: string
  title: string
  summary?: string
  tags?: string[]
  description_md?: string
  sort_order?: number
  is_published?: boolean
}
export type Sheet = Required<Omit<SheetEdit, 'description_md'>> & {
  id: number
  total_count: number
  solved_count: number
  total_points?: number
  earned_points?: number
  created_at: string
  updated_at: string
}
export type ProblemData = {
  problem_id: number
  platform: ExternalPlatform
  problem_key: string
  title: string
  url: string
  contest_external_id: string | null
  official_difficulty: number | null
  official_score: number | null
  manual_difficulty: number | null
  effective_points: number
}
export interface SheetSolver {
  student_id: string
  display_name: string
  grade: string | null
  is_active: boolean
  avatar_url: string | null
  first_ac_at: string
}
export type SheetTagInfo = { name: string; count: number }
export type Item = ProblemData & {
  solvers?: SheetSolver[]
  inactive_solvers?: SheetSolver[]
  id: number
  section_name: string
  sort_order: number
  note: string
  team_solved_count: number
  solved: boolean
  first_ac_at: string | null
}
export type Detail = Sheet & { description_md: string; items: Item[] }
export type Preview = {
  valid: boolean
  error: string | null
  section_name: string
  note: string
  platform: ExternalPlatform | null
  problem_key: string | null
  title: string
  url: string
  official_difficulty: number | null
  official_score: number | null
  manual_difficulty: number | null
  suggested_points: number
  problem_id?: number
  contest_external_id?: string | null
  tags?: string[]
  effective_points?: number
}
export type ItemInput = Partial<Omit<ProblemData, 'effective_points'>> &
  ({ problem_id: number } | { platform: ExternalPlatform; problem_key: string }) & {
    section_name?: string
    note?: string
    tags?: string[]
  }

export type SheetItemsPayload = { items: ItemInput[]; recalculate?: boolean }
export type ProblemQuery = {
  platform?: ExternalPlatform
  q?: string
  unrated_only?: boolean
  offset?: number
  limit?: number
}
export type DifficultyRangeStep = { min_value: number; max_value: number | null; points: number }
export interface ProblemRules {
  problem_practice_enabled: boolean
  problem_daily_cap: number | null
  sheet_min_points?: number
  rating_difficulty_steps: DifficultyRangeStep[]
  atcoder_score_steps: DifficultyRangeStep[]
}


export interface AtCoderVerifiedProblem {
  problem_key: string
  title: string
  url: string
  official_score: number | null
  first_ac_at: string
  effective_points: number
}

export interface AtCoderVerifyResponse {
  checked_contests: string[]
  verified_problems: AtCoderVerifiedProblem[]
  matched_count: number
  practice_rating_after: number
}

export interface QuickSyncResponse {
  mode: 'today' | 'sheets'
  sheet_slug: string | null
  synced_platforms: ExternalPlatform[]
  new_solves_count: number
  practice_rating_after: number
  today_points: number
  warnings: string[]
}
