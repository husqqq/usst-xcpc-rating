import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { BlogPostPayload } from '../src/types.ts'
import {
  buildEditPostPatch,
  draftsDiffer,
  normalizeDraftSnapshot,
  resolveEffectiveSaveFlags,
} from '../src/utils/draftNormalize.ts'

describe('draftNormalize', () => {
  it('inherits server visibility, authorPinned, and showInPlaza when restoring legacy draft on edit', () => {
    const baseline = {
      visibility: 'private' as const,
      authorPinned: true,
      showInPlaza: false,
      category: '题解',
      summary: '原始摘要',
    }

    // Legacy draft without visibility/authorPinned/showInPlaza (or invalid visibility)
    const normalized = normalizeDraftSnapshot({
      raw: {
        title: '旧标题',
        contentMd: '更新后的正文内容',
        visibility: 'unknown-value',
      },
      isEdit: true,
      baseline,
      currentServerUpdatedAt: '2026-01-01T00:00:00Z',
    })

    assert.equal(normalized.snapshot.visibility, 'private')
    assert.equal(normalized.snapshot.authorPinned, true)
    assert.equal(normalized.snapshot.showInPlaza, false)

    const initialServerPayload: BlogPostPayload = {
      title: '旧标题',
      summary: '原始摘要',
      content_md: '旧正文内容',
      cover_url: null,
      category: '题解',
      series_name: null,
      tags: [],
      visibility: 'private',
      author_pinned: true,
      show_in_plaza: false,
      related_problem_url: null,
      comments_enabled: true,
    }

    const submittedPayload: BlogPostPayload = {
      ...initialServerPayload,
      content_md: normalized.snapshot.contentMd,
      visibility: normalized.snapshot.visibility,
      author_pinned: normalized.snapshot.authorPinned,
      show_in_plaza: normalized.snapshot.showInPlaza,
    }

    const patch = buildEditPostPatch(submittedPayload, initialServerPayload, {
      summaryTouched: false,
    })
    assert.deepEqual(patch, { content_md: '更新后的正文内容' })
    assert.equal('visibility' in patch, false)
    assert.equal('author_pinned' in patch, false)
    assert.equal('show_in_plaza' in patch, false)
  })

  it('defaults new post drafts to public / authorPinned=false / showInPlaza=true', () => {
    const normalized = normalizeDraftSnapshot({
      raw: { title: '新文章', contentMd: 'Hello' },
      isEdit: false,
      baseline: {
        visibility: 'public',
        authorPinned: false,
        showInPlaza: true,
        category: '题解',
        summary: '',
      },
    })
    assert.equal(normalized.snapshot.visibility, 'public')
    assert.equal(normalized.snapshot.authorPinned, false)
    assert.equal(normalized.snapshot.showInPlaza, true)
  })

  it('clears authorPinned when saving as draft via effectiveVis and detects pin/plaza diffs', () => {
    const draftFlags = resolveEffectiveSaveFlags({
      visibility: 'public',
      overrideVis: 'draft',
      authorPinned: true,
      showInPlaza: false,
    })
    assert.equal(draftFlags.effectiveVis, 'draft')
    assert.equal(draftFlags.effectiveAuthorPinned, false)
    assert.equal(draftFlags.effectiveShowInPlaza, false)

    const publicFlags = resolveEffectiveSaveFlags({
      visibility: 'public',
      authorPinned: true,
      showInPlaza: true,
    })
    assert.equal(publicFlags.effectiveAuthorPinned, true)

    const baseSnap = {
      title: 'T',
      summary: '',
      contentMd: 'Body',
      coverUrl: '',
      category: '题解',
      seriesName: '',
      tags: [] as string[],
      visibility: 'public' as const,
      authorPinned: false,
      showInPlaza: true,
      relatedUrl: '',
      commentsEnabled: true,
    }
    assert.equal(draftsDiffer(baseSnap, { ...baseSnap, authorPinned: true }), true)
    assert.equal(draftsDiffer(baseSnap, { ...baseSnap, showInPlaza: false }), true)
  })
})
