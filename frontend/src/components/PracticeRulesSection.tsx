import { Link } from 'react-router-dom'
import {
  Calendar,
  Clock,
  ExternalLink,
  Layers,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import {
  formatHalfNumber,
  formatRuleMatch,
  TIER_ORDER,
  type PracticePlatform,
  type PracticeRatingConfig,
} from '../utils/practiceRating'

interface PracticeRulesSectionProps {
  config: PracticeRatingConfig
}

const PLATFORM_META: {
  id: PracticePlatform
  title: string
  badge: string
  badgeCls: string
  excluded: string
}[] = [
  {
    id: 'codeforces',
    title: 'Codeforces',
    badge: 'CF',
    badgeCls: 'bg-blue-50 text-[#0071E3] ring-1 ring-blue-200/80',
    excluded: '不计分：April Fools / Kotlin Heroes / ICPC 镜像 / Gym',
  },
  {
    id: 'atcoder',
    title: 'AtCoder',
    badge: 'AtCoder',
    badgeCls: 'bg-slate-100 text-[#1D1D1F] ring-1 ring-black/[0.08]',
    excluded: '不计分：AGC / AHC / ADT / AWC 及赞助娱乐赛',
  },
  {
    id: 'nowcoder',
    title: '牛客 NowCoder',
    badge: '牛客',
    badgeCls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80',
    excluded: '不计分：牛客多校 / 寒暑假训练营 / 高校校赛',
  },
]

export function PracticeRulesSection({ config }: PracticeRulesSectionProps) {
  const startDisplay = config.seasonStartAt ? config.seasonStartAt.replace('T', ' ') : '赛季开始时间'
  const warmDaysInterval = Math.round((config.syncSchedule.warmHours / 24) * 10) / 10
  const coldDaysInterval = Math.round((config.syncSchedule.coldHours / 24) * 10) / 10

  return (
    <section id="practice-rules" className="apple-card space-y-6 p-6 sm:p-7">
      {/* Title Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-600" />
            <h2 className="text-xl font-semibold text-[#1D1D1F]">线上练习分详细加分规则</h2>
            <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 font-mono text-xs font-medium text-[#6E6E73]">
              最小单位 0.5 分
            </span>
          </div>
          <p className="mt-1 text-sm text-[#6E6E73]">
            练习分完全独立于队内竞赛分计算，直接累加到综合总分中；所有档位与上限均由管理员按赛季统一维护
          </p>
        </div>
        <Link
          to="/online-contests"
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#0071E3] px-4 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#0077ED]"
        >
          前往在线比赛同步过题
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* 4 Core Rule Highlights */}
      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-emerald-200/70 bg-emerald-50/45 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
            <TrendingUp className="h-4 w-4 text-emerald-600" />
            综合分公式（独立不干扰）
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#424245]">
            <strong className="font-semibold text-[#1D1D1F]">综合分 = 竞赛分 + 练习分</strong>。
            练习分绝不进入校内赛竞赛分结算模型，只做总分激励叠加，本赛季封顶{' '}
            <strong className="font-mono text-emerald-700">+{formatHalfNumber(config.seasonCap)}</strong>。
          </p>
        </div>

        <div className="rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D1D1F]">
            <ShieldCheck className="h-4 w-4 text-[#0071E3]" />
            三级上限（防突击不结转）
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#424245]">
            日上限 <strong className="font-mono">{formatHalfNumber(config.dailyCap)}</strong>（UTC+8 自然日）、
            周上限 <strong className="font-mono">{formatHalfNumber(config.weeklyCap)}</strong>（周一~周日）、
            赛季上限 <strong className="font-mono">{formatHalfNumber(config.seasonCap)}</strong>，超额部分直接截断不结转。
          </p>
        </div>

        <div className="rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D1D1F]">
            <Calendar className="h-4 w-4 text-violet-600" />
            补题差额按「当天」入账
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#424245]">
            正式赛 / VP / 补题统一累计。例：昨天 Div.2 过 4 题得 <strong className="font-mono">+1</strong>（计入昨天），
            今天补第 5 题升至 <strong className="font-mono">1.5</strong> 档，差额{' '}
            <strong className="font-mono text-emerald-700">+0.5</strong> 计入<strong>今天</strong>额度。
          </p>
        </div>

        <div className="rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#1D1D1F]">
            <Layers className="h-4 w-4 text-amber-600" />
            子题合并 & 仅算本赛季
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#424245]">
            <code className="rounded bg-black/[0.06] px-1">A1/A2</code>、
            <code className="rounded bg-black/[0.06] px-1">D1/D2</code> 同字母合并为 1 槽位；
            仅统计 <strong className="font-mono">{startDisplay}</strong> 后开赛的常规赛，往季补题不计分，历史定格赛季不再同步。
          </p>
        </div>
      </div>

      {/* 13 Contest Tiers Detailed Table by Platform */}
      <div className="grid gap-4 lg:grid-cols-3">
        {PLATFORM_META.map((plat) => {
          const tiers = TIER_ORDER.map((k) => config.tiers[k]).filter(
            (t) => t && t.platform === plat.id && t.enabled
          )
          return (
            <div
              key={plat.id}
              className="flex flex-col rounded-2xl border border-black/[0.06] bg-[#FAFAFC] p-4"
            >
              <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] pb-3">
                <span className="text-base font-semibold text-[#1D1D1F]">{plat.title}</span>
                <span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${plat.badgeCls}`}>
                  {plat.badge}
                </span>
              </div>

              <div className="mt-3 flex-1 space-y-3">
                {tiers.map((tier) => (
                  <div
                    key={tier.key}
                    className="rounded-xl border border-black/[0.05] bg-white px-3.5 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#1D1D1F]">{tier.label}</span>
                      <span className="text-[11px] text-[#86868B]">{tier.shortLabel}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {tier.steps.map((step, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200/70"
                        >
                          <span className="text-[#424245]">{formatRuleMatch(step.match)}</span>
                          <span>+{formatHalfNumber(step.points)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-3 border-t border-black/[0.06] pt-2.5 text-[11px] text-[#86868B]">
                {plat.excluded}
              </div>
            </div>
          )
        })}
      </div>

      {/* Auto-Sync Cadence Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#0071E3]/15 bg-[#0071E3]/[0.04] px-4 py-3 text-xs text-[#424245]">
        <div className="flex flex-wrap items-center gap-2">
          <Clock className="h-4 w-4 shrink-0 text-[#0071E3]" />
          <span>
            <strong>在线比赛自动同步机制：</strong>
            结束 ≤ {config.syncSchedule.hotDays} 天每 <strong>{config.syncSchedule.hotHours}h</strong> 自动更新 ·{' '}
            {config.syncSchedule.hotDays}~{config.syncSchedule.warmDays} 天每{' '}
            <strong>{warmDaysInterval} 天</strong>更新 ·{' '}
            {config.syncSchedule.warmDays}~{config.syncSchedule.coldDays} 天每{' '}
            <strong>{coldDaysInterval} 天</strong>更新 · 超过{' '}
            <strong>{config.syncSchedule.coldDays} 天</strong>停止自动同步，队员补题后随时可在对应比赛页点「刷新本场数据」即时计分。
          </span>
        </div>
      </div>
    </section>
  )
}
