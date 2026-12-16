import { useEffect, useState } from 'react'
import {
  Calendar,
  Clock,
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
  evaluateContestPracticeScore,
  formatHalfNumber,
  formatTierStepsSummary,
  fromApiPracticeConfig,
  roundHalf,
  TIER_ORDER,
  toApiPracticeConfig,
  type PracticeContestTierKey,
  type PracticePlatform,
  type PracticeRatingConfig,
  type PracticeRuleMatch,
  type PracticeTierStep,
} from '../utils/practiceRating'
import type { SeasonOut } from '../types'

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

  // Live simulator state
  const [simTier, setSimTier] = useState<PracticeContestTierKey>('cf_div2')
  const [simTotalSlots, setSimTotalSlots] = useState(6)
  const [simSolvedSlots, setSimSolvedSlots] = useState(4)

  const currentSeason = seasons.find((s) => s.is_current) ?? seasons[0]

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
      const saved = await api.adminUpdatePracticeRatingConfig(toApiPracticeConfig(config))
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
    nextStep: PracticeTierStep
  ) => {
    updateConfig((prev) => {
      const tier = prev.tiers[tierKey]
      const steps = tier.steps.map((s, i) => (i === stepIdx ? nextStep : s))
      return { ...prev, tiers: { ...prev.tiers, [tierKey]: { ...tier, steps } } }
    })
  }

  const addTierStep = (tierKey: PracticeContestTierKey) => {
    updateConfig((prev) => {
      const tier = prev.tiers[tierKey]
      const last = tier.steps[tier.steps.length - 1]
      const nextStep: PracticeTierStep =
        last && last.match.kind === 'exact'
          ? { match: { kind: 'exact', count: last.match.count + 1 }, points: roundHalf(last.points + 0.5) }
          : { match: { kind: 'exact', count: 4 }, points: roundHalf((last?.points ?? 0.5) + 0.5) }
      return {
        ...prev,
        tiers: { ...prev.tiers, [tierKey]: { ...tier, steps: [...tier.steps, nextStep] } },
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

  const simResult = evaluateContestPracticeScore(config.tiers[simTier], simTotalSlots, simSolvedSlots)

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

      {/* Section 1: Caps & Season Window */}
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
                仅统计该时间之后开赛的在线比赛；本赛季补往季老场不计分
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
                每日上限（步长 0.5）
              </label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={config.dailyCap}
                onChange={(e) => updateConfig((p) => ({ ...p, dailyCap: Number(e.target.value) || 0.5 }))}
                className={`${inputCls} w-full font-mono font-semibold`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6E6E73]">
                每周上限（周一~周日）
              </label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={config.weeklyCap}
                onChange={(e) => updateConfig((p) => ({ ...p, weeklyCap: Number(e.target.value) || 0.5 }))}
                className={`${inputCls} w-full font-mono font-semibold`}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#6E6E73]">
                赛季总上限
              </label>
              <input
                type="number"
                step="0.5"
                min="1"
                value={config.seasonCap}
                onChange={(e) => updateConfig((p) => ({ ...p, seasonCap: Number(e.target.value) || 1 }))}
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

      {/* Live Quick Simulator */}
      <div className="apple-card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="rounded-full bg-[#1D1D1F] px-3 py-1 text-xs font-semibold text-white">
            即时试算器
          </span>
          <select
            value={simTier}
            onChange={(e) => setSimTier(e.target.value as PracticeContestTierKey)}
            className={inputCls}
          >
            {TIER_ORDER.map((k) => (
              <option key={k} value={k}>
                {config.tiers[k].label}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#6E6E73]">
            合并后总槽位 N
            <input
              type="number"
              min={1}
              max={15}
              value={simTotalSlots}
              onChange={(e) => setSimTotalSlots(Math.max(1, Number(e.target.value) || 1))}
              className="h-9 w-14 rounded-lg border border-black/10 bg-white px-2 text-center font-mono text-sm text-[#1D1D1F]"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#6E6E73]">
            过题槽位 k
            <input
              type="number"
              min={0}
              max={simTotalSlots}
              value={simSolvedSlots}
              onChange={(e) => setSimSolvedSlots(Math.max(0, Number(e.target.value) || 0))}
              className="h-9 w-14 rounded-lg border border-black/10 bg-white px-2 text-center font-mono text-sm text-[#1D1D1F]"
            />
          </label>
        </div>
        <div className="flex items-center gap-2 font-mono text-sm">
          <span className="text-[#6E6E73]">单场得分：</span>
          {simResult.points > 0 ? (
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-base font-bold text-emerald-700">
              +{formatHalfNumber(simResult.points)}
            </span>
          ) : (
            <span className="rounded-full bg-black/[0.06] px-3 py-1 text-sm font-medium text-[#6E6E73]">
              0（未达起评档）
            </span>
          )}
        </div>
      </div>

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
                              updateTierStep(tier.key, idx, { ...step, match: nextMatch })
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
                                className="h-8 w-14 rounded-lg border border-black/10 bg-white px-2 text-center font-mono text-xs font-semibold"
                              />
                              <span>题</span>
                            </div>
                          )}

                          <div className="ml-auto inline-flex items-center gap-1.5 text-xs">
                            <span className="font-mono font-semibold text-emerald-700">+</span>
                            <input
                              type="number"
                              step="0.5"
                              min="0.5"
                              max="20"
                              value={step.points}
                              onChange={(e) =>
                                updateTierStep(tier.key, idx, {
                                  ...step,
                                  points: Math.max(0.5, Number(e.target.value) || 0.5),
                                })
                              }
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
