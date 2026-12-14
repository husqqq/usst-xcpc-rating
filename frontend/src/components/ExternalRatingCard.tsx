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
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</span>
        {profileUrl && (
          <a
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
          >
            {handle}
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      {!handle ? (
        <div className="mt-3 text-sm text-slate-400">未绑定 {label} 账号</div>
      ) : (
        <div className="mt-2">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold" style={{ color: tier.color }}>
              {data?.current_rating ?? 'Unrated'}
            </span>
            <span className="text-xs font-medium" style={{ color: tier.color }}>
              {data?.rank_title || tier.title}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>最高分：{data?.max_rating ?? '-'}</span>
            {data?.synced_at && (
              <span>更新：{new Date(data.synced_at).toLocaleDateString('zh-CN')}</span>
            )}
          </div>
          {data && data.sync_status !== 'ok' && (
            <div className="mt-1.5 text-[11px] text-amber-600">
              同步状态：{data.sync_status}
              {data.last_error ? `（${data.last_error.slice(0, 60)}）` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
