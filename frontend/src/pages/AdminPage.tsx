import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import {
  CheckCircle2,
  Plus,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react'
import { api } from '../api/client'
import { ImportHelpGuide, type ImportFormatType } from '../components/ImportHelpGuide'
import { AdminContestList } from '../components/AdminContestList'
import { AdminHonorsPanel } from '../components/AdminHonorsPanel'
import { MemberImportGuide } from '../components/MemberImportGuide'
import { MemberDirectory } from '../components/MemberDirectory'
import { useAuth } from '../context/AuthContext'
import { prepareAvatarFile } from '../utils/avatar'
import type {
  AdminMember,
  ContestImportPreviewResponse,
  ContestSummary,
  PreviewStandingRow,
  SeasonOut,
} from '../types'

type AdminTab = 'contests' | 'users' | 'seasons' | 'honors'
const studentIdPattern = /^[0-9]{10}$/

function nameMismatch(row: PreviewStandingRow) {
  const name = row.raw_name?.trim().replace(/^\*\s*/, '')
  return row.matched_user && !!name && name !== row.matched_display_name
}

export function AdminPage() {
  const { user, loading } = useAuth()
  const [tab, setTab] = useState<AdminTab>('contests')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [users, setUsers] = useState<AdminMember[]>([])
  const [seasons, setSeasons] = useState<SeasonOut[]>([])

  // Create user state
  const [newSid, setNewSid] = useState('')
  const [newName, setNewName] = useState('')
  const [newGrade, setNewGrade] = useState('2026级')
  const [newPwd, setNewPwd] = useState('')
  const [batchText, setBatchText] = useState('')
  const [createdCredentials, setCreatedCredentials] = useState<
    { student_id: string; name: string; password: string }[]
  >([])

  // Season reset state
  const [seasonName, setSeasonName] = useState('')
  const [seasonInitial, setSeasonInitial] = useState(1400)

  // Contest import state
  const [importFormat, setImportFormat] = useState<ImportFormatType>('excel')
  const [contestSlug, setContestSlug] = useState('')
  const [contestTitle, setContestTitle] = useState('')
  const [contestTime, setContestTime] = useState(() => new Date().toISOString().slice(0, 16))
  const [contestWeight, setContestWeight] = useState('1.0')
  const [mainFile, setMainFile] = useState<File | null>(null)
  const [teamsFile, setTeamsFile] = useState<File | null>(null)
  const [groupsFile, setGroupsFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ContestImportPreviewResponse | null>(null)
  const [busy, setBusy] = useState(false)

  const loadAll = async () => {
    try {
      const [u, s] = await Promise.all([api.adminListUsers(), api.listSeasons()])
      setUsers(u)
      setSeasons(s)
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载管理数据失败')
    }
  }

  const loadSeasons = async () => {
    try {
      const s = await api.listSeasons()
      setSeasons(s)
    } catch {
      // keep previous season list on transient poll failure
    }
  }

  const replayingSeasons = seasons.filter(
    (s) => s.replay_status === 'queued' || s.replay_status === 'running'
  )
  const failedReplaySeasons = seasons.filter((s) => s.replay_status === 'failed')
  const hasActiveReplay = replayingSeasons.length > 0
  const wasReplayingRef = useRef(false)

  useEffect(() => {
    if (user?.role === 'admin') {
      void loadAll()
    }
  }, [user])

  useEffect(() => {
    if (user?.role !== 'admin') return
    if (wasReplayingRef.current && !hasActiveReplay && failedReplaySeasons.length === 0) {
      setNotice('后台全量回放已完成，总榜与个人曲线已更新。')
    }
    wasReplayingRef.current = hasActiveReplay
    if (!hasActiveReplay) return
    const timer = window.setInterval(() => {
      void loadSeasons()
    }, 1500)
    return () => window.clearInterval(timer)
  }, [user, hasActiveReplay, failedReplaySeasons.length])

  if (loading) return <div className="p-16 text-center text-base text-[#86868B]">加载中...</div>
  if (!user || user.role !== 'admin') return <Navigate to="/login" replace />

  const flash = useCallback((msg: string) => {
    setError(null)
    setNotice(msg)
  }, [])

  const showError = useCallback((msg: string) => {
    setNotice(null)
    setError(msg)
  }, [])

  const existingIds = new Set(users.map((u) => u.student_id))
  const idError = (sid: string) => {
    if (!studentIdPattern.test(sid)) return '学号必须为 10 位数字'
    if (existingIds.has(sid)) return '学号已存在'
    return ''
  }
  const sidError = newSid ? idError(newSid.trim()) : ''
  const batchIds = new Set<string>()
  const batch = batchText.split(/\r?\n/).flatMap((line, index) => {
    if (!line.trim()) return []
    const [student_id, display_name = '', grade, ...extra] = line.split(/[,，\t]/).map((v) => v.trim())
    let reason = idError(student_id)
    if (!reason && !display_name) reason = '姓名不能为空'
    if (!reason && (extra.some(Boolean) || display_name.length > 128 || grade?.length > 32)) {
      reason = '请检查列数、姓名或年级长度'
    }
    if (!reason && batchIds.has(student_id)) reason = '本批次学号重复'
    if (!reason) batchIds.add(student_id)
    return [{ line, row: index + 1, reason, data: { student_id, display_name, grade: grade || undefined } }]
  })
  const validRows = batch.filter((r) => !r.reason)
  const skippedRows = batch.filter((r) => r.reason)

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || idError(newSid.trim()) || !newName.trim()) return
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const res = await api.adminCreateUser({
        student_id: newSid.trim(),
        display_name: newName.trim(),
        grade: newGrade.trim() || undefined,
        password: newPwd.trim() || undefined,
      })
      setCreatedCredentials((prev) => [
        { student_id: res.user.student_id || '', name: res.user.display_name, password: res.initial_password },
        ...prev,
      ])
      setNewSid('')
      setNewName('')
      setNewPwd('')
      flash(`已创建学号 ${res.user.student_id}，初始密码：${res.initial_password}`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建失败')
    } finally {
      setBusy(false)
    }
  }

  const handleBatchCreate = async () => {
    if (busy || !validRows.length || validRows.length > 500) return
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const res = await api.adminBatchCreateUsers(validRows.map((r) => r.data))
      setCreatedCredentials((prev) => [
        ...res.created.map((c) => ({
          student_id: c.user.student_id || '',
          name: c.user.display_name,
          password: c.initial_password,
        })),
        ...prev,
      ])
      const rejected = new Set(res.skipped.map((r) => validRows[r.row - 1].row))
      const remaining = batch.filter((r) => r.reason || rejected.has(r.row))
      setBatchText(remaining.map((r) => r.line).join('\n'))
      flash(`已创建 ${res.created.length} 个账号` + (remaining.length ? `，跳过的 ${remaining.length} 行已保留在输入框中` : ''))
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量建号失败')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteMember = async (member: AdminMember) => {
    if (busy || member.participation_count !== 0) return
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      await api.adminDeleteUser(member)
      setCreatedCredentials((prev) => prev.filter((c) => c.student_id !== member.student_id))
      if (preview?.rows.some((row) => row.student_id === member.student_id)) setPreview(null)
      flash(`已删除 ${member.display_name}（${member.student_id}）`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除队员失败')
    } finally {
      await loadAll()
      setBusy(false)
    }
  }

  const handleToggleActive = async (u: AdminMember) => {
    if (!u.student_id) return
    setError(null)
    try {
      await api.adminUpdateUser(u.student_id, { is_active: !u.is_active })
      flash(`已将 ${u.display_name} (${u.student_id}) 标记为${!u.is_active ? '活跃（总榜可见）' : '不活跃（总榜隐藏）'}`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '更新失败')
    }
  }

  const handleUpdateGrade = async (u: AdminMember, grade: string) => {
    if (!u.student_id) return
    setError(null)
    const updated = await api.adminUpdateUser(u.student_id, { grade })
    flash(
      `已将 ${u.display_name} (${u.student_id}) 的年级修改为「${updated.grade || '未填写'}」，Rating 未受影响`
    )
    await loadAll()
  }

  const handleResetPwd = async (studentId: string) => {
    setError(null)
    try {
      const res = await api.adminResetPassword(studentId)
      setCreatedCredentials((prev) => prev.filter((c) => c.student_id !== studentId))
      flash(`学号 ${studentId} 密码已重置为：${res.new_password}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '重置密码失败')
    }
  }

  const handleResetSeason = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!seasonName.trim()) return
    setError(null)
    try {
      const s = await api.adminResetSeason({ name: seasonName.trim(), initial_rating: seasonInitial })
      setSeasonName('')
      flash(`已开启新赛季「${s.name}」，全体活跃成员起点重置为 ${s.initial_rating}，旧赛季已归档`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '赛季重置失败')
    }
  }

  const handlePreviewContest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!mainFile) {
      setError('请先选择榜单文件')
      return
    }
    setError(null)
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', mainFile)
      fd.append('format', importFormat)
      if (contestSlug.trim()) fd.append('contest_id', contestSlug.trim())
      if (contestTitle.trim()) fd.append('title', contestTitle.trim())
      if (contestTime) fd.append('contest_time', new Date(contestTime).toISOString())
      fd.append('weight', contestWeight || '1.0')
      if (teamsFile) fd.append('teams_file', teamsFile)
      if (groupsFile) fd.append('groups_file', groupsFile)
      const res = await api.adminPreviewContest(fd)
      setPreview(res)
      flash(`解析成功：共 ${res.rows.length} 条成绩，请核对下方匹配结果后点击确认入库`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '解析失败')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmImport = async () => {
    if (!preview) return
    setError(null)
    setBusy(true)
    try {
      const created = await api.adminImportContest(preview.canonical)
      setPreview(null)
      setMainFile(null)
      setTeamsFile(null)
      setGroupsFile(null)
      setContestSlug('')
      setContestTitle('')
      flash(`比赛「${created.title}」已入库，Rating 正在后台全量回放重算（可继续其他操作）`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteContest = async (c: ContestSummary) => {
    if (!window.confirm(`确定删除比赛「${c.title}」吗？系统将自动全量重算本赛季剩余比赛的 Rating。`)) return
    setBusy(true)
    setError(null)
    try {
      await api.adminDeleteContest(c.id)
      flash(`已删除比赛「${c.title}」，所属赛季 Rating 已提交后台重算`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  const handleUploadMemberAvatar = async (member: AdminMember, file: File) => {
    setBusy(true)
    setError(null)
    try {
      const prepared = await prepareAvatarFile(file)
      await api.adminUploadUserAvatar(member.student_id, prepared)
      flash(`已更新 ${member.display_name}（${member.student_id}）的头像`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传头像失败')
    } finally {
      setBusy(false)
    }
  }

  const handleBatchSync = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await api.adminSyncExternal()
      flash(
        `同步完成：Codeforces 成功 ${res.codeforces?.ok ?? 0}/${res.codeforces?.total ?? 0}，AtCoder 成功 ${res.atcoder?.ok ?? 0}/${res.atcoder?.total ?? 0}`
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '同步失败')
    } finally {
      setBusy(false)
    }
  }

  const inputCls =
    'h-11 w-full rounded-2xl border border-black/12 bg-[#FAFAFC] px-4 text-base text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none'

  const handleFormatChange = (fmt: ImportFormatType) => {
    setImportFormat(fmt)
    if (fmt === 'award' && contestWeight === '1.0') {
      setContestWeight('0.8')
    } else if (fmt !== 'award' && contestWeight === '0.8') {
      setContestWeight('1.0')
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-[#1D1D1F] sm:text-4xl">超级管理员控制台</h1>
          <p className="mt-2 text-base text-[#6E6E73]">
            管理集训队学号账号、录入与回放比赛榜单、赛季重置与外部 Rating 同步
          </p>
        </div>
        <button
          onClick={handleBatchSync}
          disabled={busy}
          className="inline-flex h-11 items-center gap-2 rounded-full border border-black/10 bg-white px-5 text-base font-medium text-[#1D1D1F] shadow-xs transition-colors hover:bg-black/[0.03] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          批量同步全队 CF / AtCoder
        </button>
      </div>

      {hasActiveReplay && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#0071E3]/25 bg-[#0071E3]/[0.07] px-5 py-3.5 text-base text-[#0051A8]"
        >
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin" />
          <span>
            正在后台全量回放 Rating：
            <strong className="font-semibold">
              {replayingSeasons.map((s) => s.name).join('、')}
            </strong>
            （不阻塞操作，完成后自动刷新状态）
          </span>
        </div>
      )}
      {failedReplaySeasons.map((s) => (
        <div
          key={s.id}
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-base text-rose-700"
        >
          <span>
            赛季「{s.name}」后台重算失败{s.replay_error ? `：${s.replay_error}` : ''}
          </span>
          <button
            type="button"
            onClick={async () => {
              await api.adminRecalculateSeason(s.id)
              flash(`已重新提交赛季「${s.name}」后台全量回放任务`)
              await loadSeasons()
            }}
            className="rounded-full bg-rose-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-rose-700"
          >
            重试重算
          </button>
        </div>
      ))}
      {notice && (
        <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-base text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-base text-rose-700">
          {error}
        </div>
      )}

      {/* Apple Segmented Control */}
      <div className="flex rounded-full bg-black/[0.06] p-1 sm:inline-flex">
        {[
          { id: 'contests', short: '比赛管理', label: '比赛导入与管理' },
          { id: 'users', short: '队员账号', label: `队员账号 (${users.length})` },
          { id: 'seasons', short: '赛季管理', label: `赛季与重置 (${seasons.length})` },
          { id: 'honors', short: '荣誉管理', label: '荣誉管理' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as AdminTab)}
            className={`flex-1 rounded-full px-1 py-2 text-base font-medium whitespace-nowrap transition-all sm:flex-auto sm:px-5 ${
              tab === t.id
                ? 'bg-white text-[#1D1D1F] shadow-xs'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <span className="sm:hidden">{t.short}</span>
            <span className="hidden sm:inline">{t.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: CONTESTS */}
      {tab === 'contests' && (
        <div className="space-y-6">
          <form onSubmit={handlePreviewContest} className="apple-card space-y-5 p-7">
            <h2 className="text-xl font-semibold text-[#1D1D1F]">导入新比赛（自动转标准格式 + 全量回放）</h2>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">源文件格式</label>
                <select
                  value={importFormat}
                  onChange={(e) => handleFormatChange(e.target.value as ImportFormatType)}
                  className={inputCls}
                >
                  <option value="excel">ICPC 赛制 Excel / CSV（过题数 + 罚时）</option>
                  <option value="ioi">IOI 赛制榜单 Excel / CSV（按总分排名）</option>
                  <option value="award">按比赛奖项导入 Excel / CSV（金银铜 / 国省一二三等）</option>
                  <option value="domjudge">DOMjudge（scoreboard.json / results.tsv）</option>
                  <option value="canonical_json">唯一标准格式（.contest.json）</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">比赛唯一 ID (slug)</label>
                <input
                  type="text"
                  value={contestSlug}
                  onChange={(e) => setContestSlug(e.target.value)}
                  placeholder="如 2026-10-18-r1"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">比赛名称</label>
                <input
                  type="text"
                  value={contestTitle}
                  onChange={(e) => setContestTitle(e.target.value)}
                  placeholder="如 2026级新生训练赛 #1"
                  className={inputCls}
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">比赛时间（决定回放顺序）</label>
                <input
                  type="datetime-local"
                  value={contestTime}
                  onChange={(e) => setContestTime(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">权重 Weight</label>
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  max="5"
                  value={contestWeight}
                  onChange={(e) => { setContestWeight(e.target.value); setPreview(null) }}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">主榜单文件</label>
                <input
                  type="file"
                  onChange={(e) => setMainFile(e.target.files?.[0] || null)}
                  className="w-full pt-1.5 text-sm text-[#424245] file:mr-3 file:rounded-full file:border-0 file:bg-[#0071E3]/10 file:px-4 file:py-2 file:text-sm font-medium file:text-[#0071E3]"
                />
              </div>
            </div>

            {importFormat === 'domjudge' && (
              <div className="grid gap-4 rounded-2xl bg-[#F5F5F7] p-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[#424245]">
                    DOMjudge teams.json / teams.tsv（推荐上传以映射学号）
                  </label>
                  <input
                    type="file"
                    onChange={(e) => setTeamsFile(e.target.files?.[0] || null)}
                    className="w-full text-sm text-[#6E6E73]"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[#424245]">
                    DOMjudge groups.json（可选，自动标打星/Observer）
                  </label>
                  <input
                    type="file"
                    onChange={(e) => setGroupsFile(e.target.files?.[0] || null)}
                    className="w-full text-sm text-[#6E6E73]"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-6 text-base font-medium text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
            >
              <Upload className="h-4 w-4" />
              解析并预览匹配结果
            </button>
          </form>

          <ImportHelpGuide
            activeFormat={importFormat}
            onSelectFormat={handleFormatChange}
            users={users}
          />

          {preview && (
            <div className="apple-card space-y-4 border-2 border-[#0071E3]/30 p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xl font-semibold text-[#1D1D1F]">
                    导入预览：{preview.canonical.title} ({preview.canonical.contest_id})
                  </h3>
                  <p className="mt-1 text-sm text-[#6E6E73]">共 {preview.rows.length} 条记录 · 权重 {preview.canonical.weight}</p>
                </div>
                <button
                  onClick={handleConfirmImport}
                  disabled={busy || preview.unmatched_student_ids.length > 0}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-emerald-600 px-6 text-base font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  确认入库并全量重算
                </button>
              </div>

              {preview.warnings.map((w, idx) => (
                <div key={idx} className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  ⚠ {w}
                </div>
              ))}
              {preview.rows.some(nameMismatch) && (
                <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  原表姓名与系统姓名有出入，请核对黄色行。成绩将记入学号对应的账号。
                </p>
              )}

              <div className="max-h-96 overflow-y-auto rounded-2xl border border-black/[0.08]">
                <table className="min-w-full divide-y divide-black/[0.06] text-base">
                  <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                    <tr>
                      <th className="px-4 py-3 text-center">名次/档位</th>
                      <th className="px-4 py-3 text-left">学号</th>
                      <th className="px-4 py-3 text-left">原表姓名</th>
                      <th className="px-4 py-3 text-left">系统匹配状态</th>
                      {preview.canonical.scoring_mode === 'award' ? (
                        <th className="px-4 py-3 text-center">奖项</th>
                      ) : preview.canonical.scoring_mode === 'ioi' ? (
                        <>
                          <th className="px-4 py-3 text-right">总分</th>
                          <th className="px-4 py-3 text-right">耗时</th>
                        </>
                      ) : (
                        <>
                          <th className="px-4 py-3 text-right">过题</th>
                          <th className="px-4 py-3 text-right">罚时</th>
                        </>
                      )}
                      <th className="px-4 py-3 text-center">计分</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {preview.rows.map((r) => (
                      <tr key={r.student_id} className={!r.matched_user ? 'bg-rose-50' : nameMismatch(r) ? 'bg-amber-50' : ''}>
                        <td className="px-4 py-3 text-center font-mono">{r.rank}</td>
                        <td className="px-4 py-3 font-mono">{r.student_id}</td>
                        <td className="px-4 py-3">{r.raw_name || '-'}</td>
                        <td className="px-4 py-3">
                          {nameMismatch(r) ? (
                            <span className="font-medium text-amber-800">请核对 · {r.matched_display_name}</span>
                          ) : r.matched_user ? (
                            <span className="font-medium text-emerald-700">✓ {r.matched_display_name}</span>
                          ) : !studentIdPattern.test(r.student_id) ? (
                            <span className="font-semibold text-rose-600">学号须为 10 位数字</span>
                          ) : (
                            <span className="font-semibold text-rose-600">✗ 未建号（请先创建该学号）</span>
                          )}
                        </td>
                        {preview.canonical.scoring_mode === 'award' ? (
                          <td className="px-4 py-3 text-center font-semibold">{r.award || '-'}</td>
                        ) : preview.canonical.scoring_mode === 'ioi' ? (
                          <>
                            <td className="px-4 py-3 text-right font-mono">{r.score ?? r.solved}</td>
                            <td className="px-4 py-3 text-right font-mono">{r.penalty}</td>
                          </>
                        ) : (
                          <>
                            <td className="px-4 py-3 text-right font-mono">{r.solved}</td>
                            <td className="px-4 py-3 text-right font-mono">{r.penalty}</td>
                          </>
                        )}
                        <td className="px-4 py-3 text-center">{r.is_rated ? '是' : '否'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <AdminContestList
            seasons={seasons}
            busy={busy}
            onDelete={handleDeleteContest}
            onReplayQueued={() => void loadSeasons()}
          />
        </div>
      )}

      {/* TAB 2: USERS */}
      {tab === 'users' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <form onSubmit={handleCreateUser} className="apple-card space-y-4 p-6">
              <h2 className="text-xl font-semibold text-[#1D1D1F]">单个生成队员账号</h2>
              <p className="text-sm text-[#6E6E73]">学号为 10 位数字，开头的 0 会保留。</p>
              <fieldset disabled={busy} className="grid gap-3.5 sm:grid-cols-2">
                <input
                  required
                  inputMode="numeric"
                  aria-label="学号"
                  aria-invalid={!!sidError}
                  aria-describedby={sidError ? 'student-id-error' : undefined}
                  value={newSid}
                  onChange={(e) => setNewSid(e.target.value)}
                  placeholder="学号（10 位数字）"
                  className={inputCls}
                />
                <input
                  required
                  maxLength={128}
                  aria-label="姓名"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="姓名"
                  className={inputCls}
                />
                <input
                  maxLength={32}
                  aria-label="年级"
                  value={newGrade}
                  onChange={(e) => setNewGrade(e.target.value)}
                  placeholder="年级（如 2026级）"
                  className={inputCls}
                />
                <input
                  minLength={6}
                  maxLength={128}
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="初始密码（留空随机生成）"
                  className={inputCls}
                />
              </fieldset>
              {sidError && <p id="student-id-error" role="alert" className="text-sm text-rose-700">{sidError}</p>}
              <button
                type="submit"
                disabled={busy || !newSid || !!sidError || !newName.trim()}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-5 text-base font-medium text-white hover:bg-[#0077ED] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                生成账号
              </button>
            </form>

            <div className="apple-card space-y-4 p-6">
              <h2 className="text-xl font-semibold text-[#1D1D1F]">批量生成队员账号</h2>
              <p className="text-sm text-[#6E6E73]">每行依次填写 10 位学号、姓名、年级，可从 Excel 直接粘贴。</p>
              <textarea
                rows={4}
                aria-label="批量建号名单"
                disabled={busy}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={'2026010001,张三,2026级\n2026010002,李四,2026级'}
                className="block h-[102px] w-full rounded-2xl border border-black/12 bg-[#FAFAFC] p-3.5 font-mono text-base focus:border-[#0071E3] focus:bg-white focus:outline-none"
              />
              {skippedRows.length > 0 && (
                <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
                  <p className="font-medium">将跳过以下 {skippedRows.length} 行，已有账号保持不变</p>
                  <ul className="mt-1 max-h-32 overflow-y-auto">
                    {skippedRows.map((r) => (
                      <li key={r.row} className="break-all">第 {r.row} 行 · {r.data.student_id || '空学号'} · {r.reason}</li>
                    ))}
                  </ul>
                </div>
              )}
              {validRows.length > 500 && <p className="text-sm text-rose-700">每次最多创建 500 个账号，请分批提交。</p>}
              <button
                onClick={handleBatchCreate}
                disabled={busy || !validRows.length || validRows.length > 500}
                className="h-11 rounded-full bg-[#1D1D1F] px-5 text-base font-medium text-white hover:bg-black disabled:opacity-50"
              >
                {batch.length ? `生成 ${validRows.length} 个账号` : '批量生成并输出初始密码'}
              </button>
            </div>
          </div>

          {createdCredentials.length > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
              <div className="mb-2 text-base font-semibold text-emerald-900">
                本次新生成的账号密码（请及时复制分发给队员）：
              </div>
              <pre className="max-h-48 overflow-y-auto rounded-xl bg-white p-4 font-mono text-sm text-[#1D1D1F]">
                {createdCredentials.map((c) => `${c.student_id}\t${c.name}\t${c.password}`).join('\n')}
              </pre>
            </div>
          )}

          <MemberImportGuide />

          <MemberDirectory
            users={users}
            busy={busy}
            onToggleActive={handleToggleActive}
            onUpdateGrade={handleUpdateGrade}
            onUploadAvatar={handleUploadMemberAvatar}
            onResetPassword={handleResetPwd}
            onDelete={handleDeleteMember}
          />
        </div>
      )}

      {/* TAB 3: SEASONS */}
      {tab === 'seasons' && (
        <div className="space-y-6">
          <form onSubmit={handleResetSeason} className="apple-card space-y-4 p-7">
            <h2 className="text-xl font-semibold text-[#1D1D1F]">赛季重置（开启新赛季，全员分数重回 1400）</h2>
            <p className="text-base text-[#6E6E73]">
              旧赛季的比赛成绩、总榜与个人曲线会完整归档，可在前台下拉框随时切换回看。
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <input
                required
                value={seasonName}
                onChange={(e) => setSeasonName(e.target.value)}
                placeholder="新赛季名称，如 2027 春季选拔赛"
                className={`${inputCls} sm:col-span-2`}
              />
              <input
                type="number"
                value={seasonInitial}
                onChange={(e) => setSeasonInitial(Number(e.target.value))}
                className={inputCls}
              />
            </div>
            <button
              type="submit"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-amber-600 px-6 text-base font-semibold text-white hover:bg-amber-700"
            >
              <RotateCcw className="h-4 w-4" />
              执行赛季重置并启用新赛季
            </button>
          </form>

          <div className="apple-card overflow-hidden">
            <table className="min-w-full divide-y divide-black/[0.06] text-base">
              <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                <tr>
                  <th className="px-5 py-3.5 text-left">赛季名称</th>
                  <th className="px-5 py-3.5 text-left">算法 / 初始分</th>
                  <th className="px-5 py-3.5 text-right">比赛场次</th>
                  <th className="px-5 py-3.5 text-left">状态</th>
                  <th className="px-5 py-3.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {seasons.map((s) => (
                  <tr key={s.id} className="hover:bg-[#F5F5F7]/70">
                    <td className="px-5 py-4 font-semibold text-[#1D1D1F]">{s.name}</td>
                    <td className="px-5 py-4 font-mono text-base text-[#6E6E73]">
                      {s.algorithm} / {s.initial_rating}
                    </td>
                    <td className="px-5 py-4 text-right font-mono">{s.contests_count}</td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {s.is_current ? (
                          <span className="rounded-full bg-[#0071E3]/10 px-3 py-1 text-sm font-semibold text-[#0071E3]">
                            当前赛季
                          </span>
                        ) : (
                          <>
                            <span className="rounded-full bg-black/[0.05] px-3 py-1 text-sm text-[#6E6E73]">
                              已归档
                            </span>
                            {s.is_frozen && (
                              <span
                                title={s.frozen_at ? `定格于 ${new Date(s.frozen_at).toLocaleString('zh-CN')}` : undefined}
                                className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700"
                              >
                                已定格快照
                              </span>
                            )}
                          </>
                        )}
                        {(s.replay_status === 'queued' || s.replay_status === 'running') && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-[#0071E3]">
                            <RefreshCw className="h-3 w-3 animate-spin" />
                            {s.replay_status === 'running' ? '后台重算中' : '排队重算中'}
                          </span>
                        )}
                        {s.replay_status === 'failed' && (
                          <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                            重算失败
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-4 text-right space-x-2">
                      {!s.is_current && (
                        <>
                          <button
                            onClick={async () => {
                              try {
                                await api.adminActivateSeason(s.id)
                                flash(`已切换「${s.name}」为当前赛季`)
                                await loadAll()
                              } catch (e) {
                                showError(e instanceof Error ? e.message : '切换失败')
                              }
                            }}
                            className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[#0071E3] hover:bg-[#0071E3]/10"
                          >
                            设为当前
                          </button>
                          <button
                            disabled={s.replay_status === 'queued' || s.replay_status === 'running'}
                            onClick={async () => {
                              try {
                                await api.adminFreezeSeason(s.id)
                                flash(`已为「${s.name}」${s.is_frozen ? '刷新' : '生成'}定格榜单快照`)
                                await loadSeasons()
                              } catch (e) {
                                showError(e instanceof Error ? e.message : '定格失败')
                              }
                            }}
                            className="rounded-full px-3.5 py-1.5 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                          >
                            {s.is_frozen ? '刷新快照' : '定格快照'}
                          </button>
                        </>
                      )}
                      <button
                        disabled={s.replay_status === 'queued' || s.replay_status === 'running'}
                        onClick={async () => {
                          await api.adminRecalculateSeason(s.id)
                          flash(`已提交赛季「${s.name}」后台全量回放任务，重算中…`)
                          await loadSeasons()
                        }}
                        className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[#424245] hover:bg-black/[0.05] disabled:opacity-50"
                      >
                        {s.replay_status === 'queued' || s.replay_status === 'running'
                          ? '重算中…'
                          : '强制全量重算'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: HONORS */}
      {tab === 'honors' && (
        <AdminHonorsPanel users={users} onFlash={flash} onError={showError} />
      )}
    </div>
  )
}
