import { getAtCoderRatingTier, getCfRatingTier } from '../utils/colors'

interface RatingBadgeProps {
  rating: number | null
  platform?: 'usst' | 'codeforces' | 'atcoder'
  showTitle?: boolean
  size?: 'md' | 'lg'
}

export function RatingBadge({
  rating,
  platform = 'usst',
  showTitle = false,
  size = 'md',
}: RatingBadgeProps) {
  const tier = platform === 'atcoder' ? getAtCoderRatingTier(rating) : getCfRatingTier(rating)
  const sizeCls = size === 'lg' ? 'px-3.5 py-1 text-base' : 'px-3 py-1 text-[15px]'

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full font-semibold tabular-nums ${sizeCls} ${tier.bgClass}`}
    >
      <span style={{ color: tier.color }}>{rating ?? 'Unrated'}</span>
      {showTitle && (
        <span className="text-[13px] font-medium opacity-85" style={{ color: tier.color }}>
          {tier.title}
        </span>
      )}
    </span>
  )
}
