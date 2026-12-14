import { ExternalLink } from 'lucide-react'
import type { ExternalRatingOut } from '../types'
import { getAtCoderRatingTier, getCfRatingTier } from '../utils/colors'

interface ExternalRatingCardProps {
  platform: 'codeforces' | 'atcoder'
  handle: string | null
  data?: ExternalRatingOut
}

export function ExternalRatingCard({ platform, handle, data }: ExternalRatingCardProps) {
  const isCF = platform === 'codeforces'
  const label = isCF ? 'Codeforces' : 'AtCoder'
  const profileUrl = handle
    ? isCF
      ? `https://codeforces.com/profile/${encodeURIComponent(handle)}`
      : `https://atcoder.jp/users/${encodeURIComponent(handle)}`
    : null

  const tier = isCF
    ? getCfRatingTier(data?.current_rating ?? null)
    : getAtCoderRatingTier(data?.current_rating ?? null)

  return (
    <div className="apple-card p-6 transition-all duration-200 hover:-translate-y-0.5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-[#6E6E73]">{label}</span>
        {profileUrl && (
          <a
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-full bg-[#0071E3]/10 px-3 py-1 text-sm font-medium text-[#0071E3] transition-colors hover:bg-[#0071E3]/15"
          >
            {handle}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      {!handle ? (
        <div className="mt-5 text-base text-[#86868B]">暂未绑定 {label} 账号</div>
      ) : (
        <div className="mt-3">
          <div className="flex items-baseline gap-2.5">
            <span className="text-4xl font-bold tracking-tight tabular-nums" style={{ color: tier.color }}>
              {data?.current_rating ?? 'Unrated'}
            </span>
            <span className="text-base font-medium" style={{ color: tier.color }}>
              {data?.rank_title || tier.title}
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between text-sm text-[#6E6E73]">
            <span>最高分：{data?.max_rating ?? '-'}</span>
            {data?.synced_at && (
              <span>更新：{new Date(data.synced_at).toLocaleDateString('zh-CN')}</span>
            )}
          </div>
          {data && data.sync_status !== 'ok' && (
            <div className="mt-2 rounded-xl bg-amber-50 px-3 py-1.5 text-sm text-amber-700">
              同步状态：{data.sync_status}
              {data.last_error ? `（${data.last_error.slice(0, 60)}）` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
