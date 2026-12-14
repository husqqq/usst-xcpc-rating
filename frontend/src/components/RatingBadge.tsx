import { getAtCoderRatingTier, getCfRatingTier } from '../utils/colors'

interface RatingBadgeProps {
  rating: number | null
  platform?: 'usst' | 'codeforces' | 'atcoder'
  showTitle?: boolean
}

export function RatingBadge({ rating, platform = 'usst', showTitle = false }: RatingBadgeProps) {
  const tier = platform === 'atcoder' ? getAtCoderRatingTier(rating) : getCfRatingTier(rating)

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${tier.bgClass}`}>
      <span style={{ color: tier.color }}>{rating ?? 'Unrated'}</span>
      {showTitle && (
        <span className="text-[11px] font-medium opacity-80" style={{ color: tier.color }}>
          {tier.title}
        </span>
      )}
    </span>
  )
}
