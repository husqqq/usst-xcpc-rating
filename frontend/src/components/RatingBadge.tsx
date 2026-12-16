import { getExternalRatingTier } from '../utils/colors'
import { formatHalfNumber } from '../utils/practiceRating'

interface RatingBadgeProps {
  rating: number | null
  platform?: 'usst' | 'codeforces' | 'atcoder' | 'nowcoder'
  showTitle?: boolean
  size?: 'md' | 'lg'
}

export function RatingBadge({
  rating,
  platform = 'usst',
  showTitle = false,
  size = 'md',
}: RatingBadgeProps) {
  const tier = getExternalRatingTier(platform, rating)
  const sizeCls = size === 'lg' ? 'px-3.5 py-1 text-lg' : 'px-3 py-1 text-base'

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full font-semibold tabular-nums ${sizeCls} ${tier.bgClass}`}
    >
      <span style={{ color: tier.color }}>{rating !== null ? formatHalfNumber(rating) : 'Unrated'}</span>
      {showTitle && (
        <span className="text-sm font-medium opacity-85" style={{ color: tier.color }}>
          {tier.title}
        </span>
      )}
    </span>
  )
}
