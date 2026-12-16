import { useEffect, useState } from 'react'
import { Plus, RotateCcw, Save, SlidersHorizontal, Trash2, X } from 'lucide-react'
import {
  formatTierStepsSummary,
  roundHalf,
  sortTierSteps,
  TIER_ORDER,
  type PracticeRatingConfig,
  type PracticeRuleMatch,
  type PracticeTierStep,
} from '../utils/practiceRating'

export interface ContestPracticeOverridePayload {
  practice_enabled: boolean | null
  practice_tier_override: string | null
  practice_steps_override: PracticeTierStep[] | null
}

interface ContestPracticeOverrideModalProps {
  open: boolean
  contestTitle: string
  config: PracticeRatingConfig
  autoTierLabel: string | null
  defaultSteps: PracticeTierStep[]
  initialEnabled: boolean | null
  initialTierOverride: string | null
  initialStepsOverride: PracticeTierStep[] | null
  busy?: boolean
  onClose: () => void
  onSave: (payload: ContestPracticeOverridePayload) => Promise<void>
}

function matchToModeKey(match: PracticeRuleMatch): string {
  if (match.kind === 'exact') return 'exact'
  return `from_top_${match.offset}`
}

export function ContestPracticeOverrideModal({
  open,
  contestTitle,
  config,
  autoTierLabel,
  defaultSteps,
  initialEnabled,
  initialTierOverride,
  initialStepsOverride,
  busy = false,
  onClose,
  onSave,
}: ContestPracticeOverrideModalProps) {
  const [practiceEnabled, setPracticeEnabled] = useState<boolean | null>(initialEnabled)
  const [tierOverride, setTierOverride] = useState<string>(initialTierOverride ?? '')
  const [useCustomSteps, setUseCustomSteps] = useState<boolean>(
    Boolean(initialStepsOverride && initialStepsOverride.length > 0)
  )
  const [steps, setSteps] = useState<PracticeTierStep[]>(() =>
    initialStepsOverride && initialStepsOverride.length > 0
      ? initialStepsOverride
      : defaultSteps.length > 0
        ? defaultSteps
        : [
            { match: { kind: 'exact', count: 4 }, points: 1.0 },
            { match: { kind: 'exact', count: 5 }, points: 1.5 },
          ]
  )
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setPracticeEnabled(initialEnabled)
    setTierOverride(initialTierOverride ?? '')
    const hasCustom = Boolean(initialStepsOverride && initialStepsOverride.length > 0)
    setUseCustomSteps(hasCustom)
    setSteps(
      hasCustom
        ? initialStepsOverride!
        : defaultSteps.length > 0
          ? defaultSteps
          : [
              { match: { kind: 'exact', count: 4 }, points: 1.0 },
              { match: { kind: 'exact', count: 5 }, points: 1.5 },
            ]
    )
    setLocalError(null)
  }, [open, initialEnabled, initialTierOverride, initialStepsOverride, defaultSteps])

  if (!open) return null

  const updateStep = (idx: number, next: PracticeTierStep, autoSort = false) => {
    setSteps((prev) => {
      const updated = prev.map((s, i) => (i === idx ? next : s))
      return autoSort ? sortTierSteps(updated) : updated
    })
  }

  const addStep = () => {
    setSteps((prev) => {
      const sorted = sortTierSteps(prev)
      const exactSteps = sorted.filter((s) => s.match.kind === 'exact')
      const lastExact = exactSteps[exactSteps.length - 1]
      const last = sorted[sorted.length - 1]
      const next: PracticeTierStep =
        lastExact && lastExact.match.kind === 'exact'
          ? {
              match: { kind: 'exact', count: lastExact.match.count + 1 },
              points: roundHalf(lastExact.points + 0.5),
            }
          : { match: { kind: 'exact', count: 4 }, points: roundHalf((last?.points ?? 0.5) + 0.5) }
      return sortTierSteps([...sorted, next])
    })
  }

  const removeStep = (idx: number) => {
    setSteps((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleResetToAuto = async () => {
    setLocalError(null)
    await onSave({
      practice_enabled: null,
      practice_tier_override: null,
      practice_steps_override: null,
    })
  }

  const handleSubmit = async () => {
    setLocalError(null)
    if (useCustomSteps && steps.length === 0) {
      setLocalError('启用单场自定义分档时，请至少保留 1 个档位')
      return
    }
    const sanitizedSteps = useCustomSteps
      ? sortTierSteps(
          steps.map((s) => ({
            match:
              s.match.kind === 'exact'
                ? { kind: 'exact' as const, count: Math.max(1, Math.round(s.match.count)) }
                : { kind: 'from_top' as const, offset: Math.max(0, Math.round(s.match.offset)) },
            points: Math.max(0.5, roundHalf(s.points)),
          }))
        )
      : null

    await onSave({
      practice_enabled: practiceEnabled,
      practice_tier_override: tierOverride || null,
      practice_steps_override: sanitizedSteps,
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="单场练习分规则设置"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-black/[0.08] bg-white p-6 shadow-2xl sm:p-7">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-black/[0.06] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-5 w-5 text-[#0071E3]" />
              <h2 className="text-xl font-semibold text-[#1D1D1F]">单场练习分单独设置</h2>
            </div>
            <p className="mt-1 text-sm text-[#6E6E73]">{contestTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full p-2 text-[#86868B] transition-colors hover:bg-black/[0.06] hover:text-[#1D1D1F]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* 1. Enabled override */}
          <div>
            <label className="mb-2 block text-xs font-semibold text-[#6E6E73]">本场是否计入练习分</label>
            <div className="inline-flex flex-wrap rounded-2xl bg-black/[0.05] p-1">
              {(
                [
                  { val: null, label: '自动判断（按赛种）' },
                  { val: true, label: '强制计练习分' },
                  { val: false, label: '本场不计分' },
                ] as const
              ).map((opt) => {
                const active = practiceEnabled === opt.val
                return (
                  <button
                    key={String(opt.val)}
                    type="button"
                    onClick={() => setPracticeEnabled(opt.val)}
                    className={`rounded-xl px-4 py-2 text-sm font-medium transition-all ${
                      active
                        ? 'bg-white text-[#1D1D1F] shadow-xs'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 2. Tier override */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#6E6E73]">
              赛种归类覆写（可选）
            </label>
            <select
              value={tierOverride}
              onChange={(e) => setTierOverride(e.target.value)}
              disabled={practiceEnabled === false}
              className="h-11 w-full rounded-2xl border border-black/[0.08] bg-white px-4 text-sm text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none disabled:opacity-50"
            >
              <option value="">
                自动识别（当前：{autoTierLabel ?? '不在默认计分赛种内'}）
              </option>
              {TIER_ORDER.map((k) => (
                <option key={k} value={k}>
                  {config.tiers[k].label}（{formatTierStepsSummary(config.tiers[k].steps)}）
                </option>
              ))}
            </select>
          </div>

          {/* 3. Custom per-contest solved-count -> points steps */}
          <div className="space-y-3 rounded-2xl border border-black/[0.08] bg-[#FAFAFC] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#1D1D1F]">
                <input
                  type="checkbox"
                  disabled={practiceEnabled === false}
                  checked={useCustomSteps}
                  onChange={(e) => setUseCustomSteps(e.target.checked)}
                  className="h-4 w-4 accent-[#0071E3]"
                />
                为本场单独设置「过题数 → 分数」（覆盖赛种默认分档）
              </label>
              {useCustomSteps && defaultSteps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSteps(defaultSteps.map((s) => ({ ...s, match: { ...s.match } })))}
                  className="text-xs font-medium text-[#0071E3] hover:underline"
                >
                  从赛种默认分档导入
                </button>
              )}
            </div>

            {useCustomSteps ? (
              <div className="space-y-2.5 pt-1">
                {steps.map((step, idx) => {
                  const modeKey = matchToModeKey(step.match)
                  return (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-black/[0.06]"
                    >
                      <select
                        value={modeKey}
                        onChange={(e) => {
                          const v = e.target.value
                          const nextMatch: PracticeRuleMatch =
                            v === 'exact'
                              ? { kind: 'exact', count: step.match.kind === 'exact' ? step.match.count : 4 }
                              : { kind: 'from_top', offset: Number(v.replace('from_top_', '')) }
                          updateStep(idx, { ...step, match: nextMatch }, true)
                        }}
                        className="h-8 rounded-lg border border-black/10 bg-[#FAFAFC] px-2 text-xs font-medium text-[#1D1D1F]"
                      >
                        <option value="exact">绝对过题槽位 (≥ X 题)</option>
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
                              updateStep(idx, {
                                ...step,
                                match: { kind: 'exact', count: Math.max(1, Number(e.target.value) || 1) },
                              })
                            }
                            onBlur={() => setSteps((prev) => sortTierSteps(prev))}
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
                            updateStep(idx, {
                              ...step,
                              points: Math.max(0.5, Number(e.target.value) || 0.5),
                            })
                          }
                          onBlur={() => setSteps((prev) => sortTierSteps(prev))}
                          className="h-8 w-16 rounded-lg border border-black/10 bg-white px-2 text-center font-mono text-xs font-bold text-emerald-700"
                        />
                        <span className="text-[#6E6E73]">分</span>
                        <button
                          type="button"
                          onClick={() => removeStep(idx)}
                          title="删除此档"
                          className="ml-1 rounded-lg p-1 text-[#86868B] hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="font-mono text-xs font-medium text-emerald-700">
                    生效预览：{formatTierStepsSummary(steps)}
                  </span>
                  <button
                    type="button"
                    onClick={addStep}
                    className="inline-flex items-center gap-1 rounded-full bg-black/[0.06] px-3 py-1 text-xs font-medium text-[#1D1D1F] hover:bg-black/[0.1]"
                  >
                    <Plus className="h-3 w-3" />
                    新增档位
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#6E6E73]">
                当前将沿用所选赛种的全局分档规则（
                <span className="font-mono text-[#1D1D1F]">
                  {tierOverride
                    ? formatTierStepsSummary(config.tiers[tierOverride as keyof typeof config.tiers]?.steps ?? [])
                    : defaultSteps.length > 0
                      ? formatTierStepsSummary(defaultSteps)
                      : '不计分'}
                </span>
                ）。勾选上方开关后可为本场单独定制任意过题数与分值。
              </p>
            )}
          </div>

          {localError && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
              {localError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResetToAuto()}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 text-sm font-medium text-[#424245] hover:bg-black/[0.04] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复默认自动规则
          </button>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="h-10 rounded-full px-4 text-sm font-medium text-[#6E6E73] hover:bg-black/[0.05]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSubmit()}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#0071E3] px-5 text-sm font-semibold text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {busy ? '保存并重算中...' : '保存并重算练习分'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
