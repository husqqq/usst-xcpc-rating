import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { BlogPlazaStyle, BlogThemeConfig, PlaylistItem } from '../src/types.ts'
import {
  createDefaultSessionBgmState,
  DEFAULT_PLAYLIST,
  DEFAULT_VISUAL_THEME,
  resolveEffectivePlazaStyle,
  resolveEffectiveVisualTheme,
  resolveHeroCoverUrl,
  resolveSessionBgmState,
  updateSessionBgmState,
} from '../src/utils/themeScope.ts'

describe('themeScope', () => {
  const savedPlaza: BlogPlazaStyle = {
    enabled: true,
    hero_cover_url: '/api/blogs/images/plaza-hero',
    bg_mode: 'wallpaper',
    bg_image_url: '/api/blogs/images/plaza-bg',
    bg_blur: 8,
    bg_opacity: 0.25,
    accent_color: '#38a1db',
  }

  const savedTheme: BlogThemeConfig = {
    bg_mode: 'dots',
    bg_image_url: null,
    bg_blur: 4,
    bg_opacity: 0.1,
    accent_color: '#e9546b',
    plaza_style: savedPlaza,
  }

  const spaceTheme: BlogThemeConfig = {
    bg_mode: 'sakura-mesh',
    bg_image_url: null,
    bg_blur: 2,
    bg_opacity: 0.2,
    accent_color: '#9333ea',
  }

  it('does NOT fall back to saved.plaza_style when plazaPreviewEntry has enabled=false in settings', () => {
    const disabledPreview: BlogPlazaStyle = { ...savedPlaza, enabled: false }
    const plazaResult = resolveEffectivePlazaStyle({
      routeScope: { kind: 'settings', key: null },
      sessionVersion: 1,
      savedTheme,
      plazaPreviewEntry: { sessionVersion: 1, tab: 'plaza', style: disabledPreview },
    })
    assert.equal(plazaResult, null)

    const visualResult = resolveEffectiveVisualTheme({
      routeScope: { kind: 'settings', key: null },
      sessionVersion: 1,
      savedTheme,
      plazaPreviewEntry: { sessionVersion: 1, tab: 'plaza', style: disabledPreview },
    })
    assert.deepEqual(visualResult, DEFAULT_VISUAL_THEME)
  })

  it('returns neutral default for space/post while loading, failed, or mismatched key/session', () => {
    // Loading (spaceThemeEntry is null) -> must NOT leak plaza wallpaper or accent
    const loadingVisual = resolveEffectiveVisualTheme({
      routeScope: { kind: 'space', key: 'space:alice' },
      sessionVersion: 1,
      savedTheme,
      spaceThemeEntry: null,
    })
    assert.deepEqual(loadingVisual, DEFAULT_VISUAL_THEME)

    // Key mismatch (old post entry still present) -> neutral default
    const staleKeyVisual = resolveEffectiveVisualTheme({
      routeScope: { kind: 'post', key: 'post:slug-2' },
      sessionVersion: 1,
      savedTheme,
      spaceThemeEntry: { key: 'post:slug-1', sessionVersion: 1, theme: spaceTheme },
    })
    assert.deepEqual(staleKeyVisual, DEFAULT_VISUAL_THEME)

    // Session mismatch -> neutral default
    const staleSessionVisual = resolveEffectiveVisualTheme({
      routeScope: { kind: 'space', key: 'space:alice' },
      sessionVersion: 2,
      savedTheme,
      spaceThemeEntry: { key: 'space:alice', sessionVersion: 1, theme: spaceTheme },
    })
    assert.deepEqual(staleSessionVisual, DEFAULT_VISUAL_THEME)

    // Exact match -> renders space theme
    const matchedVisual = resolveEffectiveVisualTheme({
      routeScope: { kind: 'space', key: 'space:alice' },
      sessionVersion: 2,
      savedTheme,
      spaceThemeEntry: { key: 'space:alice', sessionVersion: 2, theme: spaceTheme },
    })
    assert.equal(matchedVisual.bg_mode, 'sakura-mesh')
    assert.equal(matchedVisual.accent_color, '#9333ea')
  })

  it('switches settings preview cleanly between plaza, theme, and other tabs', () => {
    const themeTabVisual = resolveEffectiveVisualTheme({
      routeScope: { kind: 'settings', key: null },
      sessionVersion: 1,
      savedTheme,
      spaceThemeEntry: { key: 'settings:theme', sessionVersion: 1, theme: spaceTheme },
      plazaPreviewEntry: null,
    })
    assert.equal(themeTabVisual.accent_color, '#9333ea')

    const profileTabVisual = resolveEffectiveVisualTheme({
      routeScope: { kind: 'settings', key: null },
      sessionVersion: 1,
      savedTheme,
      spaceThemeEntry: null,
      plazaPreviewEntry: null,
    })
    assert.equal(profileTabVisual.accent_color, '#38a1db')
    assert.equal(profileTabVisual.bg_mode, 'wallpaper')
  })

  it('resolves HeroCover priorities across plaza, space, and post scopes', () => {
    // Plaza: custom plaza hero wins over site config
    assert.equal(
      resolveHeroCoverUrl({
        scope: 'plaza',
        siteHeroCoverUrl: '/site-cover.jpg',
        effectivePlazaStyle: savedPlaza,
        presetKey: 'sakura-spring',
      }),
      '/api/blogs/images/plaza-hero'
    )

    // Plaza: disabled plaza style falls back to site config, then preset
    assert.equal(
      resolveHeroCoverUrl({
        scope: 'plaza',
        siteHeroCoverUrl: '/site-cover.jpg',
        effectivePlazaStyle: { ...savedPlaza, enabled: false },
        presetKey: 'sakura-spring',
      }),
      '/site-cover.jpg'
    )

    // Space: ignores plaza style & site hero
    assert.equal(
      resolveHeroCoverUrl({
        scope: 'space',
        coverUrl: null,
        siteHeroCoverUrl: '/site-cover.jpg',
        effectivePlazaStyle: savedPlaza,
        dark: true,
      }),
      'preset:starry-night'
    )

    // Post: post cover > author space fallback > preset (never reader's plaza cover)
    assert.equal(
      resolveHeroCoverUrl({
        scope: 'post',
        coverUrl: null,
        fallbackCoverUrl: '/author-hero.jpg',
        effectivePlazaStyle: savedPlaza,
      }),
      '/author-hero.jpg'
    )
    assert.equal(
      resolveHeroCoverUrl({
        scope: 'post',
        coverUrl: null,
        fallbackCoverUrl: undefined,
        effectivePlazaStyle: savedPlaza,
        presetKey: 'misty-sky',
      }),
      'preset:misty-sky'
    )
  })

  it('isolates BGM playlist and playback across sessionVersion switches', () => {
    const accountASongs: PlaylistItem[] = [
      { id: 'private-a', title: 'Private Song A', artist: 'Alice' },
    ]
    let state = createDefaultSessionBgmState(1)
    state = updateSessionBgmState(state, 1, {
      type: 'playTrack',
      playlist: accountASongs,
      index: 0,
    })
    assert.equal(state.isPlaying, true)
    assert.equal(state.bgmOpen, true)
    assert.equal(state.playlist[0].id, 'private-a')

    // Render-time resolution immediately after switching to sessionVersion=2
    const syncView = resolveSessionBgmState(state, 2)
    assert.deepEqual(syncView.activePlaylist, DEFAULT_PLAYLIST)
    assert.equal(syncView.currentTrackIndex, 0)
    assert.equal(syncView.isPlaying, false)
    assert.equal(syncView.bgmOpen, false)

    // Opening player or toggling play in session 2 NEVER resurrects account A's playlist
    const afterOpen = updateSessionBgmState(state, 2, { type: 'setOpen', open: true })
    assert.equal(afterOpen.sessionVersion, 2)
    assert.equal(afterOpen.bgmOpen, true)
    assert.equal(afterOpen.isPlaying, false)
    assert.deepEqual(afterOpen.playlist, DEFAULT_PLAYLIST)

    const afterPlay = updateSessionBgmState(afterOpen, 2, { type: 'setPlaying', playing: true })
    assert.equal(afterPlay.isPlaying, true)
    assert.deepEqual(afterPlay.playlist, DEFAULT_PLAYLIST)
  })
})
