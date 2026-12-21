import type { ProblemRules, PracticeContributionApi } from '../types'
import type { PracticeRatingConfigApi, PracticeSummaryApi, PracticeTierConfigApi } from '../types'

/**
 * Frontend helpers & API adapters for Season Practice Rating (线上练习分).
 *
 * All live data now comes directly from the backend APIs (`/api/practice-rating/config`,
 * `/api/leaderboard`, `/api/users/{student_id}`, `/api/online-contests`).
 */

export type PracticePlatform = 'codeforces' | 'atcoder' | 'nowcoder'

export type PracticeContestTierKey =
  | 'cf_div1'
  | 'cf_div1_div2'
  | 'cf_div2'
  | 'cf_div3'
  | 'cf_div4'
  | 'atc_arc_div1'
  | 'atc_arc'
  | 'atc_arc_div2'
  | 'atc_abc'
  | 'nc_challenge'
  | 'nc_practice'
  | 'nc_newbie'
  | 'nc_weekly'

export type PracticeRuleMatch = { kind: 'exact'; count: number } | { kind: 'from_top'; offset: number }

export interface PracticeTierStep {
  match: PracticeRuleMatch
  points: number // multiple of 0.1
}

export interface PracticeTierConfig {
  key: PracticeContestTierKey
  platform: PracticePlatform
  label: string
  shortLabel: string
  description: string
  enabled: boolean
  steps: PracticeTierStep[]
}

export interface PracticeSyncSchedule {
  hotDays: number
  hotHours: number
  warmDays: number
  warmHours: number
  coldDays: number
  coldHours: number
}

export interface PracticeRatingConfig extends ProblemRules {
  enabled: boolean
  dailyCap: number
  weeklyCap: number
  seasonCap: number
  seasonStartAt: string // YYYY-MM-DDTHH:mm (Asia/Shanghai)
  mergeSubproblems: boolean
  syncSchedule: PracticeSyncSchedule
  tiers: Record<PracticeContestTierKey, PracticeTierConfig>
}

export interface ContestContributionItem {
  source: 'contest'
  id: string
  platform: PracticePlatform
  externalId: string
  title: string
  tierKey: PracticeContestTierKey | string | null
  contestDate: string
  participationType: 'official' | 'virtual' | 'upsolve'
  totalSlots: number
  solvedSlots: number
  mergedNote?: string
  slotLabels: string[]
  acDate: string
  weekKey: string
  rawPoints: number
  matchedLabel: string
}

export interface DailyLedgerRow {
  date: string
  weekKey: string
  rawPoints: number
  afterDailyCap: number
  dailyCapped: boolean
  contests: string[]
}

export interface WeeklyLedgerRow {
  weekKey: string
  weekLabel: string
  sumDailyPoints: number
  afterWeeklyCap: number
  weeklyCapped: boolean
  daysCount: number
}

export interface MemberPracticeSummary {
  totalPoints: number
  rawPointsTotal: number
  seasonCap: number
  todayPoints: number
  dailyCap: number
  thisWeekPoints: number
  weeklyCap: number
  contestsScoredCount: number
  problemsScoredCount: number
  problemDailyCap: number | null
  contributions: (ContestContributionItem | Extract<PracticeContributionApi, { source: 'problem' }>)[]
  dailyLedger: DailyLedgerRow[]
  weeklyLedger: WeeklyLedgerRow[]
}

export const TIER_ORDER: PracticeContestTierKey[] = [
  'cf_div1',
  'cf_div1_div2',
  'cf_div2',
  'cf_div3',
  'cf_div4',
  'atc_arc_div1',
  'atc_arc',
  'atc_arc_div2',
  'atc_abc',
  'nc_challenge',
  'nc_practice',
  'nc_newbie',
  'nc_weekly',
]

function defaultRanges(bounds: number[]) {
  return bounds.map((min_value, i) => ({
    min_value,
    max_value: bounds[i + 1] ?? null,
    points: [0.1, 0.3, 0.4, 0.5][i],
  }))
}
export function createDefaultPracticeConfig(): PracticeRatingConfig {
  return {
    enabled: true,
    problem_practice_enabled: true,
    problem_daily_cap: null,
    sheet_min_points: 0.1,
    rating_difficulty_steps: defaultRanges([1600, 1800, 2000, 2400]),
    atcoder_score_steps: defaultRanges([450, 550, 625, 750]),
    dailyCap: 6,
    weeklyCap: 18,
    seasonCap: 200,
    seasonStartAt: '',
    mergeSubproblems: true,
    syncSchedule: {
      hotDays: 3,
      hotHours: 12,
      warmDays: 14,
      warmHours: 72,
      coldDays: 30,
      coldHours: 168,
    },
    tiers: {
      cf_div1: {
        key: 'cf_div1',
        platform: 'codeforces',
        label: 'CF Div. 1',
        shortLabel: 'Div.1',
        description: '纯 Div.1（3 档，已去掉 ≥5 题档）',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 2 }, points: 1.0 },
          { match: { kind: 'exact', count: 3 }, points: 2.0 },
          { match: { kind: 'exact', count: 4 }, points: 2.5 },
        ],
      },
      cf_div1_div2: {
        key: 'cf_div1_div2',
        platform: 'codeforces',
        label: 'CF Div. 1 + Div. 2 / Global',
        shortLabel: 'Div.1+2',
        description: '4 档，4 题对齐 Div.2 4 题难度',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 4 }, points: 1.0 },
          { match: { kind: 'exact', count: 5 }, points: 1.5 },
          { match: { kind: 'exact', count: 6 }, points: 2.0 },
          { match: { kind: 'exact', count: 7 }, points: 2.5 },
        ],
      },
      cf_div2: {
        key: 'cf_div2',
        platform: 'codeforces',
        label: 'CF Div. 2 / Educational',
        shortLabel: 'Div.2',
        description: '核心基准锚点（4 题 +1.0）',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 4 }, points: 1.0 },
          { match: { kind: 'exact', count: 5 }, points: 1.5 },
          { match: { kind: 'exact', count: 6 }, points: 2.0 },
        ],
      },
      cf_div3: {
        key: 'cf_div3',
        platform: 'codeforces',
        label: 'CF Div. 3',
        shortLabel: 'Div.3',
        description: '相对总槽位数 N 评定（N-1 起评）',
        enabled: true,
        steps: [
          { match: { kind: 'from_top', offset: 1 }, points: 1.0 },
          { match: { kind: 'from_top', offset: 0 }, points: 1.5 },
        ],
      },
      cf_div4: {
        key: 'cf_div4',
        platform: 'codeforces',
        label: 'CF Div. 4',
        shortLabel: 'Div.4',
        description: '高于周赛门槛，AK 不低于牛客周赛',
        enabled: true,
        steps: [
          { match: { kind: 'from_top', offset: 1 }, points: 0.5 },
          { match: { kind: 'from_top', offset: 0 }, points: 1.0 },
        ],
      },
      atc_arc_div1: {
        key: 'atc_arc_div1',
        platform: 'atcoder',
        label: 'AtCoder ARC++ (Div. 1)',
        shortLabel: 'ARC++',
        description: 'ARC Div.1（Rated 1600~2799），对标 CF Div.1',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 2 }, points: 1.0 },
          { match: { kind: 'exact', count: 3 }, points: 2.0 },
          { match: { kind: 'exact', count: 4 }, points: 2.5 },
        ],
      },
      atc_arc: {
        key: 'atc_arc',
        platform: 'atcoder',
        label: 'AtCoder ARC（标准）',
        shortLabel: 'ARC',
        description: '标准 ARC（Rated ~2799），对标 CF Div.2',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 2 }, points: 1.0 },
          { match: { kind: 'exact', count: 3 }, points: 1.5 },
          { match: { kind: 'exact', count: 4 }, points: 2.0 },
        ],
      },
      atc_arc_div2: {
        key: 'atc_arc_div2',
        platform: 'atcoder',
        label: 'AtCoder ARC-- (Div. 2)',
        shortLabel: 'ARC--',
        description: 'ARC Div.2（Rated ~1999），介于 Div.2 与 Div.3 之间',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 3 }, points: 1.0 },
          { match: { kind: 'exact', count: 4 }, points: 1.5 },
          { match: { kind: 'from_top', offset: 0 }, points: 1.5 },
        ],
      },
      atc_abc: {
        key: 'atc_abc',
        platform: 'atcoder',
        label: 'AtCoder ABC',
        shortLabel: 'ABC',
        description: '7 题结构，5 题 (A-E) 起评',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 5 }, points: 0.5 },
          { match: { kind: 'exact', count: 6 }, points: 1.5 },
          { match: { kind: 'exact', count: 7 }, points: 2.5 },
        ],
      },
      nc_challenge: {
        key: 'nc_challenge',
        platform: 'nowcoder',
        label: '牛客挑战赛',
        shortLabel: '挑战赛',
        description: '高难常规赛，对标 CF Div.2+ / Div.1',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 3 }, points: 1.0 },
          { match: { kind: 'exact', count: 4 }, points: 1.5 },
          { match: { kind: 'exact', count: 5 }, points: 2.0 },
          { match: { kind: 'from_top', offset: 0 }, points: 2.5 },
        ],
      },
      nc_practice: {
        key: 'nc_practice',
        platform: 'nowcoder',
        label: '牛客练习赛',
        shortLabel: '练习赛',
        description: '常规 6 题场，对标 CF Div.2',
        enabled: true,
        steps: [
          { match: { kind: 'exact', count: 4 }, points: 1.0 },
          { match: { kind: 'exact', count: 5 }, points: 1.5 },
          { match: { kind: 'from_top', offset: 0 }, points: 2.0 },
        ],
      },
      nc_newbie: {
        key: 'nc_newbie',
        platform: 'nowcoder',
        label: '牛客小白月赛',
        shortLabel: '小白月赛',
        description: '难于周赛：N-1 题 +0.5，AK +1.0',
        enabled: true,
        steps: [
          { match: { kind: 'from_top', offset: 1 }, points: 0.5 },
          { match: { kind: 'from_top', offset: 0 }, points: 1.0 },
        ],
      },
      nc_weekly: {
        key: 'nc_weekly',
        platform: 'nowcoder',
        label: '牛客周赛',
        shortLabel: '周赛',
        description: '入门常规赛：必须 AK 才得 +1.0',
        enabled: true,
        steps: [{ match: { kind: 'from_top', offset: 0 }, points: 1.0 }],
      },
    },
  }
}

/** Format an ISO datetime into Asia/Shanghai `YYYY-MM-DDTHH:mm` for datetime-local inputs. */
export function isoToBeijingInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const bj = new Date(d.getTime() + 8 * 3600_000)
  return bj.toISOString().slice(0, 16)
}

/** Convert an Asia/Shanghai `YYYY-MM-DDTHH:mm` input string to an ISO string with +08:00 offset. */
export function beijingInputToIso(val: string | null | undefined): string | null {
  if (!val || !val.trim()) return null
  const trimmed = val.trim()
  if (/[+-]\d\d:?\d\d$|Z$/i.test(trimmed)) return trimmed
  return trimmed.length === 16 ? `${trimmed}:00+08:00` : `${trimmed}+08:00`
}

export function fromApiPracticeConfig(apiCfg: PracticeRatingConfigApi): PracticeRatingConfig {
  const defaults = createDefaultPracticeConfig()
  const tiers = { ...defaults.tiers }
  for (const key of TIER_ORDER) {
    const raw = apiCfg.tiers?.[key]
    if (raw) {
      tiers[key] = {
        key,
        platform: raw.platform,
        label: raw.label,
        shortLabel: raw.short_label,
        description: raw.description,
        enabled: raw.enabled,
        steps: raw.steps,
      }
    }
  }
  return {
    enabled: apiCfg.enabled,
    problem_practice_enabled: apiCfg.problem_practice_enabled,
    problem_daily_cap: apiCfg.problem_daily_cap,
    sheet_min_points: apiCfg.sheet_min_points ?? 0.1,
    rating_difficulty_steps: apiCfg.rating_difficulty_steps,
    atcoder_score_steps: apiCfg.atcoder_score_steps,
    dailyCap: apiCfg.daily_cap,
    weeklyCap: apiCfg.weekly_cap,
    seasonCap: apiCfg.season_cap,
    seasonStartAt: isoToBeijingInput(apiCfg.season_start_at),
    mergeSubproblems: apiCfg.merge_subproblems,
    syncSchedule: {
      hotDays: apiCfg.sync_schedule.hot_days,
      hotHours: apiCfg.sync_schedule.hot_hours,
      warmDays: apiCfg.sync_schedule.warm_days,
      warmHours: apiCfg.sync_schedule.warm_hours,
      coldDays: apiCfg.sync_schedule.cold_days,
      coldHours: apiCfg.sync_schedule.cold_hours,
    },
    tiers,
  }
}

function normalizeRange(step: ProblemRules['rating_difficulty_steps'][number]) {
  return { ...step, points: Math.max(0, roundDeci(step.points)) }
}

export function toApiPracticeConfig(cfg: PracticeRatingConfig): PracticeRatingConfigApi {
  const tiers: Record<string, PracticeTierConfigApi> = {}
  for (const key of TIER_ORDER) {
    const t = cfg.tiers[key]
    tiers[key] = {
      key: t.key,
      platform: t.platform,
      label: t.label,
      short_label: t.shortLabel,
      description: t.description,
      enabled: t.enabled,
      steps: t.steps.map((s) => ({
        match:
          s.match.kind === 'exact'
            ? { kind: 'exact', count: Math.max(1, Math.round(s.match.count)) }
            : { kind: 'from_top', offset: Math.max(0, Math.round(s.match.offset)) },
        points: Math.max(0, roundDeci(s.points)),
      })),
    }
  }
  return {
    enabled: cfg.enabled,
    problem_practice_enabled: cfg.problem_practice_enabled,
    problem_daily_cap: cfg.problem_daily_cap == null ? null : Math.max(0, roundDeci(cfg.problem_daily_cap)),
    sheet_min_points: Math.max(0, roundDeci(cfg.sheet_min_points ?? 0.1)),
    rating_difficulty_steps: cfg.rating_difficulty_steps.map(normalizeRange),
    atcoder_score_steps: cfg.atcoder_score_steps.map(normalizeRange),
    daily_cap: Math.max(0, roundDeci(cfg.dailyCap)),
    weekly_cap: Math.max(0, roundDeci(cfg.weeklyCap)),
    season_cap: Math.max(0, roundDeci(cfg.seasonCap)),
    season_start_at: beijingInputToIso(cfg.seasonStartAt),
    merge_subproblems: cfg.mergeSubproblems,
    sync_schedule: {
      hot_days: Math.max(0, Math.round(cfg.syncSchedule.hotDays)),
      hot_hours: Math.max(1, Math.round(cfg.syncSchedule.hotHours)),
      warm_days: Math.max(0, Math.round(cfg.syncSchedule.warmDays)),
      warm_hours: Math.max(1, Math.round(cfg.syncSchedule.warmHours)),
      cold_days: Math.max(0, Math.round(cfg.syncSchedule.coldDays)),
      cold_hours: Math.max(1, Math.round(cfg.syncSchedule.coldHours)),
    },
    tiers,
  }
}

export function fromApiPracticeSummary(
  apiSummary: PracticeSummaryApi | null | undefined,
  fallbackConfig: PracticeRatingConfig
): MemberPracticeSummary {
  if (!apiSummary) {
    return {
      totalPoints: 0,
      rawPointsTotal: 0,
      seasonCap: fallbackConfig.seasonCap,
      todayPoints: 0,
      dailyCap: fallbackConfig.dailyCap,
      thisWeekPoints: 0,
      weeklyCap: fallbackConfig.weeklyCap,
      problemsScoredCount: 0,
      problemDailyCap: fallbackConfig.problem_daily_cap,
      contestsScoredCount: 0,
      contributions: [],
      dailyLedger: [],
      weeklyLedger: [],
    }
  }
  return {
    totalPoints: apiSummary.total_points,
    rawPointsTotal: apiSummary.raw_points_total,
    seasonCap: apiSummary.season_cap,
    todayPoints: apiSummary.today_points,
    dailyCap: apiSummary.daily_cap,
    thisWeekPoints: apiSummary.this_week_points,
    weeklyCap: apiSummary.weekly_cap,
    contestsScoredCount: apiSummary.contests_scored_count,
    problemsScoredCount: apiSummary.problems_scored_count ?? 0,
    problemDailyCap: apiSummary.problem_daily_cap ?? null,
    contributions: (apiSummary.contributions ?? []).map((c) =>
      c.source === 'problem'
        ? c
        : {
            source: 'contest' as const,
            id: c.id,
            platform: (c.platform as PracticePlatform) || 'codeforces',
            externalId: c.external_id,
            title: c.title,
            tierKey: c.tier_key,
            contestDate: c.contest_date,
            participationType:
              c.participation_type === 'virtual' || c.participation_type === 'upsolve'
                ? c.participation_type
                : 'official',
            totalSlots: c.total_slots,
            solvedSlots: c.solved_slots,
            slotLabels: c.slot_labels ?? [],
            acDate: c.ac_date,
            weekKey: c.week_key,
            rawPoints: c.raw_points,
            matchedLabel: c.matched_label,
          }
    ),
    dailyLedger: (apiSummary.daily_ledger ?? []).map((d) => ({
      date: d.date,
      weekKey: d.week_key,
      rawPoints: d.raw_points,
      afterDailyCap: d.after_daily_cap,
      dailyCapped: d.daily_capped,
      contests: d.contests ?? [],
    })),
    weeklyLedger: (apiSummary.weekly_ledger ?? []).map((w) => ({
      weekKey: w.week_key,
      weekLabel: w.week_label,
      sumDailyPoints: w.sum_daily_points,
      afterWeeklyCap: w.after_weekly_cap,
      weeklyCapped: w.weekly_capped,
      daysCount: w.days_count,
    })),
  }
}

export function roundDeci(val: number): number {
  return Math.round(val * 10) / 10
}

export function toDeciPoints(val: number): number {
  return Math.round(val * 10)
}

export function fromDeciPoints(tenths: number): number {
  return tenths / 10
}

export function formatDeciNumber(val: number): string {
  const rounded = roundDeci(val)
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function formatRuleMatch(match: PracticeRuleMatch): string {
  if (match.kind === 'exact') return `${match.count} 题`
  if (match.offset === 0) return 'AK'
  return `N-${match.offset}`
}

/** Sort tier steps cleanly: exact count ascending (2,3,4...), then from_top descending offset (N-2, N-1, AK). */
export function sortTierSteps(steps: PracticeTierStep[]): PracticeTierStep[] {
  return [...steps].sort((a, b) => {
    const aExact = a.match.kind === 'exact' ? 0 : 1
    const bExact = b.match.kind === 'exact' ? 0 : 1
    if (aExact !== bExact) return aExact - bExact
    if (a.match.kind === 'exact' && b.match.kind === 'exact') {
      if (a.match.count !== b.match.count) return a.match.count - b.match.count
    } else if (a.match.kind === 'from_top' && b.match.kind === 'from_top') {
      if (a.match.offset !== b.match.offset) return b.match.offset - a.match.offset
    }
    return a.points - b.points
  })
}

export function formatTierStepsSummary(steps: PracticeTierStep[]): string {
  if (!steps.length) return '未设置档位'
  return sortTierSteps(steps)
    .map((s) => `${formatRuleMatch(s.match)} +${formatDeciNumber(s.points)}`)
    .join(' · ')
}

export function normalizeProblemSlot(index: string, mergeSubproblems = true): string {
  const trimmed = index.trim().toUpperCase()
  if (!mergeSubproblems) return trimmed
  const m = trimmed.match(/^([A-Z]+)\d+$/)
  return m ? m[1] : trimmed
}

export function classifyOnlineContest(
  platform: string,
  externalId: string,
  title: string
): PracticeContestTierKey | null {
  const p = platform.toLowerCase()
  const cid = externalId.toLowerCase()
  const t = title.trim()
  const tl = t.toLowerCase()

  if (p === 'codeforces') {
    if (
      tl.includes('april fools') ||
      tl.includes('kotlin heroes') ||
      tl.includes('unrated') ||
      tl.includes('icpc') ||
      tl.includes('mirror')
    ) {
      return null
    }
    const hasDiv1 = /div\.?\s*1\b/i.test(t)
    const hasDiv2 = /div\.?\s*2\b/i.test(t)
    if (
      (hasDiv1 && hasDiv2) ||
      tl.includes('global round') ||
      tl.includes('codeton') ||
      tl.includes('pinely') ||
      tl.includes('good bye') ||
      /\bhello\s+20\d\d/i.test(t)
    ) {
      return 'cf_div1_div2'
    }
    if (hasDiv1) return 'cf_div1'
    if (hasDiv2 || tl.includes('educational codeforces')) return 'cf_div2'
    if (/div\.?\s*3\b/i.test(t)) return 'cf_div3'
    if (/div\.?\s*4\b/i.test(t)) return 'cf_div4'
    return null
  }

  if (p === 'atcoder') {
    if (cid.startsWith('agc') || cid.startsWith('ahc') || cid.startsWith('adt') || cid.startsWith('awc')) {
      return null
    }
    if (cid.startsWith('abc') || tl.includes('beginner contest')) return 'atc_abc'
    if (cid.startsWith('arc') || tl.includes('regular contest')) {
      if (/div\.?\s*1\b/i.test(t) || tl.includes('arc++') || tl.includes('regular contest++')) {
        return 'atc_arc_div1'
      }
      if (/div\.?\s*2\b/i.test(t) || tl.includes('arc--') || tl.includes('regular contest--')) {
        return 'atc_arc_div2'
      }
      return 'atc_arc'
    }
    return null
  }

  if (p === 'nowcoder') {
    if (
      t.includes('多校') ||
      t.includes('寒假') ||
      t.includes('暑假') ||
      t.includes('训练营') ||
      t.includes('集训营')
    ) {
      return null
    }
    if (t.includes('挑战赛')) return 'nc_challenge'
    if (t.includes('练习赛')) return 'nc_practice'
    if (t.includes('小白月赛') || t.includes('月赛')) return 'nc_newbie'
    if (t.includes('周赛')) return 'nc_weekly'
    return null
  }

  return null
}

export function evaluateContestPracticeScore(
  tier: PracticeTierConfig | null | undefined,
  totalSlots: number,
  solvedSlots: number
): { points: number; matchedStep: PracticeTierStep | null } {
  if (!tier || !tier.enabled || totalSlots <= 0 || solvedSlots <= 0) {
    return { points: 0, matchedStep: null }
  }
  let bestDeci = 0
  let bestStep: PracticeTierStep | null = null
  for (const step of tier.steps) {
    const required = step.match.kind === 'exact' ? step.match.count : Math.max(1, totalSlots - step.match.offset)
    if (solvedSlots >= required) {
      const tenths = toDeciPoints(step.points)
      if (tenths > bestDeci) {
        bestDeci = tenths
        bestStep = step
      }
    }
  }
  return { points: fromDeciPoints(bestDeci), matchedStep: bestStep }
}

export interface AutoSyncBadgeInfo {
  label: string
  shortLabel: string
  detail: string
  autoEnabled: boolean
  toneClass: string
}

export function getAutoSyncBadge(
  startTimeIso: string,
  durationSeconds: number,
  schedule: PracticeSyncSchedule,
  nowMs = Date.now()
): AutoSyncBadgeInfo {
  const endMs = new Date(startTimeIso).getTime() + durationSeconds * 1000
  const ageDays = (nowMs - endMs) / 86400_000
  if (ageDays < 0) {
    return {
      label: '赛后自动同步',
      shortLabel: '待开赛',
      detail: '比赛结束后将按热区频率自动同步',
      autoEnabled: true,
      toneClass: 'bg-[#0071E3]/10 text-[#0071E3]',
    }
  }
  if (ageDays <= schedule.hotDays) {
    return {
      label: `每 ${schedule.hotHours}h 自动更新`,
      shortLabel: `自动 ${schedule.hotHours}h`,
      detail: `结束 ${schedule.hotDays} 天内（补题高峰期），每 ${schedule.hotHours} 小时自动同步一次，也可随时手动刷新`,
      autoEnabled: true,
      toneClass: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
    }
  }
  if (ageDays <= schedule.warmDays) {
    const days = Math.round((schedule.warmHours / 24) * 10) / 10
    return {
      label: `每 ${days} 天自动更新`,
      shortLabel: `自动 ${days}天`,
      detail: `结束 ${schedule.hotDays}~${schedule.warmDays} 天内，每 ${schedule.warmHours} 小时自动同步一次，也可随时手动刷新`,
      autoEnabled: true,
      toneClass: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/80',
    }
  }
  if (ageDays <= schedule.coldDays) {
    const days = Math.round((schedule.coldHours / 24) * 10) / 10
    return {
      label: `每 ${days} 天自动更新`,
      shortLabel: `自动 ${days}天`,
      detail: `结束 ${schedule.warmDays}~${schedule.coldDays} 天内，每 ${schedule.coldHours} 小时自动同步一次，也可随时手动刷新`,
      autoEnabled: true,
      toneClass: 'bg-slate-100 text-[#424245] ring-1 ring-black/[0.08]',
    }
  }
  return {
    label: '已停止自动更新 · 可手动同步',
    shortLabel: '仅手动刷新',
    detail: `结束超过 ${schedule.coldDays} 天已停止自动同步以防限流；补题后可随时点「刷新本场数据」即时计分`,
    autoEnabled: false,
    toneClass: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200/80',
  }
}

export const formatHalfNumber = formatDeciNumber
