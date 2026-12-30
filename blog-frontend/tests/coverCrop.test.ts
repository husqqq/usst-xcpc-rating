import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isSameOriginAssetUrl, resolveAssetUrlWithEnv } from '../src/utils/assetUrl.ts'
import {
  computeCroppedImageLayout,
  computeOutputDimensions,
  COVER_FALLBACK_BG,
  CoverCropError,
  detectGifBlob,
  exportCroppedCover,
  fitAspectCropRect,
  isGifMagicBytes,
  MAX_COVER_OUTPUT_DIM,
  MAX_COVER_OUTPUT_PIXELS,
  MAX_COVER_UPLOAD_BYTES,
  moveCropRect,
  parseCoverCrop,
  resizeCropRectByHandle,
  stripCoverCrop,
  toNaturalPixelCrop,
  withCoverCrop,
  type EncodeRequest,
} from '../src/utils/coverCrop.ts'

describe('coverCrop & assetUrl', () => {
  it('resolves asset URLs and checks same-origin including subpath and redirect target', () => {
    const env = {
      baseUrl: '/blog/',
      apiBase: '',
      presets: [
        { key: 'sakura-spring', url: '/blog/covers/sakura-spring.jpg' },
        { key: 'starry-night', url: '/blog/covers/starry-night.jpg' },
      ],
    }

    assert.equal(resolveAssetUrlWithEnv('preset:starry-night', env), '/blog/covers/starry-night.jpg')
    assert.equal(resolveAssetUrlWithEnv('/api/blogs/images/abc', env), '/blog/api/blogs/images/abc')
    assert.equal(resolveAssetUrlWithEnv('https://cdn.example.com/a.jpg', env), 'https://cdn.example.com/a.jpg')

    assert.equal(isSameOriginAssetUrl('/api/blogs/images/abc', 'https://xcpc.usst.edu.cn/blog/', env), true)
    assert.equal(isSameOriginAssetUrl('preset:sakura-spring', 'https://xcpc.usst.edu.cn', env), true)
    assert.equal(isSameOriginAssetUrl('https://evil.example.com/a.gif', 'https://xcpc.usst.edu.cn', env), false)
    assert.equal(isSameOriginAssetUrl('//evil.example.com/a.gif', 'https://xcpc.usst.edu.cn', env), false)
    // Redirect target check
    assert.equal(isSameOriginAssetUrl('https://cdn.other.com/redirected.png', 'https://xcpc.usst.edu.cn', env), false)
  })

  it('detects GIF87a and GIF89a strictly via magic bytes', async () => {
    assert.equal(isGifMagicBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01])), true)
    assert.equal(isGifMagicBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x37, 0x61])), true)
    // PNG disguised as .gif
    assert.equal(isGifMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), false)

    const fakeGifBlob = {
      slice: () => ({
        arrayBuffer: async () => new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]).buffer,
      }),
    }
    assert.equal(await detectGifBlob(fakeGifBlob), true)
  })

  it('computes crop geometry, handle resize, and enforces dimension/pixel caps with >= 1x1', () => {
    const fittedWide = fitAspectCropRect(1920, 1080, 16 / 9)
    assert.ok(Math.abs(fittedWide.width - 1) < 1e-6)
    assert.ok(Math.abs(fittedWide.height - 1) < 1e-6)

    const fittedTall = fitAspectCropRect(1000, 2000, 2)
    assert.equal(fittedTall.width, 1)
    assert.ok(Math.abs(fittedTall.height - 0.25) < 1e-6)
    assert.ok(Math.abs(fittedTall.y - 0.375) < 1e-6)

    const moved = moveCropRect({ x: 0.2, y: 0.2, width: 0.5, height: 0.4 }, 0.8, -0.5)
    assert.equal(moved.x, 0.5)
    assert.equal(moved.y, 0)

    const resized = resizeCropRectByHandle(
      { x: 0.2, y: 0.2, width: 0.5, height: 0.5 },
      'se',
      0.6,
      0.6,
      { aspect: 2, naturalAspect: 2 }
    )
    assert.ok(resized.x + resized.width <= 1 + 1e-9)
    assert.ok(resized.y + resized.height <= 1 + 1e-9)

    const natural = toNaturalPixelCrop({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, 2000, 1000)
    assert.deepEqual(natural, { sx: 500, sy: 500, sw: 1000, sh: 250 })

    // Extreme aspect ratio still guarantees >= 1x1
    const extreme = computeOutputDimensions(10000, 1)
    assert.equal(extreme.outW, MAX_COVER_OUTPUT_DIM)
    assert.equal(extreme.outH, 1)

    // Square 2400x2400 exceeds 4MP -> scales down to 2000x2000
    const fourMp = computeOutputDimensions(2400, 2400)
    assert.equal(fourMp.outW, 2000)
    assert.equal(fourMp.outH, 2000)
    assert.ok(fourMp.outW * fourMp.outH <= MAX_COVER_OUTPUT_PIXELS)
  })

  it('handles encoder failures, null blob, unsupported MIME, JPEG quality ladder, and 10 MiB cap', async () => {
    const crop = { x: 0, y: 0, width: 1, height: 1 }

    // 1. Canvas encoding throws
    await assert.rejects(
      () =>
        exportCroppedCover({ naturalWidth: 1200, naturalHeight: 600 }, crop, {
          encode: async () => {
            throw new Error('Canvas 2d context unavailable')
          },
        }),
      (err: unknown) => err instanceof CoverCropError && err.code === 'ENCODE_FAILED'
    )

    // 2. Null blob
    await assert.rejects(
      () =>
        exportCroppedCover({ naturalWidth: 1200, naturalHeight: 600 }, crop, {
          encode: async () => null,
        }),
      (err: unknown) => err instanceof CoverCropError && err.code === 'NULL_BLOB'
    )

    // 3. Unsupported MIME
    await assert.rejects(
      () =>
        exportCroppedCover({ naturalWidth: 1200, naturalHeight: 600 }, crop, {
          encode: async () => ({ size: 1024, type: 'image/bmp' }),
        }),
      (err: unknown) => err instanceof CoverCropError && err.code === 'UNSUPPORTED_MIME'
    )

    // 4. PNG > 10 MiB falls back to JPEG quality ladder with #1e1742 background
    const requests: EncodeRequest[] = []
    const fallbackRes = await exportCroppedCover(
      { naturalWidth: 1600, naturalHeight: 900, preferredMime: 'image/png', filenameBase: 'banner.png' },
      crop,
      {
        encode: async (req) => {
          requests.push(req)
          if (req.mimeType === 'image/png') {
            return { size: MAX_COVER_UPLOAD_BYTES + 100, type: 'image/png' }
          }
          if (req.quality === 0.92) {
            return { size: MAX_COVER_UPLOAD_BYTES + 50, type: 'image/jpeg' }
          }
          return { size: 1_200_000, type: 'image/jpeg' }
        },
      }
    )
    assert.equal(requests.length, 3)
    assert.equal(requests[0].mimeType, 'image/png')
    assert.equal(requests[1].backgroundColor, COVER_FALLBACK_BG)
    assert.equal(requests[2].quality, 0.85)
    assert.equal(fallbackRes.mimeType, 'image/jpeg')
    assert.equal(fallbackRes.filename, 'banner.jpg')

    // 5. All quality levels exceed 10 MiB
    await assert.rejects(
      () =>
        exportCroppedCover({ naturalWidth: 1600, naturalHeight: 900 }, crop, {
          encode: async () => ({ size: MAX_COVER_UPLOAD_BYTES + 1, type: 'image/jpeg' }),
        }),
      (err: unknown) => err instanceof CoverCropError && err.code === 'SIZE_LIMIT_EXCEEDED'
    )
  })

  it('round-trips non-destructive #crop fragments and computes exact container layouts', () => {
    const raw = '/api/blogs/images/abc-123'
    const framed = withCoverCrop(raw, { x: 0.125, y: 0.25, width: 0.5, height: 0.4 })
    assert.equal(framed, '/api/blogs/images/abc-123#crop=0.125,0.25,0.5,0.4')
    assert.equal(stripCoverCrop(framed), raw)
    assert.deepEqual(parseCoverCrop(framed), { x: 0.125, y: 0.25, width: 0.5, height: 0.4 })

    // Full-frame crop omits fragment to keep URL clean
    assert.equal(withCoverCrop(framed, { x: 0, y: 0, width: 1, height: 1 }), raw)

    // resolveAssetUrlWithEnv strips #crop fragment cleanly for <img> src & presets
    assert.equal(
      resolveAssetUrlWithEnv(framed, { baseUrl: '/blog/' }),
      '/blog/api/blogs/images/abc-123'
    )
    assert.equal(
      resolveAssetUrlWithEnv('preset:sakura-spring#crop=0.1,0.1,0.8,0.6', {
        baseUrl: '/blog/',
        presets: [{ key: 'sakura-spring', url: '/blog/covers/sakura-spring.jpg' }],
      }),
      '/blog/covers/sakura-spring.jpg'
    )

    // Invalid / out-of-bounds fragment returns null
    assert.equal(parseCoverCrop('/api/blogs/images/abc#crop=0.8,0.8,0.5,0.5'), null)
    assert.equal(parseCoverCrop('/api/blogs/images/abc#crop=bad'), null)

    // Exact layout geometry: 1000x1000 image, 1000x500 container, top-half crop (0,0,1,0.5)
    const topHalf = computeCroppedImageLayout({ x: 0, y: 0, width: 1, height: 0.5 }, 1000, 1000, 1000, 500)
    assert.deepEqual(topHalf, { width: 1000, height: 1000, left: 0, top: 0 })

    // Zoomed crop: bottom-right [0.6..1.0] x [0.7..0.9] -> width=2500, height=2500, left=-1500, top=-1750
    const zoomed = computeCroppedImageLayout({ x: 0.6, y: 0.7, width: 0.4, height: 0.2 }, 1000, 1000, 1000, 500)
    assert.ok(zoomed)
    assert.ok(Math.abs(zoomed.width - 2500) < 1e-6)
    assert.ok(Math.abs(zoomed.height - 2500) < 1e-6)
    assert.ok(Math.abs(zoomed.left - -1500) < 1e-6)
    assert.ok(Math.abs(zoomed.top - -1750) < 1e-6)
  })
})
