import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import {
  BookOpen,
  CheckCircle2,
  Plus,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react'
import { api } from '../api/client'
import type { ImportFormatType } from '../components/ImportHelpGuide'
import { AdminContestList } from '../components/AdminContestList'
import { AdminSheetsPanel } from "../components/AdminSheetsPanel"
import { AdminDocsPanel, type AdminDocSection } from '../components/AdminDocsPanel'
import { AdminHonorsPanel } from '../components/AdminHonorsPanel'
import { AdminLogsPanel } from '../components/AdminLogsPanel'
import { AdminOfflineContestsPanel } from '../components/AdminOfflineContestsPanel'
import { AdminPracticePanel } from '../components/AdminPracticePanel'
import { MemberDirectory } from '../components/MemberDirectory'
import { useAuth } from '../context/AuthContext'
import { prepareAvatarFile } from '../utils/avatar'
import { beijingInputToIso, isoToBeijingInput } from '../utils/practiceRating'
import type {
  AdminMember,
  ContestImportPreviewResponse,
  ContestSummary,
  PreviewStandingRow,
  SeasonOut,
} from '../types'

type AdminTab = 'contests' | 'users' | 'seasons' | 'sheets' | 'practice' | 'honors' | 'logs' | 'docs'
const studentIdPattern = /^[0-9]{10}$/

function nameMismatch(row: PreviewStandingRow, boundDisplayName?: string | null) {
  const name = row.raw_name?.trim().replace(/^\*\s*/, '')
  const target = boundDisplayName ?? row.matched_display_name
  return !!target && !!name && name !== target
}

export function AdminPage() {
  const { user, loading } = useAuth()
  const [tab, setTab] = useState<AdminTab>(()=>new URLSearchParams(window.location.search).get('tab')==='sheets'?'sheets':'contests')
  const [docSection, setDocSection] = useState<AdminDocSection>('contests')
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
  const [seasonStartTime, setSeasonStartTime] = useState(() => new Date().toISOString().slice(0, 16))

  // Contest import state
  const [importFormat, setImportFormat] = useState<ImportFormatType>('excel')
  const [contestSlug, setContestSlug] = useState('')
  const [contestTitle, setContestTitle] = useState('')
  const [contestTime, setContestTime] = useState(() => new Date().toISOString().slice(0, 16))
  const [contestWeight, setContestWeight] = useState('1.0')
  const [contestIsRated, setContestIsRated] = useState(true)
  const [contestIsRatedTouched, setContestIsRatedTouched] = useState(false)
  const [mainFile, setMainFile] = useState<File | null>(null)
  const [teamsFile, setTeamsFile] = useState<File | null>(null)
  const [groupsFile, setGroupsFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ContestImportPreviewResponse | null>(null)
  const [previewBindings, setPreviewBindings] = useState<Record<string, string | null>>({})
  const [contestListRefreshKey, setContestListRefreshKey] = useState(0)
  const [busy, setBusy] = useState(false)

  const loadAll = async () => {
    try {
      const [u, s] = await Promise.all([api.adminListUsers(), api.listSeasons()])
      setUsers(u)
      setSeasons(s)
      setContestListRefreshKey((k) => k + 1)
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

  const openDocs = useCallback((section: AdminDocSection) => {
    setDocSection(section)
    setTab('docs')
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
      const s = await api.adminResetSeason({
        name: seasonName.trim(),
        initial_rating: seasonInitial,
        start_at: beijingInputToIso(seasonStartTime) ?? undefined,
      })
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
      if (importFormat !== 'canonical_json' || contestIsRatedTouched || !contestIsRated) {
        fd.append('is_rated', contestIsRated ? 'true' : 'false')
      }
      if (teamsFile) fd.append('teams_file', teamsFile)
      if (groupsFile) fd.append('groups_file', groupsFile)
      const res = await api.adminPreviewContest(fd)
      setPreview(res)
      const initialBindings: Record<string, string | null> = {}
      for (const r of res.rows) {
        const sid = r.matched_student_id ?? (r.matched_user ? r.student_id : null)
        initialBindings[r.row_key] = sid || null
      }
      setPreviewBindings(initialBindings)
      const matchedCount = res.rows.filter((r) => Boolean(initialBindings[r.row_key])).length
      const ambiguousCount = res.rows.filter((r) => r.match_status === 'ambiguous_name').length
      const unmatchedCount = res.rows.length - matchedCount - ambiguousCount
      flash(
        `解析成功：共 ${res.rows.length} 条原始成绩（已自动匹配 ${matchedCount} 人` +
          (ambiguousCount > 0 ? `，重名待确认 ${ambiguousCount} 人` : '') +
          (unmatchedCount > 0 ? `，未匹配 ${unmatchedCount} 人将保留原表` : '') +
          '），请核对后点击确认入库'
      )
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
      const created = await api.adminImportContest({
        ...preview.canonical,
        row_bindings: previewBindings,
      })
      setPreview(null)
      setPreviewBindings({})
      setMainFile(null)
      setTeamsFile(null)
      setGroupsFile(null)
      setContestSlug('')
      setContestTitle('')
      setContestIsRated(true)
      setContestIsRatedTouched(false)
      flash(
        created.is_rated
          ? `比赛「${created.title}」已入库（匹配 ${created.participants_count} 人，完整原表已存档），Rating 正在后台全量回放重算`
          : `比赛「${created.title}」已入库（Unrated 不计分，匹配 ${created.participants_count} 人，完整原表已存档）`
      )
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
        `同步完成：Codeforces 成功 ${res.codeforces?.ok ?? 0}/${res.codeforces?.total ?? 0}，AtCoder 成功 ${res.atcoder?.ok ?? 0}/${res.atcoder?.total ?? 0}，牛客 成功 ${res.nowcoder?.ok ?? 0}/${res.nowcoder?.total ?? 0}，USSTOJ 成功 ${res.hydro?.ok ?? 0}/${res.hydro?.total ?? 0}，已自动重算 ${res.practice_recalculated_users} 人训练分`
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
          一键同步外部账号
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
      <div className="flex flex-wrap rounded-full bg-black/[0.06] p-1 sm:inline-flex">
        {[
          { id: 'contests', short: '比赛', label: '比赛导入与管理' },
          { id: 'users', short: '队员', label: `队员账号 (${users.length})` },
          { id: 'seasons', short: '赛季', label: `赛季与重置 (${seasons.length})` },
          { id:'sheets', short:'题单', label:'题单管理' },
          { id: 'practice', short: '练习分', label: '练习分规则' },
          { id: 'honors', short: '荣誉', label: '荣誉管理' },
          { id: 'logs', short: '日志', label: '系统日志' },
          { id: 'docs', short: '文档', label: '文档' },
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold text-[#1D1D1F]">导入新比赛（自动转标准格式 + 全量回放）</h2>
              <button
                type="button"
                onClick={() => openDocs('contests')}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3]/[0.08] px-3.5 py-1.5 text-sm font-medium text-[#0071E3] hover:bg-[#0071E3]/15"
              >
                <BookOpen className="h-4 w-4" />
                查看比赛导入文档
              </button>
            </div>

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

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">计分模式</label>
                <select
                  aria-label="计分模式"
                  value={contestIsRated ? 'rated' : 'unrated'}
                  onChange={(e) => {
                    setContestIsRated(e.target.value === 'rated')
                    setContestIsRatedTouched(true)
                    setPreview(null)
                  }}
                  className={inputCls}
                >
                  <option value="rated">计分比赛（Rated）</option>
                  <option value="unrated">不计分比赛（Unrated）</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">
                  权重 Weight{!contestIsRated && '（不计分不生效）'}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.1"
                  max="5"
                  disabled={!contestIsRated}
                  value={contestWeight}
                  onChange={(e) => { setContestWeight(e.target.value); setPreview(null) }}
                  className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-50`}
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

          {preview && (() => {
            const userBySid = new Map(users.map((u) => [u.student_id, u]))
            const usedSidsByKey = new Map<string, string>()
            for (const [rk, sid] of Object.entries(previewBindings)) {
              if (sid) usedSidsByKey.set(sid, rk)
            }
            const boundCount = preview.rows.filter((r) => Boolean(previewBindings[r.row_key])).length
            const ambiguousLeft = preview.rows.filter(
              (r) => r.match_status === 'ambiguous_name' && !previewBindings[r.row_key]
            ).length
            const inactiveBound = preview.rows
              .map((r) => {
                const sid = previewBindings[r.row_key]
                if (!sid) return null
                const u = userBySid.get(sid)
                if (u) return u.is_active ? null : u
                return r.user_is_active === false
                  ? { student_id: sid, display_name: r.matched_display_name || sid, is_active: false }
                  : null
              })
              .filter((x): x is { student_id: string; display_name: string; is_active: boolean } => x !== null)

            return (
            <div className="apple-card space-y-4 border-2 border-[#0071E3]/30 p-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xl font-semibold text-[#1D1D1F]">
                      导入预览：{preview.canonical.title} ({preview.canonical.contest_id})
                    </h3>
                    {preview.canonical.is_rated ? (
                      <span className="rounded-full bg-[#0071E3]/10 px-3 py-0.5 text-xs font-semibold text-[#0071E3]">
                        Rated · 权重 {preview.canonical.weight}
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-200/80 px-3 py-0.5 text-xs font-semibold text-[#424245]">
                        Unrated · 不计分
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-[#6E6E73]">
                    原始榜单 {preview.rows.length} 人 · 本次将纳入{' '}
                    <strong className="text-[#1D1D1F]">{boundCount}</strong> 人
                    {ambiguousLeft > 0 && ` · 重名待选 ${ambiguousLeft} 人`}
                    {preview.rows.length - boundCount > 0 &&
                      ` · 未绑定 ${preview.rows.length - boundCount} 人（将保留在原表中，日后可在比赛名单里对应或补录）`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border border-black/10 bg-[#FAFAFC] px-4 text-sm font-medium text-[#1D1D1F]">
                    <input
                      type="checkbox"
                      checked={!preview.canonical.is_rated}
                      onChange={(e) => {
                        const nextRated = !e.target.checked
                        setPreview((prev) =>
                          prev
                            ? { ...prev, canonical: { ...prev.canonical, is_rated: nextRated } }
                            : prev
                        )
                      }}
                      className="h-4 w-4 accent-[#0071E3]"
                    />
                    设为 Unrated（不计分）
                  </label>
                  <button
                    onClick={handleConfirmImport}
                    disabled={busy || preview.rows.length === 0}
                    className="inline-flex h-11 items-center gap-2 rounded-full bg-emerald-600 px-6 text-base font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {preview.canonical.is_rated ? '确认入库并全量重算' : '确认入库（不计分）'}
                  </button>
                </div>
              </div>

              {inactiveBound.length > 0 && (
                <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  ⚠ <strong>不活跃队员提醒：</strong>当前有 {inactiveBound.length} 名「不活跃」队员将被纳入本场（
                  {inactiveBound
                    .slice(0, 5)
                    .map((u) => `${u.display_name} ${u.student_id}`)
                    .join('、')}
                  {inactiveBound.length > 5 ? ' 等' : ''}
                  ）。如不需要纳入，可在下表下拉框切为「暂不绑定」，或在入库后到「参赛名单」中取消勾选。
                </div>
              )}
              {ambiguousLeft > 0 && (
                <div role="alert" className="rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900">
                  ⚠ <strong>重名冲突提醒：</strong>有 {ambiguousLeft} 行因系统内存在同名队员未自动匹配，请在下方下拉框直接选择对应队员，或先入库后在对应比赛的「参赛名单」中手动对应。
                </div>
              )}
              {preview.warnings.map((w, idx) => (
                <div key={idx} className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
                  ⚠ {w}
                </div>
              ))}
              {preview.rows.some((r) => {
                const sid = previewBindings[r.row_key]
                const u = sid ? userBySid.get(sid) : null
                return nameMismatch(r, u?.display_name)
              }) && (
                <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  原表姓名与绑定队员姓名有出入，请核对黄色行。成绩将记入所对应队员账号。
                </p>
              )}

              <div className="max-h-[440px] overflow-y-auto rounded-2xl border border-black/[0.08]">
                <table className="min-w-full divide-y divide-black/[0.06] text-sm">
                  <thead className="sticky top-0 bg-[#FAFAFC] text-xs font-semibold text-[#6E6E73]">
                    <tr>
                      <th className="px-3.5 py-3 text-center">名次</th>
                      <th className="px-3.5 py-3 text-left">原表学号 / 姓名</th>
                      <th className="px-3.5 py-3 text-left">系统匹配 / 手动对应队员</th>
                      {preview.canonical.scoring_mode === 'award' ? (
                        <th className="px-3.5 py-3 text-center">奖项</th>
                      ) : preview.canonical.scoring_mode === 'ioi' ? (
                        <>
                          <th className="px-3.5 py-3 text-right">总分</th>
                          <th className="px-3.5 py-3 text-right">耗时</th>
                        </>
                      ) : (
                        <>
                          <th className="px-3.5 py-3 text-right">过题</th>
                          <th className="px-3.5 py-3 text-right">罚时</th>
                        </>
                      )}
                      <th className="px-3.5 py-3 text-center">计分</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {preview.rows.map((r) => {
                      const boundSid = previewBindings[r.row_key] ?? ''
                      const boundUser = boundSid ? userBySid.get(boundSid) : undefined
                      const isInactive = boundUser ? !boundUser.is_active : Boolean(boundSid && r.user_is_active === false)
                      const isAmbiguous = r.match_status === 'ambiguous_name' && !boundSid
                      const mismatch = boundSid ? nameMismatch(r, boundUser?.display_name) : false
                      const candIds = new Set((r.candidates ?? []).map((c) => c.student_id))

                      return (
                      <tr
                        key={r.row_key}
                        className={
                          isAmbiguous
                            ? 'bg-violet-50/60'
                            : isInactive
                              ? 'bg-amber-50/70'
                              : !boundSid
                                ? 'bg-slate-50/80 text-[#6E6E73]'
                                : mismatch
                                  ? 'bg-amber-50/50'
                                  : ''
                        }
                      >
                        <td className="px-3.5 py-2.5 text-center font-mono">{r.rank}</td>
                        <td className="px-3.5 py-2.5">
                          <div className="font-medium text-[#1D1D1F]">{r.raw_name || '-'}</div>
                          <div className="font-mono text-xs text-[#86868B]">
                            {r.student_id || '（无学号）'}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex flex-col gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isAmbiguous ? (
                                <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-800">
                                  重名待选（{r.candidates?.length ?? 0} 位同名）
                                </span>
                              ) : boundSid ? (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                                  {r.match_status === 'matched_name' && boundSid === r.matched_student_id
                                    ? '按姓名自动匹配'
                                    : r.match_status === 'matched_id' && boundSid === r.matched_student_id
                                      ? '按学号匹配'
                                      : '手动指定'}
                                </span>
                              ) : (
                                <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-xs font-medium text-slate-600">
                                  暂未绑定（保留原表）
                                </span>
                              )}
                              {isInactive && (
                                <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">
                                  不活跃队员
                                </span>
                              )}
                            </div>
                            <select
                              aria-label={`对应队员 ${r.raw_name || r.student_id || r.row_key}`}
                              value={boundSid}
                              onChange={(e) => {
                                const val = e.target.value || null
                                setPreviewBindings((prev) => ({ ...prev, [r.row_key]: val }))
                              }}
                              className="h-9 max-w-[290px] rounded-xl border border-black/12 bg-white px-2.5 text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none"
                            >
                              <option value="">暂不绑定（保留原表，日后可补录）</option>
                              {(r.candidates?.length ?? 0) > 0 && (
                                <optgroup label="同名候选队员">
                                  {(r.candidates ?? []).map((c) => {
                                    const takenBy = usedSidsByKey.get(c.student_id)
                                    const taken = Boolean(takenBy && takenBy !== r.row_key)
                                    return (
                                      <option key={c.student_id} value={c.student_id} disabled={taken}>
                                        {c.display_name} · {c.student_id}
                                        {c.grade ? ` · ${c.grade}` : ''}
                                        {!c.is_active ? ' [不活跃]' : ''}
                                        {taken ? ' (已选)' : ''}
                                      </option>
                                    )
                                  })}
                                </optgroup>
                              )}
                              <optgroup label={(r.candidates?.length ?? 0) > 0 ? '其他全部队员' : '选择系统队员'}>
                                {users
                                  .filter((u) => !candIds.has(u.student_id))
                                  .map((u) => {
                                    const takenBy = usedSidsByKey.get(u.student_id)
                                    const taken = Boolean(takenBy && takenBy !== r.row_key)
                                    return (
                                      <option key={u.student_id} value={u.student_id} disabled={taken}>
                                        {u.display_name} · {u.student_id}
                                        {u.grade ? ` · ${u.grade}` : ''}
                                        {!u.is_active ? ' [不活跃]' : ''}
                                        {taken ? ' (已选)' : ''}
                                      </option>
                                    )
                                  })}
                              </optgroup>
                            </select>
                          </div>
                        </td>
                        {preview.canonical.scoring_mode === 'award' ? (
                          <td className="px-3.5 py-2.5 text-center font-semibold">{r.award || '-'}</td>
                        ) : preview.canonical.scoring_mode === 'ioi' ? (
                          <>
                            <td className="px-3.5 py-2.5 text-right font-mono">{r.score ?? r.solved}</td>
                            <td className="px-3.5 py-2.5 text-right font-mono">{r.penalty}</td>
                          </>
                        ) : (
                          <>
                            <td className="px-3.5 py-2.5 text-right font-mono">{r.solved}</td>
                            <td className="px-3.5 py-2.5 text-right font-mono">{r.penalty}</td>
                          </>
                        )}
                        <td className="px-3.5 py-2.5 text-center">{r.is_rated ? '是' : '否'}</td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            )
          })()}

          <AdminOfflineContestsPanel onFlash={flash} onError={showError} />

          <AdminContestList
            seasons={seasons}
            users={users}
            busy={busy}
            refreshKey={contestListRefreshKey}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-semibold text-[#1D1D1F]">批量生成队员账号</h2>
                <button
                  type="button"
                  onClick={() => openDocs('members')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3]/[0.08] px-3 py-1 text-xs font-medium text-[#0071E3] hover:bg-[#0071E3]/15"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  查看建号文档
                </button>
              </div>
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

          <MemberDirectory
            users={users}
            busy={busy}
            onToggleActive={handleToggleActive}
            onUpdateGrade={handleUpdateGrade}
            onHandles={async (u,values)=>{
              await api.adminUpdateUser(u.student_id,values)
              await loadAll()
              flash('外部账号已更新')
            }}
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
            <div className="grid gap-4 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-medium text-[#6E6E73]">新赛季名称</label>
                <input
                  required
                  value={seasonName}
                  onChange={(e) => setSeasonName(e.target.value)}
                  placeholder="新赛季名称，如 2027 春季选拔赛"
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#6E6E73]">初始竞赛分</label>
                <input
                  type="number"
                  value={seasonInitial}
                  onChange={(e) => setSeasonInitial(Number(e.target.value))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#6E6E73]">
                  赛季开始时间（练习分起点）
                </label>
                <input
                  type="datetime-local"
                  value={seasonStartTime}
                  onChange={(e) => setSeasonStartTime(e.target.value)}
                  className={inputCls}
                />
              </div>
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
                  <th className="px-5 py-3.5 text-left">起止时间</th>
                  <th className="px-5 py-3.5 text-left">算法 / 初始分</th>
                  <th className="px-5 py-3.5 text-right">比赛场次</th>
                  <th className="px-5 py-3.5 text-left">状态</th>
                  <th className="px-5 py-3.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {seasons.map((s) => {
                  const startDisplay = s.start_at
                    ? isoToBeijingInput(s.start_at).replace('T', ' ')
                    : new Date(s.created_at).toLocaleDateString('zh-CN')
                  const endDisplay =
                    s.is_current && !s.end_at
                      ? '进行中（无结束时间）'
                      : s.end_at
                        ? isoToBeijingInput(s.end_at).replace('T', ' ')
                        : s.frozen_at
                          ? `定格于 ${new Date(s.frozen_at).toLocaleDateString('zh-CN')}`
                          : '已归档'
                  return (
                  <tr key={s.id} className="hover:bg-[#F5F5F7]/70">
                    <td className="px-5 py-4 font-semibold text-[#1D1D1F]">{s.name}</td>
                    <td className="px-5 py-4 font-mono text-xs text-[#6E6E73]">
                      <div>起：{startDisplay}</div>
                      <div className="mt-0.5 text-[#86868B]">止：{endDisplay}</div>
                    </td>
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
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3.5: PRACTICE RATING RULES */}
      {(tab === 'sheets' || (tab === 'docs' && docSection === 'sheets')) && (
        <div hidden={tab !== 'sheets'}><AdminSheetsPanel onOpenDocs={openDocs} /></div>
      )}
      {tab === 'practice' && (
        <AdminPracticePanel
          seasons={seasons}
          onFlash={flash}
          onError={showError}
          onReloadSeasons={loadSeasons}
        />
      )}

      {/* TAB 4: HONORS */}
      {tab === 'honors' && (
        <AdminHonorsPanel
          users={users}
          onFlash={flash}
          onError={showError}
          onOpenDocs={() => openDocs('honors')}
        />
      )}

      {/* TAB 4.5: SYSTEM LOGS */}
      {tab === 'logs' && <AdminLogsPanel onError={showError} />}

      {/* TAB 5: DOCS */}
      {tab === 'docs' && (
        <AdminDocsPanel
          section={docSection}
          onSelectSection={setDocSection}
          activeImportFormat={importFormat}
          onSelectImportFormat={handleFormatChange}
          users={users}
        />
      )}
    </div>
  )
}
