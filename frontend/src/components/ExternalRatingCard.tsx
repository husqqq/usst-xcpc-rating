import { ExternalLink } from 'lucide-react'
import type { ExternalRatingOut } from '../types'
import { getAtCoderRatingTier, getCfRatingTier } from '../utils/colors'

interface ExternalRatingCardProps {
  platform: 'codeforces' | 'atcoder'
  handles: string[]
  accounts: ExternalRatingOut[]
}

function buildProfileUrl(platform: 'codeforces' | 'atcoder', handle: string): string {
  return platform === 'codeforces'
    ? `https://codeforces.com/profile/${encodeURIComponent(handle)}`
    : `https://atcoder.jp/users/${encodeURIComponent(handle)}`
}

export function ExternalRatingCard({ platform, handles, accounts }: ExternalRatingCardProps) {
  const isCF = platform === 'codeforces'
  const label = isCF ? 'Codeforces' : 'AtCoder'

  // Merge account records with any fallback handle strings so order stays consistent (primary first).
  const accountByLower = new Map<string, ExternalRatingOut>()
  for (const acc of accounts) {
    accountByLower.set(acc.handle.toLowerCase(), acc)
  }

  const orderedHandles = handles.length > 0 ? handles : accounts.map((a) => a.handle)
  const items = orderedHandles.map((h) => ({
    handle: accountByLower.get(h.toLowerCase())?.handle ?? h,
    data: accountByLower.get(h.toLowerCase()),
  }))

  const primary = items[0]
  const extras = items.slice(1)

  const primaryTier = isCF
    ? getCfRatingTier(primary?.data?.current_rating ?? null)
    : getAtCoderRatingTier(primary?.data?.current_rating ?? null)

  return (
    <div className="apple-card flex flex-col p-6 transition-all duration-200 hover:-translate-y-0.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-[#6E6E73]">{label}</span>
          {items.length > 1 && (
            <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-xs font-medium text-[#6E6E73]">
              共 {items.length} 个账号
            </span>
          )}
        </div>
        {primary && (
          <a
            href={buildProfileUrl(platform, primary.handle)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-[165px] items-center gap-1 rounded-full bg-[#0071E3]/10 px-3 py-1 text-sm font-medium text-[#0071E3] transition-colors hover:bg-[#0071E3]/15"
          >
            <span className="truncate">{primary.handle}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        )}
      </div>

      {!primary ? (
        <div className="mt-5 text-base text-[#86868B]">暂未绑定 {label} 账号</div>
      ) : (
        <div className="mt-3 flex flex-1 flex-col">
          <div className="flex items-baseline gap-2.5">
            <span
              className="text-4xl font-bold tracking-tight tabular-nums"
              style={{ color: primaryTier.color }}
            >
              {primary.data?.current_rating ?? 'Unrated'}
            </span>
            <span className="text-base font-medium" style={{ color: primaryTier.color }}>
              {primary.data?.rank_title || primaryTier.title}
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between text-sm text-[#6E6E73]">
            <span>最高分：{primary.data?.max_rating ?? '-'}</span>
            {primary.data?.synced_at && (
              <span>更新：{new Date(primary.data.synced_at).toLocaleDateString('zh-CN')}</span>
            )}
          </div>
          {primary.data && primary.data.sync_status !== 'ok' && (
            <div className="mt-2 rounded-xl bg-amber-50 px-3 py-1.5 text-sm text-amber-700">
              同步状态：{primary.data.sync_status}
              {primary.data.last_error ? `（${primary.data.last_error.slice(0, 60)}）` : ''}
            </div>
          )}

          {extras.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-black/[0.06] pt-3.5">
              <div className="text-xs font-medium text-[#86868B]">其他关联账号</div>
              {extras.map((item) => {
                const subTier = isCF
                  ? getCfRatingTier(item.data?.current_rating ?? null)
                  : getAtCoderRatingTier(item.data?.current_rating ?? null)
                return (
                  <div
                    key={item.handle}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[#F5F5F7]/85 px-3 py-2 text-sm"
                  >
                    <a
                      href={buildProfileUrl(platform, item.handle)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 font-medium text-[#1D1D1F] transition-colors hover:text-[#0071E3]"
                    >
                      <span className="truncate">{item.handle}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 text-[#86868B]" />
                    </a>
                    <div className="flex shrink-0 items-center gap-2">
                      {item.data?.max_rating != null && (
                        <span className="font-mono text-xs text-[#86868B] tabular-nums">
                          最高 {item.data.max_rating}
                        </span>
                      )}
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${subTier.bgClass}`}
                        style={{ color: subTier.color }}
                      >
                        {item.data?.current_rating ?? 'Unrated'}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
