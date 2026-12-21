import { ProblemRulesCard } from './ProblemRules'
import { useEffect, useRef, useState } from 'react'
import {
  Calendar,
  Clock,
  KeyRound,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { api } from '../api/client'
import {
  createDefaultPracticeConfig,
  formatTierStepsSummary,
  fromApiPracticeConfig,
  roundDeci,
  sortTierSteps,
  TIER_ORDER,
  toApiPracticeConfig,
  type PracticeContestTierKey,
  type PracticePlatform,
  type PracticeRatingConfig,
  type PracticeRuleMatch,
  type PracticeTierStep,
} from '../utils/practiceRating'
import type { AdminSeasonBackfillJob, AtCoderSessionStatus, SeasonOut } from '../types'

interface AdminPracticePanelProps {
  seasons: SeasonOut[]
  onFlash: (msg: string) => void
  onError: (msg: string) => void
  onReloadSeasons: () => Promise<void>
}

const PLATFORM_GROUPS: { id: PracticePlatform; title: string; excludedNote: string; badgeCls: string }[] = [
  {
    id: 'codeforces',
    title: 'Codeforces（5 个常规赛种）',
    excludedNote: '自动忽略：April Fools / Kotlin Heroes / ICPC 镜像 / Gym',
    badgeCls: 'bg-blue-50 text-[#0071E3] ring-1 ring-blue-200/80',
  },
  {
    id: 'atcoder',
    title: 'AtCoder（4 个赛种：ARC 按难度拆分三种 + ABC）',
    excludedNote: '自动忽略：AGC / AHC / ADT / AWC 及赞助娱乐赛',
    badgeCls: 'bg-slate-100 text-[#1D1D1F] ring-1 ring-black/[0.08]',
  },
  {
    id: 'nowcoder',
    title: '牛客 NowCoder（4 个常规赛种）',
    excludedNote: '自动忽略：牛客多校 / 寒暑假算法基础集训营 / 高校校赛',
    badgeCls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
  },
]

const inputCls =
  'h-10 rounded-xl border border-black/[0.08] bg-white px-3 text-sm text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none'

function matchToModeKey(match: PracticeRuleMatch): string {
  if (match.kind === 'exact') return 'exact'
  return `from_top_${match.offset}`
}

export function AdminPracticePanel({
  seasons,
  onFlash,
  onError,
  onReloadSeasons,
}: AdminPracticePanelProps) {
  const [config, setConfig] = useState<PracticeRatingConfig>(() => createDefaultPracticeConfig())
  const [loadingCfg, setLoadingCfg] = useState(true)
  const [saving, setSaving] = useState(false)
  const [recalculating, setRecalculating] = useState(false)
  const [dirty, setDirty] = useState(false)

  const currentSeason = seasons.find((s) => s.is_current)

  useEffect(() => {
    let cancelled = false
    setLoadingCfg(true)
    api
      .adminGetPracticeRatingConfig()
      .then((res) => {
        if (!cancelled) {
          setConfig(fromApiPracticeConfig(res))
          setDirty(false)
        }
      })
      .catch((e) => {
        if (!cancelled) onError(e instanceof Error ? e.message : '加载练习分规则失败')
      })
      .finally(() => {
        if (!cancelled) setLoadingCfg(false)
      })
    return () => {
      cancelled = true
    }
  }, [onError])

  const updateConfig = (updater: (prev: PracticeRatingConfig) => PracticeRatingConfig) => {
    setConfig((prev) => updater(prev))
    setDirty(true)
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      const sortedConfig: PracticeRatingConfig = {
        ...config,
        tiers: { ...config.tiers },
      }
      for (const k of TIER_ORDER) {
        sortedConfig.tiers[k] = {
          ...sortedConfig.tiers[k],
          steps: sortTierSteps(sortedConfig.tiers[k].steps),
        }
      }
      const saved = await api.adminUpdatePracticeRatingConfig(toApiPracticeConfig(sortedConfig))
      setConfig(fromApiPracticeConfig(saved))
      setDirty(false)
      await onReloadSeasons()
      onFlash('已保存练习分规则并完成本赛季全队练习分重算！')
    } catch (e) {
      onError(e instanceof Error ? e.message : '保存练习分规则失败')
    } finally {
      setSaving(false)
    }
  }

  const handleRecalculate = async () => {
    setRecalculating(true)
    try {
      const res = await api.adminRecalculatePracticeRating()
      onFlash(`已重算当前赛季全队练习分（共 ${res.users_count} 名有记录队员）`)
    } catch (e) {
      onError(e instanceof Error ? e.message : '重算练习分失败')
    } finally {
      setRecalculating(false)
    }
  }

  const handleResetDefaults = () => {
    const defaults = createDefaultPracticeConfig()
    defaults.seasonStartAt = config.seasonStartAt
    setConfig(defaults)
    setDirty(true)
    onFlash('已在编辑区恢复默认规则（日 6 / 周 18 / 总 200 及全部 13 个赛种分档），请点击「保存并重算」生效')
  }

  const updateTierStep = (
    tierKey: PracticeContestTierKey,
    stepIdx: number,
    nextStep: PracticeTierStep,
    autoSort = false
  ) => {
    updateConfig((prev) => {
      const tier = prev.tiers[tierKey]
      const updated = tier.steps.map((s, i) => (i === stepIdx ? nextStep : s))
      const steps = autoSort ? sortTierSteps(updated) : updated
      return { ...prev, tiers: { ...prev.tiers, [tierKey]: { ...tier, steps } } }
    })
  }

  const sortTierStepsInPlace = (tierKey: PracticeContestTierKey) => {
    setConfig((prev) => {
      const tier = prev.tiers[tierKey]
      return { ...prev, tiers: { ...prev.tiers, [tierKey]: { ...tier, steps: sortTierSteps(tier.steps) } } }
    })
  }

  const addTierStep = (tierKey: PracticeContestTierKey) => {
    updateConfig((prev) => {
      const tier = prev.tiers[tierKey]
      const sorted = sortTierSteps(tier.steps)
      const exactSteps = sorted.filter((s) => s.match.kind === 'exact')
      const lastExact = exactSteps[exactSteps.length - 1]
      const last = sorted[sorted.length - 1]
      const nextStep: PracticeTierStep =
        lastExact && lastExact.match.kind === 'exact'
          ? {
              match: { kind: 'exact', count: lastExact.match.count + 1 },
              points: roundDeci(lastExact.points + 0.1),
            }
          : { match: { kind: 'exact', count: 4 }, points: roundDeci((last?.points ?? 0) + 0.1) }
      return {
        ...prev,
        tiers: { ...prev.tiers, [tierKey]: { ...tier, steps: sortTierSteps([...sorted, nextStep]) } },
      }
    })
  }

  const removeTierStep = (tierKey: PracticeContestTierKey, stepIdx: number) => {
    updateConfig((prev) => {
      const tier = prev.tiers[tierKey]
      const steps = tier.steps.filter((_, i) => i !== stepIdx)
      return { ...prev, tiers: { ...prev.tiers, [tierKey]: { ...tier, steps } } }
    })
  }

  return (
    <div className="space-y-6">
      {/* Header Action Bar */}
      <div className="apple-card flex flex-col gap-4 border border-emerald-200/80 bg-emerald-50/40 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-600" />
            <h2 className="text-xl font-semibold text-[#1D1D1F]">线上练习 Rating 规则配置</h2>
            {loadingCfg && (
              <span className="rounded-full bg-black/[0.06] px-2.5 py-0.5 text-xs text-[#6E6E73]">
                加载中...
              </span>
            )}
            {dirty && (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                有未保存修改
              </span>
            )}
          </div>
          <p className="text-sm text-[#424245]">
            修改后点击「保存并重算」，规则将持久化至服务端并立即重算本赛季全队练习分（独立于竞赛分；单场比赛可在「在线比赛」详情页单独覆写分档）。
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={recalculating || saving || loadingCfg}
            onClick={() => void handleRecalculate()}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-4 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${recalculating ? 'animate-spin' : ''}`} />
            {recalculating ? '重算中...' : '立即全队重算'}
          </button>
          <button
            type="button"
            disabled={saving || loadingCfg}
            onClick={handleResetDefaults}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 text-sm font-medium text-[#424245] hover:bg-black/[0.04] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复默认
          </button>
          <button
            type="button"
            disabled={saving || loadingCfg}
            onClick={() => void handleSave()}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3] px-5 text-sm font-semibold text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? '保存重算中...' : '保存并重算'}
          </button>
        </div>
      </div>

      <SeasonBackfillCard
        currentSeason={currentSeason}
        onFlash={onFlash}
        onError={onError}
        onReloadSeasons={onReloadSeasons}
      />

      {/* Section 1: Caps & Season Window */}
      <AtCoderSessionCard onFlash={onFlash} onError={onError} />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="apple-card space-y-4 p-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-lg font-semibold text-[#1D1D1F]">
              <Calendar className="h-5 w-5 text-[#0071E3]" />
              当前赛季时间窗与三级上限
            </h3>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-[#1D1D1F]">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => updateConfig((p) => ({ ...p, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[#0071E3]"
              />
              启用练习分
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#6E6E73]">
                当前赛季开始时间（{currentSeason?.name ?? '当前赛季'}）
              </label>
              <input
                type="datetime-local"
                value={config.seasonStartAt}
                onChange={(e) => updateConfig((p) => ({ ...p, seasonStartAt: e.target.value }))}
                className={`${inputCls} w-full font-mono`}
              />
              <p className="mt-1 text-[11px] text-[#86868B]">
                线上赛按开赛时间判断，单题按首次 AC 时间判断
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-[#6E6E73]">
                当前赛季结束时间
              </label>
              <div className="flex h-10 items-center rounded-xl border border-dashed border-black/15 bg-[#F5F5F7] px-3 text-sm text-[#6E6E73]">
                进行中（无结束时间）
              </div>
              <p className="mt-1 text-[11px] text-[#86868B]">
                历史赛季已定格锁定，不再参与自动同步与重算
              </p>
            </div>
          </div>

          <div className="grid gap-3 pt-1 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6E6E73]">
                每日上限（步长 0.1）
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={config.dailyCap}
                onChange={(e) => updateConfig((p) => ({ ...p, dailyCap: roundDeci(Number(e.target.value)) }))}
                className={`${inputCls} w-full font-mono font-semibold`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6E6E73]">
                每周上限（周一~周日）
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={config.weeklyCap}
                onChange={(e) => updateConfig((p) => ({ ...p, weeklyCap: roundDeci(Number(e.target.value)) }))}
                className={`${inputCls} w-full font-mono font-semibold`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6E6E73]">
                赛季总上限
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={config.seasonCap}
                onChange={(e) => updateConfig((p) => ({ ...p, seasonCap: roundDeci(Number(e.target.value)) }))}
                className={`${inputCls} w-full font-mono font-semibold`}
              />
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 text-sm text-[#424245]">
            <input
              type="checkbox"
              checked={config.mergeSubproblems}
              onChange={(e) => updateConfig((p) => ({ ...p, mergeSubproblems: e.target.checked }))}
              className="h-4 w-4 accent-[#0071E3]"
            />
            <Layers className="h-4 w-4 text-[#6E6E73]" />
            <span>同字母拆分子题（如 A1/A2、D1/D2）合并为 1 个槽位计分</span>
          </label>
        </div>

        {/* Section 2: Tiered Auto-Sync Schedule */}
        <div className="apple-card space-y-4 p-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-lg font-semibold text-[#1D1D1F]">
              <Clock className="h-5 w-5 text-emerald-600" />
              在线比赛分层自动更新策略
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
              <RefreshCw className="h-3 w-3" />
              仅同步当前赛季
            </span>
          </div>

          <p className="text-xs leading-relaxed text-[#6E6E73]">
            在线比赛列表默认保留当前赛季开始以来的全部已结束场次。系统按比赛结束距今时长自动分级轮询，超期后停止自动轮询以防限流，队员补题后随时可在比赛详情页手动刷新。
          </p>

          <div className="space-y-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50/60 px-3.5 py-2.5 ring-1 ring-emerald-200/70">
              <span className="font-medium text-emerald-900">热区（补题高峰）</span>
              <div className="flex items-center gap-2 font-mono text-xs">
                <span>结束 ≤</span>
                <input
                  type="number"
                  min={1}
                  max={14}
                  value={config.syncSchedule.hotDays}
                  onChange={(e) =>
                    updateConfig((p) => ({
                      ...p,
                      syncSchedule: { ...p.syncSchedule, hotDays: Math.max(1, Number(e.target.value) || 1) },
                    }))
                  }
                  className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center"
                />
                <span>天 → 每</span>
                <input
                  type="number"
                  min={1}
                  max={48}
                  value={config.syncSchedule.hotHours}
                  onChange={(e) =>
                    updateConfig((p) => ({
                      ...p,
                      syncSchedule: { ...p.syncSchedule, hotHours: Math.max(1, Number(e.target.value) || 1) },
                    }))
                  }
                  className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center"
                />
                <span>小时更新</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sky-50/60 px-3.5 py-2.5 ring-1 ring-sky-200/70">
              <span className="font-medium text-sky-900">温区（延迟 VP / 补题）</span>
              <div className="flex items-center gap-2 font-mono text-xs">
                <span>≤</span>
                <input
                  type="number"
                  min={2}
                  max={60}
                  value={config.syncSchedule.warmDays}
                  onChange={(e) =>
                    updateConfig((p) => ({
                      ...p,
                      syncSchedule: { ...p.syncSchedule, warmDays: Math.max(2, Number(e.target.value) || 14) },
                    }))
                  }
                  className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center"
                />
                <span>天 → 每</span>
                <input
                  type="number"
                  min={12}
                  max={240}
                  value={config.syncSchedule.warmHours}
                  onChange={(e) =>
                    updateConfig((p) => ({
                      ...p,
                      syncSchedule: { ...p.syncSchedule, warmHours: Math.max(12, Number(e.target.value) || 72) },
                    }))
                  }
                  className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center"
                />
                <span>小时更新</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F5F5F7] px-3.5 py-2.5 ring-1 ring-black/[0.06]">
              <span className="font-medium text-[#1D1D1F]">冷区（长尾兜底）</span>
              <div className="flex items-center gap-2 font-mono text-xs">
                <span>≤</span>
                <input
                  type="number"
                  min={7}
                  max={180}
                  value={config.syncSchedule.coldDays}
                  onChange={(e) =>
                    updateConfig((p) => ({
                      ...p,
                      syncSchedule: { ...p.syncSchedule, coldDays: Math.max(7, Number(e.target.value) || 30) },
                    }))
                  }
                  className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center"
                />
                <span>天 → 每</span>
                <input
                  type="number"
                  min={24}
                  max={720}
                  value={config.syncSchedule.coldHours}
                  onChange={(e) =>
                    updateConfig((p) => ({
                      ...p,
                      syncSchedule: { ...p.syncSchedule, coldHours: Math.max(24, Number(e.target.value) || 168) },
                    }))
                  }
                  className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center"
                />
                <span>小时更新</span>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900 ring-1 ring-amber-200/70">
              <span>超过 {config.syncSchedule.coldDays} 天的本赛季比赛</span>
              <span className="font-semibold">停止自动轮询 · 保留个人手动刷新</span>
            </div>
          </div>
        </div>
      </div>

      {/* Section 2.5: Per-problem difficulty practice rules (full width) */}
      <ProblemRulesCard config={config} change={(patch) => updateConfig((p) => ({ ...p, ...patch }))} />

      {/* Section 3: 13 Contest Tiers Editor */}
      {PLATFORM_GROUPS.map((group) => {
        const groupTiers = TIER_ORDER.map((k) => config.tiers[k]).filter((t) => t.platform === group.id)
        return (
          <section key={group.id} className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold text-[#1D1D1F]">{group.title}</h3>
              <span className="text-xs text-[#86868B]">{group.excludedNote}</span>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              {groupTiers.map((tier) => (
                <div
                  key={tier.key}
                  className={`apple-card space-y-3.5 p-5 transition-opacity ${
                    tier.enabled ? '' : 'opacity-60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold text-[#1D1D1F]">{tier.label}</span>
                        <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${group.badgeCls}`}>
                          {tier.shortLabel}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#6E6E73]">{tier.description}</p>
                    </div>
                    <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs font-medium text-[#424245]">
                      <input
                        type="checkbox"
                        checked={tier.enabled}
                        onChange={(e) =>
                          updateConfig((p) => ({
                            ...p,
                            tiers: {
                              ...p.tiers,
                              [tier.key]: { ...tier, enabled: e.target.checked },
                            },
                          }))
                        }
                        className="h-4 w-4 accent-[#0071E3]"
                      />
                      计分
                    </label>
                  </div>

                  {/* Step rows */}
                  <div className="space-y-2">
                    {tier.steps.map((step, idx) => {
                      const modeKey = matchToModeKey(step.match)
                      return (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center gap-2 rounded-xl bg-[#FAFAFC] px-3 py-2 ring-1 ring-black/[0.05]"
                        >
                          <select
                            value={modeKey}
                            onChange={(e) => {
                              const v = e.target.value
                              const nextMatch: PracticeRuleMatch =
                                v === 'exact'
                                  ? { kind: 'exact', count: step.match.kind === 'exact' ? step.match.count : 4 }
                                  : { kind: 'from_top', offset: Number(v.replace('from_top_', '')) }
                              updateTierStep(tier.key, idx, { ...step, match: nextMatch }, true)
                            }}
                            className="h-8 rounded-lg border border-black/10 bg-white px-2 text-xs font-medium text-[#1D1D1F]"
                          >
                            <option value="exact">绝对过题数 (≥ X 题)</option>
                            <option value="from_top_0">相对：AK (全部 N 题)</option>
                            <option value="from_top_1">相对：N - 1 题</option>
                            <option value="from_top_2">相对：N - 2 题</option>
                          </select>

                          {step.match.kind === 'exact' && (
                            <div className="inline-flex items-center gap-1 text-xs text-[#424245]">
                              <span>≥</span>
                              <input
                                type="number"
                                min={1}
                                max={15}
                                value={step.match.count}
                                onChange={(e) =>
                                  updateTierStep(tier.key, idx, {
                                    ...step,
                                    match: { kind: 'exact', count: Math.max(1, Number(e.target.value) || 1) },
                                  })
                                }
                                onBlur={() => sortTierStepsInPlace(tier.key)}
                                className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center font-mono text-xs font-semibold"
                              />
                              <span>题</span>
                            </div>
                          )}

                          <div className="ml-auto inline-flex items-center gap-1.5 text-xs">
                            <span className="font-mono font-semibold text-emerald-700">+</span>
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              max="20"
                              value={step.points}
                              onChange={(e) =>
                                updateTierStep(tier.key, idx, {
                                  ...step,
                                  points: Math.max(0, roundDeci(Number(e.target.value))),
                                })
                              }
                              onBlur={() => sortTierStepsInPlace(tier.key)}
                              className="h-8 w-16 rounded-lg border border-black/10 bg-white px-2 text-center font-mono text-xs font-bold text-emerald-700"
                            />
                            <span className="text-[#6E6E73]">分</span>
                            <button
                              type="button"
                              onClick={() => removeTierStep(tier.key, idx)}
                              title="删除此档"
                              className="ml-1 rounded-lg p-1 text-[#86868B] hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-xs text-emerald-700">
                      {formatTierStepsSummary(tier.steps)}
                    </span>
                    <button
                      type="button"
                      onClick={() => addTierStep(tier.key)}
                      className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-3 py-1 text-xs font-medium text-[#1D1D1F] hover:bg-black/[0.09]"
                    >
                      <Plus className="h-3 w-3" />
                      新增档位
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function AtCoderSessionCard({
  onFlash,
  onError,
}: {
  onFlash: (msg: string) => void
  onError: (msg: string) => void
}) {
  const [status, setStatus] = useState<AtCoderSessionStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [cookieInput, setCookieInput] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    api
      .adminGetAtCoderSession()
      .then((res) => {
        if (!cancelled) setStatus(res)
      })
      .catch((e) => {
        if (!cancelled) onError(e instanceof Error ? e.message : '加载 AtCoder 登录态失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [onError])

  const handleSave = async () => {
    const trimmed = cookieInput.trim()
    if (!trimmed) {
      onError('请先粘贴 REVEL_SESSION Cookie 值')
      return
    }
    setSaving(true)
    try {
      const updated = await api.adminUpdateAtCoderSession({ revel_session: trimmed, verify: true })
      setStatus(updated)
      setCookieInput('')
      onFlash(
        updated.account_handle
          ? `AtCoder 登录态已校验并保存（账号：${updated.account_handle}），后续同步将自动续期`
          : 'AtCoder 登录态已校验并保存，后续同步将自动续期'
      )
    } catch (e) {
      onError(e instanceof Error ? e.message : '校验或保存 AtCoder Cookie 失败')
    } finally {
      setSaving(false)
    }
  }

  const handleClear = async () => {
    setSaving(true)
    try {
      const updated = await api.adminUpdateAtCoderSession({ revel_session: null, verify: false })
      setStatus(updated)
      setCookieInput('')
      onFlash('已清除数据库中的 AtCoder REVEL_SESSION')
    } catch (e) {
      onError(e instanceof Error ? e.message : '清除 AtCoder Cookie 失败')
    } finally {
      setSaving(false)
    }
  }

  const badge =
    status?.status === 'active'
      ? { text: '已启用（自动续期）', cls: 'bg-emerald-100 text-emerald-800' }
      : status?.status === 'expired'
        ? { text: '已失效，需重新配置', cls: 'bg-rose-100 text-rose-800' }
        : { text: '未配置（仅使用 Kenkoooo）', cls: 'bg-slate-100 text-[#6E6E73]' }

  return (
    <section className="apple-card space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <KeyRound className="h-5 w-5 text-[#0071E3]" />
          <h3 className="text-lg font-semibold text-[#1D1D1F]">AtCoder 直连抓取会话（REVEL_SESSION）</h3>
          {!loading && (
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge.cls}`}>
              {badge.text}
            </span>
          )}
        </div>
        {status?.account_handle && (
          <span className="font-mono text-xs text-[#6E6E73]">
            公共账号：{status.account_handle}（来源：{status.source === 'db' ? '后台配置' : '环境变量'}）
          </span>
        )}
      </div>

      <p className="text-sm leading-6 text-[#424245]">
        全站共用 1 个任意 AtCoder 账号的 <code className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-xs">REVEL_SESSION</code>
        （队员无需绑定 Cookie）。配置后将直接从 AtCoder 官方抓取正式赛榜单与赛后补题提交，彻底不依赖 Kenkoooo；每次抓取都会自动保存 AtCoder 返回的 180 天续期 Cookie。
      </p>

      {status?.last_error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          {status.last_error}
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          type="password"
          autoComplete="off"
          value={cookieInput}
          disabled={saving}
          onChange={(e) => setCookieInput(e.target.value)}
          placeholder="粘贴浏览器中 atcoder.jp 的 REVEL_SESSION 值（支持含 REVEL_SESSION= 前缀）"
          className={`${inputCls} min-w-0 flex-1 font-mono text-xs`}
        />
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={saving || !cookieInput.trim()}
            onClick={() => void handleSave()}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3] px-5 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? '校验保存中...' : '校验并保存'}
          </button>
          {status?.source === 'db' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleClear()}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 text-sm font-medium text-[#424245] hover:bg-black/[0.04] disabled:opacity-50"
            >
              清除
            </button>
          )}
        </div>
      </div>

      {(status?.last_verified_at || status?.updated_at) && (
        <div className="flex flex-wrap gap-4 text-xs text-[#86868B]">
          {status.last_verified_at && (
            <span>最近校验/续期：{new Date(status.last_verified_at).toLocaleString('zh-CN')}</span>
          )}
          {status.updated_at && (
            <span>最近更新：{new Date(status.updated_at).toLocaleString('zh-CN')}</span>
          )}
        </div>
      )}
    </section>
  )
}

function SeasonBackfillCard({
  currentSeason, onFlash, onError, onReloadSeasons,
}: Omit<AdminPracticePanelProps, 'seasons'> & { currentSeason?: SeasonOut }) {
  const [job, setJob] = useState<AdminSeasonBackfillJob | null>(null)
  const [force, setForce] = useState(true)
  const [includeAll, setIncludeAll] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [offline, setOffline] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const wasRunning = useRef(false)
  const running = job?.status === 'running'
  const locked = !job || running || submitting || !currentSeason || currentSeason.is_frozen
  const action = 'inline-flex items-center justify-center gap-2 rounded-full bg-[#0071E3] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:cursor-not-allowed disabled:opacity-50'

  useEffect(() => {
    if (submitting || (job && job.status !== 'running')) return
    let cancelled = false
    let timer: number
    async function refresh() {
      try {
        const next = await api.adminGetSeasonPracticeBackfill()
        if (cancelled) return
        setOffline(false)
        setJob(next)
      } catch {
        if (cancelled) return
        setOffline(true)
        timer = window.setTimeout(refresh, 3000)
      }
    }
    if (job) timer = window.setTimeout(refresh, 3000)
    else void refresh()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [job, submitting])

  useEffect(() => {
    const finished = wasRunning.current && (job?.status === 'completed' || job?.status === 'failed')
    wasRunning.current = running
    if (!finished) return
    if (job.status === 'failed') onError(job.error || '全赛季重拉失败')
    else onFlash(`全赛季重拉完成，成功 ${job.ok_contests} 场，失败或跳过 ${job.failed_contests} 场`)
    void onReloadSeasons()
  }, [job, running, onError, onFlash, onReloadSeasons])

  useEffect(() => {
    if (confirmOpen) dialog.current?.showModal()
    else dialog.current?.close()
  }, [confirmOpen])

  async function start() {
    if (!confirmOpen || locked) return
    setSubmitting(true)
    try {
      setJob(await api.adminStartSeasonPracticeBackfill({ force, all_contests: includeAll }))
    } catch (e) {
      // Recheck the server after a conflict or a lost POST response before unlocking.
      setJob(null)
      onError(e instanceof Error ? e.message : '启动全赛季重拉失败')
    } finally {
      setSubmitting(false)
      setConfirmOpen(false)
    }
  }

  return (
    <section className="apple-card space-y-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-lg font-semibold">全赛季在线比赛重拉（慢速全量回填）</h3>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
          <Clock className="h-4 w-4" /> 长时间后台任务（预计 20～35 分钟）
        </span>
      </div>
      <p className="text-sm leading-6 text-[#424245]">
        同步赛程，逐场更新榜单和过题记录并重算练习分。为避免平台限流，Codeforces 每场间隔约 15 秒，AtCoder 和牛客约 8 秒。
        <strong>运行完成前不可再次发起请求。</strong>离开页面后任务仍会继续。
      </p>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={running ? job.force : force} disabled={locked}
            onChange={e => setForce(e.target.checked)} />
          覆盖重拉已同步场次
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={running ? job.all_contests : includeAll} disabled={locked}
            onChange={e => setIncludeAll(e.target.checked)} />
          包含不计练习分场次（如 AGC / 多校 / 训练营）
        </label>
        <button type="button" className={action} disabled={locked} onClick={() => setConfirmOpen(true)}>
          <RefreshCw className={`h-4 w-4 ${running || submitting ? 'animate-spin' : ''}`} />
          {running ? `全量重拉运行中 (${job.processed_contests}/${job.total_contests})...`
            : submitting ? '正在启动...' : !job ? '正在查询任务状态...' : '全量重拉本赛季比赛'}
        </button>
      </div>
      {(!currentSeason || currentSeason.is_frozen) && <p className="text-sm">仅可重拉当前未冻结赛季。</p>}
      {offline && <p role="alert" className="text-sm text-amber-800">暂时无法更新任务状态，正在自动重试…</p>}
      {job && job.status !== 'idle' && (
        <div role="status" className={`space-y-2 rounded-xl p-4 text-sm ${job.status === 'failed' ? 'bg-red-50 text-red-900' : 'bg-blue-50 text-blue-950'}`}>
          <div className="flex flex-wrap justify-between gap-2">
            <strong>{job.season_name} · {job.error || job.message}</strong>
            <span>{job.processed_contests} / {job.total_contests} 场</span>
          </div>
          {running && <progress className="block h-2 w-full accent-blue-600" max={job.total_contests || 1}
            value={job.total_contests ? job.processed_contests : undefined} />}
          {job.current_platform && <p className="break-words">{job.current_platform} · {job.current_contest_title}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <span>成功 {job.ok_contests} · 失败/跳过 {job.failed_contests} · 有分队员 {job.scored_users}</span>
            {job.started_at && <span>开始于 {new Date(job.started_at).toLocaleString('zh-CN')}</span>}
          </div>
        </div>
      )}
      <dialog ref={dialog} aria-labelledby="season-backfill-title" onCancel={e => {
        e.preventDefault()
        if (!submitting) setConfirmOpen(false)
      }} className="m-auto w-[92vw] max-w-lg space-y-5 rounded-2xl bg-white p-6 shadow-xl backdrop:bg-black/40">
        <h3 id="season-backfill-title" className="text-lg font-semibold">确认启动全赛季在线比赛重拉？</h3>
        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <p>将重新同步各平台赛程并逐场拉取本赛季所有目标比赛的榜单与过题记录（Codeforces 间隔约 15 秒/场、AtCoder 与牛客间隔约 8 秒/场）。</p>
          <p className="font-semibold">预计需要大量时间（全赛季通常需 20～35 分钟），遇到限流时可能更久。</p>
          <p className="font-semibold">任务启动后将锁定入口，运行完成前无法重复发起请求。</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-2 text-sm [&>dd]:text-right">
          <dt>目标赛季</dt><dd>{currentSeason?.name}</dd>
          <dt>起始时间</dt><dd>{currentSeason?.start_at ? new Date(currentSeason.start_at).toLocaleString('zh-CN') : '赛季开始时间'}</dd>
          <dt>强制覆盖已同步场次</dt><dd>{force ? '是' : '否'}</dd>
          <dt>包含不计练习分场次</dt><dd>{includeAll ? '是' : '否'}</dd>
        </dl>
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" disabled={submitting} className="rounded-full border border-black/10 px-5 py-2 text-sm"
            onClick={() => setConfirmOpen(false)}>取消</button>
          <button type="button" disabled={locked} className={action} onClick={() => void start()}>
            {submitting ? '正在启动...' : '确认启动全量重拉'}
          </button>
        </div>
      </dialog>
    </section>
  )
}
