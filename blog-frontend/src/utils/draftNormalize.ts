import type { BlogPostPayload, BlogVisibility } from '../types.ts'

export interface DraftBaselineFields {
  visibility: BlogVisibility
  authorPinned: boolean
  showInPlaza: boolean
  category: string
  summary: string
}

export interface DraftSnapshotCore {
  title: string
  summary: string
  contentMd: string
  coverUrl: string
  category: string
  seriesName: string
  tags: string[]
  visibility: BlogVisibility
  authorPinned: boolean
  showInPlaza: boolean
  relatedUrl: string
  commentsEnabled: boolean
}

export interface RawDraftPayload {
  title?: unknown
  summary?: unknown
  contentMd?: unknown
  coverUrl?: unknown
  category?: unknown
  seriesName?: unknown
  tags?: unknown
  visibility?: unknown
  authorPinned?: unknown
  showInPlaza?: unknown
  relatedUrl?: unknown
  commentsEnabled?: unknown
  savedAt?: unknown
  rev?: unknown
  ownerId?: unknown
  draftSubject?: unknown
  summaryTouched?: unknown
  baseUpdatedAt?: unknown
  retiredSources?: unknown
}

export function isValidBlogVisibility(v: unknown): v is BlogVisibility {
  return v === 'public' || v === 'team' || v === 'private' || v === 'draft'
}

export function normalizeDraftVisibilityAndPins(params: {
  raw: Pick<RawDraftPayload, 'visibility' | 'authorPinned' | 'showInPlaza'>
  isEdit: boolean
  baseline: Pick<DraftBaselineFields, 'visibility' | 'authorPinned' | 'showInPlaza'>
}): { visibility: BlogVisibility; authorPinned: boolean; showInPlaza: boolean } {
  const { raw, isEdit, baseline } = params
  if (isEdit) {
    return {
      visibility: isValidBlogVisibility(raw.visibility) ? raw.visibility : baseline.visibility,
      authorPinned: typeof raw.authorPinned === 'boolean' ? raw.authorPinned : baseline.authorPinned,
      showInPlaza: typeof raw.showInPlaza === 'boolean' ? raw.showInPlaza : baseline.showInPlaza,
    }
  }
  return {
    visibility: isValidBlogVisibility(raw.visibility) ? raw.visibility : 'public',
    authorPinned: typeof raw.authorPinned === 'boolean' ? raw.authorPinned : false,
    showInPlaza: typeof raw.showInPlaza === 'boolean' ? raw.showInPlaza : true,
  }
}

export function normalizeDraftSnapshot(params: {
  raw: RawDraftPayload
  isEdit: boolean
  baseline: DraftBaselineFields
  currentServerUpdatedAt?: string | null
}): {
  snapshot: DraftSnapshotCore & { savedAt: string; summaryTouched?: boolean }
  isOutdated: boolean
  legacySummaryCandidate?: string
} {
  const { raw, isEdit, baseline, currentServerUpdatedAt = null } = params
  const baseUpdatedAt = typeof raw.baseUpdatedAt === 'string' ? raw.baseUpdatedAt : null
  const isOutdated = isEdit && (!baseUpdatedAt || baseUpdatedAt !== currentServerUpdatedAt)
  const parsedSummaryTouched = typeof raw.summaryTouched === 'boolean' ? raw.summaryTouched : undefined
  const rawSummary = typeof raw.summary === 'string' ? raw.summary : ''
  const legacySummaryCandidate =
    isEdit &&
    parsedSummaryTouched === undefined &&
    rawSummary.trim() !== baseline.summary.trim()
      ? rawSummary
      : undefined
  const normalizedSummary =
    parsedSummaryTouched === true
      ? rawSummary
      : isEdit
        ? baseline.summary
        : parsedSummaryTouched !== false
          ? rawSummary
          : ''

  const { visibility, authorPinned, showInPlaza } = normalizeDraftVisibilityAndPins({
    raw,
    isEdit,
    baseline,
  })

  return {
    snapshot: {
      title: typeof raw.title === 'string' ? raw.title : '',
      summary: normalizedSummary,
      contentMd: typeof raw.contentMd === 'string' ? raw.contentMd : '',
      coverUrl: typeof raw.coverUrl === 'string' ? raw.coverUrl : '',
      category: typeof raw.category === 'string' ? raw.category : baseline.category,
      seriesName: typeof raw.seriesName === 'string' ? raw.seriesName : '',
      tags: Array.isArray(raw.tags) ? raw.tags.filter((x): x is string => typeof x === 'string') : [],
      visibility,
      authorPinned,
      showInPlaza,
      relatedUrl: typeof raw.relatedUrl === 'string' ? raw.relatedUrl : '',
      commentsEnabled: typeof raw.commentsEnabled === 'boolean' ? raw.commentsEnabled : true,
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
      summaryTouched: parsedSummaryTouched,
    },
    isOutdated,
    legacySummaryCandidate,
  }
}

export function resolveEffectiveSaveFlags(params: {
  visibility: BlogVisibility
  overrideVis?: BlogVisibility
  authorPinned: boolean
  showInPlaza: boolean
}): {
  effectiveVis: BlogVisibility
  effectiveAuthorPinned: boolean
  effectiveShowInPlaza: boolean
} {
  const effectiveVis = params.overrideVis ?? params.visibility
  return {
    effectiveVis,
    effectiveAuthorPinned: effectiveVis === 'draft' ? false : params.authorPinned,
    effectiveShowInPlaza: params.showInPlaza,
  }
}

export function draftsDiffer(a: DraftSnapshotCore, b: DraftSnapshotCore): boolean {
  return (
    a.title !== b.title ||
    a.summary !== b.summary ||
    a.contentMd !== b.contentMd ||
    a.coverUrl !== b.coverUrl ||
    a.category !== b.category ||
    a.seriesName !== b.seriesName ||
    a.visibility !== b.visibility ||
    a.authorPinned !== b.authorPinned ||
    a.showInPlaza !== b.showInPlaza ||
    a.relatedUrl !== b.relatedUrl ||
    a.commentsEnabled !== b.commentsEnabled ||
    a.tags.length !== b.tags.length ||
    a.tags.some((t, i) => t !== b.tags[i])
  )
}

export function buildEditPostPatch(
  payload: BlogPostPayload,
  initial: BlogPostPayload,
  options: {
    summaryTouched?: boolean
    clearPassword?: boolean
    isPasswordProtected?: boolean
    trimmedPassword?: string
  } = {}
): Partial<BlogPostPayload> {
  const patch: Partial<BlogPostPayload> = {}
  const keys = [
    'title',
    'summary',
    'content_md',
    'cover_url',
    'category',
    'series_name',
    'tags',
    'visibility',
    'author_pinned',
    'show_in_plaza',
    'related_problem_url',
    'comments_enabled',
  ] as const

  for (const field of keys) {
    if (field === 'summary' && !options.summaryTouched) continue
    if (field === 'tags') {
      const nextTags = payload.tags ?? []
      const prevTags = initial.tags ?? []
      if (nextTags.length !== prevTags.length || nextTags.some((t, i) => t !== prevTags[i])) {
        patch.tags = nextTags
      }
      continue
    }
    if (payload[field] !== initial[field]) {
      Object.assign(patch, { [field]: payload[field] })
    }
  }

  if (options.clearPassword && options.isPasswordProtected) {
    patch.clear_password = true
  } else if (options.trimmedPassword) {
    patch.password = options.trimmedPassword
  }

  return patch
}
