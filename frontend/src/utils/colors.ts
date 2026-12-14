export interface RatingTier {
  title: string
  color: string
  bgClass: string
  textClass: string
}

/** Distinct dignified vintage-rose title color for inactive / retired members. */
export const INACTIVE_TIER: RatingTier = {
  title: '不活跃',
  color: '#8E4A65',
  bgClass: 'bg-[#F9EFF3] ring-1 ring-[#E7CDD7]',
  textClass: 'text-[#8E4A65]',
}

export function getMemberDisplayTier(rating: number | null, isActive = true): RatingTier {
  if (!isActive) return INACTIVE_TIER
  return getCfRatingTier(rating)
}

export function getCfRatingTier(rating: number | null): RatingTier {
  if (rating === null) {
    return { title: 'Unrated', color: '#64748b', bgClass: 'bg-slate-100', textClass: 'text-slate-600' }
  }
  if (rating < 1200) {
    return { title: 'Newbie', color: '#808080', bgClass: 'bg-neutral-100', textClass: 'text-neutral-600' }
  }
  if (rating < 1400) {
    return { title: 'Pupil', color: '#008000', bgClass: 'bg-green-50', textClass: 'text-green-700' }
  }
  if (rating < 1600) {
    return { title: 'Specialist', color: '#03A89E', bgClass: 'bg-teal-50', textClass: 'text-teal-700' }
  }
  if (rating < 1900) {
    return { title: 'Expert', color: '#0000FF', bgClass: 'bg-blue-50', textClass: 'text-blue-700' }
  }
  if (rating < 2100) {
    return { title: 'Candidate Master', color: '#AA00AA', bgClass: 'bg-purple-50', textClass: 'text-purple-700' }
  }
  if (rating < 2400) {
    return { title: 'Master', color: '#FF8C00', bgClass: 'bg-amber-50', textClass: 'text-amber-700' }
  }
  return { title: 'Grandmaster', color: '#FF0000', bgClass: 'bg-red-50', textClass: 'text-red-600' }
}

export function getAtCoderRatingTier(rating: number | null): RatingTier {
  if (rating === null || rating <= 0) {
    return { title: 'Unrated', color: '#64748b', bgClass: 'bg-slate-100', textClass: 'text-slate-600' }
  }
  if (rating < 400) {
    return { title: 'Gray', color: '#808080', bgClass: 'bg-neutral-100', textClass: 'text-neutral-600' }
  }
  if (rating < 800) {
    return { title: 'Brown', color: '#804000', bgClass: 'bg-orange-50', textClass: 'text-amber-900' }
  }
  if (rating < 1200) {
    return { title: 'Green', color: '#008000', bgClass: 'bg-green-50', textClass: 'text-green-700' }
  }
  if (rating < 1600) {
    return { title: 'Cyan', color: '#00C0C0', bgClass: 'bg-cyan-50', textClass: 'text-cyan-700' }
  }
  if (rating < 2000) {
    return { title: 'Blue', color: '#0000FF', bgClass: 'bg-blue-50', textClass: 'text-blue-700' }
  }
  if (rating < 2400) {
    return { title: 'Yellow', color: '#C0C000', bgClass: 'bg-yellow-50', textClass: 'text-yellow-700' }
  }
  if (rating < 2800) {
    return { title: 'Orange', color: '#FF8000', bgClass: 'bg-amber-50', textClass: 'text-amber-600' }
  }
  return { title: 'Red', color: '#FF0000', bgClass: 'bg-red-50', textClass: 'text-red-600' }
}

export function getNowCoderRatingTier(rating: number | null): RatingTier {
  if (rating === null || rating <= 0) {
    return { title: 'Unrated', color: '#64748b', bgClass: 'bg-slate-100', textClass: 'text-slate-600' }
  }
  if (rating < 1200) {
    return { title: 'Gray', color: '#808080', bgClass: 'bg-neutral-100', textClass: 'text-neutral-600' }
  }
  if (rating < 1500) {
    return { title: 'Green', color: '#16A34A', bgClass: 'bg-green-50', textClass: 'text-green-700' }
  }
  if (rating < 1800) {
    return { title: 'Blue', color: '#2563EB', bgClass: 'bg-blue-50', textClass: 'text-blue-700' }
  }
  if (rating < 2200) {
    return { title: 'Purple', color: '#9333EA', bgClass: 'bg-purple-50', textClass: 'text-purple-700' }
  }
  if (rating < 2600) {
    return { title: 'Orange', color: '#EA580C', bgClass: 'bg-orange-50', textClass: 'text-orange-700' }
  }
  return { title: 'Red', color: '#DC2626', bgClass: 'bg-red-50', textClass: 'text-red-600' }
}

export function getExternalRatingTier(
  platform: 'usst' | 'codeforces' | 'atcoder' | 'nowcoder' | string,
  rating: number | null
): RatingTier {
  if (platform === 'atcoder') return getAtCoderRatingTier(rating)
  if (platform === 'nowcoder') return getNowCoderRatingTier(rating)
  return getCfRatingTier(rating)
}

export function getExternalProfileUrl(
  platform: 'codeforces' | 'atcoder' | 'nowcoder' | string,
  handle: string
): string {
  if (platform === 'codeforces') {
    return `https://codeforces.com/profile/${encodeURIComponent(handle)}`
  }
  if (platform === 'atcoder') {
    return `https://atcoder.jp/users/${encodeURIComponent(handle)}`
  }
  return `https://ac.nowcoder.com/acm/contest/profile/${encodeURIComponent(handle)}`
}

export function formatDelta(delta: number | null): { text: string; className: string } {
  if (delta === null) return { text: '-', className: 'text-slate-400' }
  if (delta > 0) return { text: `+${delta}`, className: 'text-emerald-600 font-semibold' }
  if (delta < 0) return { text: `${delta}`, className: 'text-rose-600 font-semibold' }
  return { text: '0', className: 'text-slate-500' }
}
