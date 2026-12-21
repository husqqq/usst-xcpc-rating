import React, { useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Camera, Plus, RefreshCw, Save, Sparkles, Star, Trash2, X } from 'lucide-react'
import { api } from '../api/client'
import { PracticeSyncStatusBanner, usePracticeSyncJob } from '../components/PracticeSyncStatusBanner'
import { UserAvatar } from '../components/UserAvatar'
import { useAuth } from '../context/AuthContext'
import { prepareAvatarFile } from '../utils/avatar'

const MAX_HANDLES = 5

function mergeHandles(
  existing: string[],
  rawInput: string,
  normalize?: (value: string) => string
): string[] {
  const parts = rawInput
    .split(/[\s,，;；\n]+/)
    .map((s) => (normalize ? normalize(s.trim()) : s.trim()))
    .filter(Boolean)
  const next = [...existing]
  const seen = new Set(existing.map((h) => h.toLowerCase()))
  for (const p of parts) {
    if (next.length >= MAX_HANDLES) break
    const key = p.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    next.push(p)
  }
  return next
}

function normalizeNowCoderUid(raw: string): string {
  const m = raw.match(/(?:profile\/|uid=)(\d+)/i)
  if (m) return m[1]
  return raw.replace(/^uid[:：\s]*/i, '').trim()
}

function HandleListEditor({
  label,
  hint,
  placeholder,
  handles,
  draft,
  onDraftChange,
  onChange,
  normalizeItem,
}: {
  label: string
  hint?: string
  placeholder: string
  handles: string[]
  draft: string
  onDraftChange: (v: string) => void
  onChange: (next: string[]) => void
  normalizeItem?: (value: string) => string
}) {
  const handleAdd = () => {
    if (!draft.trim()) return
    const next = mergeHandles(handles, draft, normalizeItem)
    onChange(next)
    onDraftChange('')
  }

  const handleRemove = (index: number) => {
    onChange(handles.filter((_, i) => i !== index))
  }

  const handleSetPrimary = (index: number) => {
    if (index <= 0 || index >= handles.length) return
    const target = handles[index]
    const rest = handles.filter((_, i) => i !== index)
    onChange([target, ...rest])
  }

  return (
    <div className="space-y-3">
      <div className="space-y-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <label className="text-base font-medium text-[#1D1D1F]">{label}</label>
          <span className="text-xs text-[#6E6E73]">
            已添加 {handles.length} / {MAX_HANDLES} 个
          </span>
        </div>
        {hint && <p className="text-xs text-[#86868B]">{hint}</p>}
      </div>

      {handles.length > 0 && (
        <div className="space-y-2">
          {handles.map((h, idx) => (
            <div
              key={`${h.toLowerCase()}-${idx}`}
              className="flex items-center justify-between gap-2 rounded-2xl border border-black/[0.08] bg-[#FAFAFC] px-4 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="truncate font-mono text-base font-medium text-[#1D1D1F]">{h}</span>
                {idx === 0 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0071E3]/10 px-2.5 py-0.5 text-xs font-semibold text-[#0071E3]">
                    <Star className="h-3 w-3 fill-current" />
                    主号
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleSetPrimary(idx)}
                    className="shrink-0 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs font-medium text-[#424245] transition-colors hover:bg-[#0071E3]/10 hover:text-[#0071E3]"
                  >
                    设为主号
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleRemove(idx)}
                aria-label={`移除 ${h}`}
                className="rounded-full p-1 text-[#86868B] transition-colors hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      {handles.length < MAX_HANDLES && (
        <div className="flex gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleAdd()
              }
            }}
            placeholder={placeholder}
            className="h-11 flex-1 rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
          />
          <button
            type="button"
            onClick={handleAdd}
            disabled={!draft.trim()}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-2xl border border-black/10 bg-[#F5F5F7] px-4 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] disabled:opacity-45"
          >
            <Plus className="h-4 w-4" />
            添加
          </button>
        </div>
      )}
    </div>
  )
}

export function SettingsPage() {
  const { user, loading, refreshMe } = useAuth()
  const [cfHandles, setCfHandles] = useState<string[]>([])
  const [cfDraft, setCfDraft] = useState('')
  const [atcoderHandles, setAtcoderHandles] = useState<string[]>([])
  const [atcoderDraft, setAtcoderDraft] = useState('')
  const [hydroHandles,setHydroHandles]=useState<string[]>([])
  const [hydroDraft,setHydroDraft]=useState('')
  const [nowcoderHandles, setNowcoderHandles] = useState<string[]>([])
  const [nowcoderDraft, setNowcoderDraft] = useState('')
  const [handleMsg, setHandleMsg] = useState<string | null>(null)
  const [handleErr, setHandleErr] = useState<string | null>(null)
  const [savingHandles, setSavingHandles] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const practiceSync = usePracticeSyncJob({
    enabled: user?.role === 'member',
  })

  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [pwdMsg, setPwdMsg] = useState<string | null>(null)
  const [pwdErr, setPwdErr] = useState<string | null>(null)

  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarMsg, setAvatarMsg] = useState<string | null>(null)
  const [avatarErr, setAvatarErr] = useState<string | null>(null)
  const avatarInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (user) {
      setCfHandles(user.cf_handles?.length ? user.cf_handles : user.cf_handle ? [user.cf_handle] : [])
      setAtcoderHandles(
        user.atcoder_handles?.length
          ? user.atcoder_handles
          : user.atcoder_handle
            ? [user.atcoder_handle]
            : []
      )
      setHydroHandles(user.hydro_handles?.length?user.hydro_handles:user.hydro_handle?[user.hydro_handle]:[])
      setNowcoderHandles(
        user.nowcoder_handles?.length
          ? user.nowcoder_handles
          : user.nowcoder_handle
            ? [user.nowcoder_handle]
            : []
      )
    }
  }, [user])

  if (loading) return <div className="p-16 text-center text-base text-[#86868B]">加载中...</div>
  if (!user) return <Navigate to="/login" replace />

  const handleSaveHandles = async (e: React.FormEvent) => {
    e.preventDefault()
    setHandleMsg(null)
    setHandleErr(null)

    const finalCf = cfDraft.trim() ? mergeHandles(cfHandles, cfDraft) : cfHandles
    const finalAc = atcoderDraft.trim() ? mergeHandles(atcoderHandles, atcoderDraft) : atcoderHandles
    const finalHydro=mergeHandles(hydroHandles,hydroDraft)
    setHydroHandles(finalHydro)
    setHydroDraft('')
    const finalNc = nowcoderDraft.trim()
      ? mergeHandles(nowcoderHandles, nowcoderDraft, normalizeNowCoderUid)
      : nowcoderHandles
    setCfHandles(finalCf)
    setCfDraft('')
    setAtcoderHandles(finalAc)
    setAtcoderDraft('')
    setNowcoderHandles(finalNc)
    setNowcoderDraft('')

    setSavingHandles(true)
    practiceSync.setTriggerError(null)
    try {
      await api.bindHandles({
        cf_handles: finalCf,
        atcoder_handles: finalAc,
        nowcoder_handles: finalNc,
        hydro_handles:finalHydro,
        verify_online: true,
      })
      await refreshMe()
      const syncJob = await practiceSync.fetchStatus()
      if (syncJob && (syncJob.status === 'queued' || syncJob.status === 'running')) {
        setHandleMsg(
          '绑定成功！已同步最新 Rating 与刷题数据，系统正在后台自动回溯本赛季在线比赛记录并计算练习分。'
        )
      } else {
        setHandleMsg('绑定成功并已完成全部账号的最新 Rating 与刷题同步（相同过题已自动去重）！')
      }
    } catch (err) {
      setHandleErr(err instanceof Error ? err.message : '绑定失败')
    } finally {
      setSavingHandles(false)
    }
  }

  const handleRefresh = async () => {
    setHandleMsg(null)
    setHandleErr(null)
    setRefreshing(true)
    try {
      await api.refreshExternal()
      setHandleMsg('所有关联的 Codeforces / AtCoder / 牛客 / USSTOJ 账号均已刷新！')
    } catch (err) {
      setHandleErr(err instanceof Error ? err.message : '刷新失败')
    } finally {
      setRefreshing(false)
    }
  }

  const handleAvatarUpload = async (file: File) => {
    setAvatarMsg(null)
    setAvatarErr(null)
    setAvatarBusy(true)
    try {
      const prepared = await prepareAvatarFile(file)
      await api.uploadMyAvatar(prepared)
      await refreshMe()
      setAvatarMsg('头像已更新！')
    } catch (err) {
      setAvatarErr(err instanceof Error ? err.message : '头像上传失败')
    } finally {
      setAvatarBusy(false)
    }
  }

  const handleAvatarRemove = async () => {
    setAvatarMsg(null)
    setAvatarErr(null)
    setAvatarBusy(true)
    try {
      await api.deleteMyAvatar()
      await refreshMe()
      setAvatarMsg('已恢复默认头像')
    } catch (err) {
      setAvatarErr(err instanceof Error ? err.message : '移除头像失败')
    } finally {
      setAvatarBusy(false)
    }
  }

  const handleChangePwd = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwdMsg(null)
    setPwdErr(null)
    try {
      await api.changePassword(oldPwd, newPwd)
      setOldPwd('')
      setNewPwd('')
      setPwdMsg('密码已修改')
    } catch (err) {
      setPwdErr(err instanceof Error ? err.message : '修改失败')
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <h1 className="text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">个人设置</h1>

      <div className="apple-card p-7">
        <h2 className="text-xl font-semibold text-[#1D1D1F]">个人头像</h2>
        <p className="mt-1 text-base text-[#6E6E73]">
          上传一张照片作为头像，将在总榜、个人主页、荣誉墙与比赛榜单的姓名旁展示（自动居中裁剪为正方形）
        </p>

        {avatarMsg && (
          <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-700">
            {avatarMsg}
          </div>
        )}
        {avatarErr && (
          <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-700">
            {avatarErr}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-5">
          <UserAvatar
            name={user.display_name}
            avatarUrl={user.avatar_url}
            isActive={user.is_active}
            size="xl"
            editable
            uploading={avatarBusy}
            onSelectFile={handleAvatarUpload}
          />
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void handleAvatarUpload(f)
              }}
            />
            <button
              type="button"
              disabled={avatarBusy}
              onClick={() => avatarInputRef.current?.click()}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-5 text-base font-medium text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
            >
              <Camera className="h-4 w-4" />
              {avatarBusy ? '上传中...' : user.avatar_url ? '更换头像' : '上传头像'}
            </button>
            {user.avatar_url && (
              <button
                type="button"
                disabled={avatarBusy}
                onClick={handleAvatarRemove}
                className="inline-flex h-11 items-center gap-1.5 rounded-full border border-black/10 bg-[#F5F5F7] px-4 text-base font-medium text-[#424245] hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                移除头像
              </button>
            )}
          </div>
        </div>
      </div>

      {user.role === 'member' && (
        <div className="apple-card p-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold text-[#1D1D1F]">绑定外部竞赛账号</h2>
              <p className="mt-1 text-base text-[#6E6E73]">
                支持关联多个大号 / 小号；保存新账号后会自动回溯同步本赛季历史比赛过题数并重算练习分
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void practiceSync.triggerSync()}
                disabled={
                  practiceSync.triggering ||
                  practiceSync.active ||
                  (cfHandles.length === 0 && atcoderHandles.length === 0 && nowcoderHandles.length === 0 && hydroHandles.length === 0)
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-100/80 disabled:opacity-50"
              >
                <Sparkles className={`h-4 w-4 ${practiceSync.active || practiceSync.triggering ? 'animate-pulse' : ''}`} />
                {practiceSync.active ? '回溯练习分中...' : '同步本赛季练习分'}
              </button>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-black/10 bg-[#F5F5F7] px-4 text-sm font-medium text-[#1D1D1F] transition-colors hover:bg-black/[0.08] disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                立即刷新
              </button>
            </div>
          </div>

          <div className="mb-4">
            <PracticeSyncStatusBanner
              job={practiceSync.job}
              triggerError={practiceSync.triggerError}
              onRetry={() => void practiceSync.triggerSync()}
              retrying={practiceSync.triggering}
              profileLink={user.student_id ? `/users/${encodeURIComponent(user.student_id)}` : undefined}
            />
          </div>

          {handleMsg && (
            <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-700">
              {handleMsg}
            </div>
          )}
          {handleErr && (
            <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-700">
              {handleErr}
            </div>
          )}

          <form onSubmit={handleSaveHandles} className="space-y-6">
            <HandleListEditor
              label="Codeforces 账号"
              placeholder="输入 CF Handle 后点添加（支持空格/逗号分隔多个）"
              handles={cfHandles}
              draft={cfDraft}
              onDraftChange={setCfDraft}
              onChange={setCfHandles}
            />

            <HandleListEditor
              label="AtCoder 账号"
              placeholder="输入 AtCoder Handle 后点添加（支持空格/逗号分隔多个）"
              handles={atcoderHandles}
              draft={atcoderDraft}
              onDraftChange={setAtcoderDraft}
              onChange={setAtcoderHandles}
            />

            <HandleListEditor
              label="牛客账号（UID）"
              hint="填写牛客竞赛个人主页 URL 中的纯数字 UID（如 ac.nowcoder.com/acm/contest/profile/123456 填 123456，也可直接粘贴链接）"
              placeholder="输入牛客数字 UID 或粘贴主页链接后点添加"
              handles={nowcoderHandles}
              draft={nowcoderDraft}
              onDraftChange={setNowcoderDraft}
              onChange={setNowcoderHandles}
              normalizeItem={normalizeNowCoderUid}
            />
            <HandleListEditor label="USSTOJ（校内 OJ）" placeholder="输入 USSTOJ 用户名后点添加" handles={hydroHandles} draft={hydroDraft} onDraftChange={setHydroDraft} onChange={setHydroHandles}
            />

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={savingHandles}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-6 text-base font-medium text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {savingHandles ? '校验并同步中...' : '保存并同步'}
              </button>
              <span className="text-sm text-[#86868B]">
                移除全部账号并保存即可解绑
              </span>
            </div>
          </form>
        </div>
      )}

      <div className="apple-card p-7">
        <h2 className="mb-5 text-xl font-semibold text-[#1D1D1F]">修改登录密码</h2>
        {pwdMsg && (
          <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-base text-emerald-700">
            {pwdMsg}
          </div>
        )}
        {pwdErr && (
          <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-base text-rose-700">
            {pwdErr}
          </div>
        )}
        <form onSubmit={handleChangePwd} className="space-y-5">
          <div>
            <label className="mb-2 block text-base font-medium text-[#1D1D1F]">当前密码</label>
            <input
              type="password"
              required
              value={oldPwd}
              onChange={(e) => setOldPwd(e.target.value)}
              className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-2 block text-base font-medium text-[#1D1D1F]">新密码（至少 6 位）</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              className="h-12 w-full rounded-2xl border border-black/15 bg-[#FAFAFC] px-4 text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="h-11 rounded-full bg-[#1D1D1F] px-6 text-base font-medium text-white hover:bg-black"
          >
            更新密码
          </button>
        </form>
      </div>
    </div>
  )
}
