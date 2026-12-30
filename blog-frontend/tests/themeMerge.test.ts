import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PLAZA_STYLE,
  DEFAULT_THEME,
  mergeThemeChanges,
  normalizePlazaStyle,
  normalizeThemeConfig,
  themeChanges,
} from '../src/utils/themeMerge.ts'

describe('themeMerge', () => {
  it('preserves explicit null, false, and 0 in themeChanges and mergeThemeChanges', () => {
    const serverBefore = normalizeThemeConfig({
      bg_mode: 'wallpaper',
      bg_image_url: '/api/blogs/images/1',
      bg_blur: 12,
      bg_opacity: 0.45,
      wave_enabled: true,
      announcement: 'Hello',
      plaza_style: {
        enabled: true,
        hero_cover_url: '/api/blogs/images/2',
        bg_mode: 'wallpaper',
        bg_image_url: '/api/blogs/images/3',
        bg_blur: 10,
        bg_opacity: 0.5,
        accent_color: '#38a1db',
      },
    })

    const localAfter = {
      ...serverBefore,
      bg_image_url: null,
      bg_blur: 0,
      bg_opacity: 0,
      wave_enabled: false,
      announcement: null,
      plaza_style: {
        ...serverBefore.plaza_style,
        enabled: false,
        hero_cover_url: null,
        bg_image_url: null,
        bg_blur: 0,
        bg_opacity: 0,
        accent_color: null,
      },
    }

    const diff = themeChanges(serverBefore, localAfter)
    assert.equal(diff.bg_image_url, null)
    assert.equal(diff.bg_blur, 0)
    assert.equal(diff.bg_opacity, 0)
    assert.equal(diff.wave_enabled, false)
    assert.equal(diff.announcement, null)
    assert.deepEqual(diff.plaza_style, {
      enabled: false,
      hero_cover_url: null,
      bg_image_url: null,
      bg_blur: 0,
      bg_opacity: 0,
      accent_color: null,
    })

    const merged = mergeThemeChanges(serverBefore, diff)
    assert.equal(merged.bg_image_url, null)
    assert.equal(merged.bg_blur, 0)
    assert.equal(merged.bg_opacity, 0)
    assert.equal(merged.wave_enabled, false)
    assert.equal(merged.announcement, null)
    assert.equal(merged.plaza_style.enabled, false)
    assert.equal(merged.plaza_style.hero_cover_url, null)
    assert.equal(merged.plaza_style.bg_image_url, null)
    assert.equal(merged.plaza_style.bg_blur, 0)
    assert.equal(merged.plaza_style.bg_opacity, 0)
    assert.equal(merged.plaza_style.accent_color, null)
  })

  it('deep-merges concurrent edits across two tabs without clobbering visible_modules or plaza_style', () => {
    const serverV1 = normalizeThemeConfig({
      bg_mode: 'default',
      visible_modules: { moments: true, music: true, bangumi: true },
      plaza_style: {
        ...DEFAULT_PLAZA_STYLE,
        enabled: false,
        bg_blur: 6,
        bg_opacity: 0.16,
      },
    })

    // Tab B saves music=false, plaza_style.enabled=true, plaza_style.bg_blur=0
    const serverV2 = mergeThemeChanges(serverV1, {
      visible_modules: { music: false },
      plaza_style: { enabled: true, bg_blur: 0 },
    })

    // Meanwhile Tab A edited moments=false and plaza_style.accent_color='#9333ea'
    const tabALocal = {
      ...serverV1,
      visible_modules: { ...serverV1.visible_modules, moments: false },
      plaza_style: { ...serverV1.plaza_style, accent_color: '#9333ea' },
    }
    const tabAEdits = themeChanges(serverV1, tabALocal)
    assert.deepEqual(tabAEdits, {
      visible_modules: { moments: false },
      plaza_style: { accent_color: '#9333ea' },
    })

    const merged = mergeThemeChanges(serverV2, tabAEdits)
    assert.equal(merged.visible_modules.moments, false)
    assert.equal(merged.visible_modules.music, false)
    assert.equal(merged.visible_modules.bangumi, true)
    assert.equal(merged.plaza_style.enabled, true)
    assert.equal(merged.plaza_style.bg_blur, 0)
    assert.equal(merged.plaza_style.accent_color, '#9333ea')
  })

  it('normalizes out-of-range blur/opacity and missing fields to defaults', () => {
    const plaza = normalizePlazaStyle({
      enabled: true,
      bg_blur: 99,
      bg_opacity: -0.5,
      hero_cover_url: '  ',
    })
    assert.equal(plaza.enabled, true)
    assert.equal(plaza.bg_blur, 24)
    assert.equal(plaza.bg_opacity, 0)
    assert.equal(plaza.hero_cover_url, null)

    const theme = normalizeThemeConfig(null)
    assert.deepEqual(theme, DEFAULT_THEME)
  })
})
