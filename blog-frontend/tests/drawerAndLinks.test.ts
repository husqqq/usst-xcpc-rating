import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  canVisitAuthorArchives,
  categoryHref,
  resolvePlazaDirectoryAuthorCount,
  shouldShowPlazaAuthorsSection,
  tagHref,
} from '../src/utils/blogLinks.ts'
import {
  formatShanghaiDate,
  formatShanghaiYear,
  groupPostsByShanghaiYear,
} from '../src/utils/dateFormat.ts'
import {
  resolveDrawerPlan,
  type DrawerPageMode,
  type DrawerViewerRole,
} from '../src/utils/drawerMatrix.ts'

describe('drawerAndLinks', () => {
  it('covers all 4 pageModes x 4 viewerRoles in drawerMatrix without missing or duplicate sections', () => {
    const modes: DrawerPageMode[] = ['plaza', 'space', 'post', 'no-sider']
    const roles: DrawerViewerRole[] = ['guest', 'owner', 'other', 'admin']

    for (const pageMode of modes) {
      for (const viewerRole of roles) {
        const plan = resolveDrawerPlan({
          pageMode,
          viewerRole,
          myKey: 'alice',
          ratingUrl: 'https://rating.example.com',
          portalUrl: 'https://portal.example.com',
        })

        // External links always preserved
        assert.deepEqual(
          plan.externalLinks.map((x) => x.id),
          ['rating', 'portal']
        )

        if (pageMode === 'plaza') {
          assert.equal(plan.showClonedSider, true)
          assert.equal(plan.plazaLinks.length, 0)
          if (viewerRole === 'guest') {
            assert.deepEqual(plan.accountLinks.map((x) => x.to), ['/login'])
          } else {
            assert.equal(plan.accountLinks.length, 0)
          }
        } else if (pageMode === 'space' || pageMode === 'post') {
          assert.equal(plan.showClonedSider, true)
          assert.ok(plan.plazaLinks.some((x) => x.to === '/'))
          assert.ok(plan.plazaLinks.some((x) => x.to === '/moments'))
          assert.ok(plan.plazaLinks.some((x) => x.to === '/bloggers'))
          if (viewerRole === 'guest') {
            assert.deepEqual(plan.accountLinks.map((x) => x.to), ['/studio', '/login'])
          } else if (viewerRole === 'owner') {
            assert.equal(plan.accountLinks.length, 0)
          } else if (viewerRole === 'other') {
            assert.deepEqual(plan.accountLinks.map((x) => x.to), ['/u/alice', '/studio', '/media', '/settings'])
          } else {
            assert.deepEqual(plan.accountLinks.map((x) => x.to), ['/u/alice', '/studio', '/media', '/settings', '/admin'])
          }
        } else {
          // no-sider
          assert.equal(plan.showClonedSider, false)
          assert.equal(plan.plazaLinks.length, 8)
          if (viewerRole === 'guest') {
            assert.deepEqual(plan.accountLinks.map((x) => x.to), ['/studio', '/login'])
          } else if (viewerRole === 'admin') {
            assert.deepEqual(plan.accountLinks.map((x) => x.to), ['/u/alice', '/studio', '/media', '/settings', '/admin'])
          } else {
            assert.deepEqual(plan.accountLinks.map((x) => x.to), ['/u/alice', '/studio', '/media', '/settings'])
          }
        }
      }
    }
  })

  it('generates categoryHref / tagHref and checks canVisitAuthorArchives accurately', () => {
    assert.equal(categoryHref('动态规划'), '/categories?name=%E5%8A%A8%E6%80%81%E8%A7%84%E5%88%92')
    assert.equal(tagHref('C++'), '/tags?name=C%2B%2B')
    assert.equal(
      categoryHref('动态规划', '/u/alice'),
      '/u/alice/categories?category=%E5%8A%A8%E6%80%81%E8%A7%84%E5%88%92'
    )
    assert.equal(tagHref('C++', '/u/alice'), '/u/alice/tags?tag=C%2B%2B')

    assert.equal(canVisitAuthorArchives(true, null), true)
    assert.equal(canVisitAuthorArchives(false, null), false)
    assert.equal(
      canVisitAuthorArchives(false, { profile: { theme_config: { visible_modules: { archives: false } } } }),
      false
    )
    assert.equal(
      canVisitAuthorArchives(false, { profile: { theme_config: { visible_modules: { archives: true } } } }),
      true
    )
  })

  it('groups and formats dates in Asia/Shanghai timezone across UTC year boundaries', () => {
    // 2025-12-31T16:30:00Z is 2026-01-01 00:30 in Asia/Shanghai
    assert.equal(formatShanghaiYear('2025-12-31T16:30:00Z'), '2026')
    assert.equal(formatShanghaiDate('2025-12-31T16:30:00Z'), '2026-01-01')
    // 2025-12-31T15:59:59Z is 2025-12-31 23:59 in Asia/Shanghai
    assert.equal(formatShanghaiYear('2025-12-31T15:59:59Z'), '2025')
    assert.equal(formatShanghaiDate('2025-12-31T15:59:59Z'), '2025-12-31')

    const groups = groupPostsByShanghaiYear([
      { id: 1, published_at: '2025-12-31T16:30:00Z', created_at: '2025-12-31T16:30:00Z' },
      { id: 2, published_at: '2025-12-31T15:59:59Z', created_at: '2025-12-31T15:59:59Z' },
    ])
    assert.equal(groups.length, 2)
    assert.equal(groups[0][0], '2026')
    assert.equal(groups[1][0], '2025')
  })

  it('keeps plaza authors section visible when top_authors is empty but directory_authors > 0', () => {
    const overview = {
      total_authors: 0,
      directory_authors: 3,
      top_authors: [],
    }
    assert.equal(resolvePlazaDirectoryAuthorCount(overview), 3)
    assert.equal(shouldShowPlazaAuthorsSection(overview), true)

    assert.equal(
      shouldShowPlazaAuthorsSection({ total_authors: 0, directory_authors: 0, top_authors: [] }),
      false
    )
  })
})
