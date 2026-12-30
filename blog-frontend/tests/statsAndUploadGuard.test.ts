import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyUploadError,
  createOperationGuard,
  createScopedBusyTracker,
} from '../src/utils/uploadGuard.ts'

describe('statsAndUploadGuard', () => {
  it('discards stale stats/upload responses when superseded or session changes', () => {
    const guard = createOperationGuard<{ key: string }>()
    const h1 = guard.begin(1, 'tok-a', { key: 'alice' })
    assert.equal(guard.isCurrent(h1, 1, 'tok-a', true), true)
    assert.equal(guard.isBusy(), true)

    // Superseded by newer request (e.g. account switch or preset click)
    const h2 = guard.begin(2, 'tok-b', { key: 'bob' })
    assert.equal(guard.isCurrent(h1, 2, 'tok-b', true), false)
    assert.equal(guard.isCurrent(h1, 1, 'tok-a', true), false)
    assert.equal(guard.isCurrent(h2, 2, 'tok-b', true), true)

    // Finishing old h1 must NOT clear busy state while h2 is still active
    guard.finish(h1)
    assert.equal(guard.activeCount(), 1)
    assert.equal(guard.isBusy(), true)

    // Token mismatch or unmount also invalidates h2
    assert.equal(guard.isCurrent(h2, 2, 'tok-c', true), false)
    assert.equal(guard.isCurrent(h2, 2, 'tok-b', false), false)

    guard.finish(h2)
    assert.equal(guard.activeCount(), 0)
    assert.equal(guard.isBusy(), false)
  })

  it('invalidates in-flight cover upload when user selects preset or cancels modal', () => {
    const coverGuard = createOperationGuard()
    const uploadOp = coverGuard.begin(3, 'tok-admin')
    assert.equal(coverGuard.isCurrent(uploadOp, 3, 'tok-admin'), true)

    // User clicks preset or cancels modal while upload is in-flight
    coverGuard.invalidate()
    assert.equal(coverGuard.isCurrent(uploadOp, 3, 'tok-admin'), false)
    assert.equal(coverGuard.isBusy(), true)

    // When upload finally resolves/rejects in finally, busy clears cleanly
    coverGuard.finish(uploadOp)
    assert.equal(coverGuard.isBusy(), false)
  })

  it('releases moments scoped busy tracker on finally even after mine/page filter switches', () => {
    const tracker = createScopedBusyTracker<string>()
    const composerScope = '1:plaza' // stays same when toggling mine or page!
    const releaseUpload1 = tracker.start(composerScope)
    const releaseUpload2 = tracker.start(composerScope)
    assert.equal(tracker.count(composerScope), 2)
    assert.equal(tracker.isBusy(composerScope), true)

    // Simulate filter/page switch & session change; releasing handles in finally always cleans up
    releaseUpload1()
    assert.equal(tracker.count(composerScope), 1)
    // Idempotent second call must not underflow
    releaseUpload1()
    assert.equal(tracker.count(composerScope), 1)

    releaseUpload2()
    assert.equal(tracker.count(composerScope), 0)
    assert.equal(tracker.isBusy(composerScope), false)
    assert.equal(tracker.totalCount(), 0)
  })

  it('distinguishes 10 MiB limit, 100 MiB quota, session mismatch, and auth errors', () => {
    assert.equal(
      classifyUploadError(Object.assign(new Error('图片不能超过 10 MiB'), { code: 'SIZE_LIMIT_EXCEEDED' })).kind,
      'size_limit'
    )
    assert.equal(
      classifyUploadError(Object.assign(new Error('个人媒体库配额已满（100 MiB）'), { status: 413 })).kind,
      'quota_exceeded'
    )
    assert.equal(
      classifyUploadError(Object.assign(new Error('会话已切换'), { status: 409, code: 'SESSION_MISMATCH' })).kind,
      'session_mismatch'
    )
    assert.equal(
      classifyUploadError(Object.assign(new Error('请先登录'), { status: 401 })).kind,
      'auth_required'
    )
  })
})
