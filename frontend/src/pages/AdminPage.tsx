import React, { useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import {
  CheckCircle2,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  UserCheck,
  UserX,
} from 'lucide-react'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import type {
  ContestImportPreviewResponse,
  ContestSummary,
  SeasonOut,
  UserSummary,
} from '../types'

type AdminTab = 'contests' | 'users' | 'seasons'

export function AdminPage() {
  const { user, loading } = useAuth()
  const [tab, setTab] = useState<AdminTab>('contests')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [users, setUsers] = useState<UserSummary[]>([])
  const [seasons, setSeasons] = useState<SeasonOut[]>([])
  const [contests, setContests] = useState<ContestSummary[]>([])

  // Create user state
  const [newSid, setNewSid] = useState('')
  const [newName, setNewName] = useState('')
  const [newGrade, setNewGrade] = useState('2026级')
  const [newPwd, setNewPwd] = useState('')
  const [batchText, setBatchText] = useState('')
  const [createdCredentials, setCreatedCredentials] = useState<{ student_id: string; name: string; password: string }[]>([])

  // Season reset state
  const [seasonName, setSeasonName] = useState('')
  const [seasonInitial, setSeasonInitial] = useState(1400)

  // Contest import state
  const [importFormat, setImportFormat] = useState<'canonical_json' | 'domjudge' | 'excel'>('excel')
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
      const [u, s, c] = await Promise.all([api.adminListUsers(), api.listSeasons(), api.listContests()])
      setUsers(u)
      setSeasons(s)
      setContests(c)
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载管理数据失败')
    }
  }

  useEffect(() => {
    if (user?.role === 'admin') {
      void loadAll()
    }
  }, [user])

  if (loading) return <div className="p-12 text-center text-sm text-slate-400">加载中...</div>
  if (!user || user.role !== 'admin') return <Navigate to="/login" replace />

  const flash = (msg: string) => {
    setError(null)
    setNotice(msg)
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault()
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
    }
  }

  const handleBatchCreate = async () => {
    setError(null)
    const lines = batchText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    const parsed = lines.map((line) => {
      const parts = line.split(/[,\t，]+/).map((p) => p.trim())
      return {
        student_id: parts[0] || '',
        display_name: parts[1] || parts[0] || '',
        grade: parts[2] || undefined,
      }
    })
    if (parsed.length === 0) return
    try {
      const res = await api.adminBatchCreateUsers(parsed)
      setCreatedCredentials((prev) => [
        ...res.created.map((c) => ({
          student_id: c.user.student_id || '',
          name: c.user.display_name,
          password: c.initial_password,
        })),
        ...prev,
      ])
      setBatchText('')
      flash(`批量建号完成：成功 ${res.created.length} 个，跳过 ${res.skipped.length} 个`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '批量建号失败')
    }
  }

  const handleToggleActive = async (u: UserSummary) => {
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

  const handleResetPwd = async (studentId: string) => {
    setError(null)
    try {
      const res = await api.adminResetPassword(studentId)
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
      flash(`比赛「${created.title}」导入成功，已完成当前赛季全量 Elo-MMR 回放重算！`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteContest = async (c: ContestSummary) => {
    if (!window.confirm(`确定删除比赛「${c.title}」吗？系统将自动全量重算本赛季剩余比赛的 Rating。`)) return
    setError(null)
    try {
      await api.adminDeleteContest(c.id)
      flash(`已删除比赛「${c.title}」，当前赛季已重新回放结算`)
      await loadAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败')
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

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">超级管理员控制台</h1>
          <p className="text-sm text-slate-500">管理集训队学号账号、录入/回放比赛榜单、赛季重置与外部 Rating 同步</p>
        </div>
        <button
          onClick={handleBatchSync}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-xs hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          批量同步全队 CF / AtCoder
        </button>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      <div className="flex gap-2 border-b border-slate-200">
        {[
          { id: 'contests', label: '比赛导入与管理' },
          { id: 'users', label: `队员账号管理 (${users.length})` },
          { id: 'seasons', label: `赛季与重置 (${seasons.length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as AdminTab)}
            className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
              tab === t.id
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: CONTESTS */}
      {tab === 'contests' && (
        <div className="space-y-6">
          <form onSubmit={handlePreviewContest} className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
            <h2 className="text-base font-semibold text-slate-900">导入新比赛（自动转标准格式 + 全量回放）</h2>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">源文件格式</label>
                <select
                  value={importFormat}
                  onChange={(e) => setImportFormat(e.target.value as 'canonical_json' | 'domjudge' | 'excel')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="excel">Excel / CSV (.xlsx / .csv)</option>
                  <option value="domjudge">DOMjudge (scoreboard.json / results.tsv)</option>
                  <option value="canonical_json">唯一标准格式 (.contest.json)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">比赛唯一 ID (slug)</label>
                <input
                  type="text"
                  value={contestSlug}
                  onChange={(e) => setContestSlug(e.target.value)}
                  placeholder="如 2026-10-18-r1（可留空自动生成）"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">比赛名称</label>
                <input
                  type="text"
                  value={contestTitle}
                  onChange={(e) => setContestTitle(e.target.value)}
                  placeholder="如 2026级新生训练赛 #1"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">比赛时间（决定回放顺序）</label>
                <input
                  type="datetime-local"
                  value={contestTime}
                  onChange={(e) => setContestTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">权重 Weight</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="5"
                  value={contestWeight}
                  onChange={(e) => setContestWeight(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">主榜单文件</label>
                <input
                  type="file"
                  onChange={(e) => setMainFile(e.target.files?.[0] || null)}
                  className="w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-indigo-700"
                />
              </div>
            </div>

            {importFormat === 'domjudge' && (
              <div className="grid gap-4 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    DOMjudge teams.json / teams.tsv（推荐上传以映射学号）
                  </label>
                  <input
                    type="file"
                    onChange={(e) => setTeamsFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-slate-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">
                    DOMjudge groups.json（可选，自动标打星/Observer）
                  </label>
                  <input
                    type="file"
                    onChange={(e) => setGroupsFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-slate-600"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Upload className="h-4 w-4" />
              解析并预览匹配结果
            </button>
          </form>

          {preview && (
            <div className="rounded-xl border-2 border-indigo-200 bg-white p-6 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    导入预览：{preview.canonical.title} ({preview.canonical.contest_id})
                  </h3>
                  <p className="text-xs text-slate-500">共 {preview.rows.length} 条记录</p>
                </div>
                <button
                  onClick={handleConfirmImport}
                  disabled={busy || preview.unmatched_student_ids.length > 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  确认入库并全量重算
                </button>
              </div>

              {preview.warnings.map((w, idx) => (
                <div key={idx} className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  ⚠ {w}
                </div>
              ))}

              <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-center">名次</th>
                      <th className="px-3 py-2 text-left">学号</th>
                      <th className="px-3 py-2 text-left">原表姓名</th>
                      <th className="px-3 py-2 text-left">系统匹配状态</th>
                      <th className="px-3 py-2 text-right">过题</th>
                      <th className="px-3 py-2 text-right">罚时</th>
                      <th className="px-3 py-2 text-center">计分</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.rows.map((r) => (
                      <tr key={r.student_id} className={r.matched_user ? '' : 'bg-rose-50'}>
                        <td className="px-3 py-1.5 text-center font-mono">{r.rank}</td>
                        <td className="px-3 py-1.5 font-mono">{r.student_id}</td>
                        <td className="px-3 py-1.5">{r.raw_name || '-'}</td>
                        <td className="px-3 py-1.5">
                          {r.matched_user ? (
                            <span className="text-emerald-700">✓ {r.matched_display_name}</span>
                          ) : (
                            <span className="font-semibold text-rose-600">✗ 未建号（请先创建该学号）</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.solved}</td>
                        <td className="px-3 py-1.5 text-right font-mono">{r.penalty}</td>
                        <td className="px-3 py-1.5 text-center">{r.is_rated ? '是' : '否'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Existing contests list */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-200 px-5 py-3.5 font-semibold text-slate-900">
              当前赛季已录入比赛（删除后自动全量回放）
            </div>
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 text-left">比赛</th>
                  <th className="px-4 py-2.5 text-left">时间</th>
                  <th className="px-4 py-2.5 text-right">人数</th>
                  <th className="px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contests.map((c) => (
                  <tr key={c.id}>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{c.title}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">
                      {new Date(c.contest_time).toLocaleString('zh-CN')}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">{c.participants_count}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() => handleDeleteContest(c)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        删除并重算
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: USERS */}
      {tab === 'users' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <form onSubmit={handleCreateUser} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <h2 className="text-base font-semibold text-slate-900">单个生成队员账号</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  required
                  value={newSid}
                  onChange={(e) => setNewSid(e.target.value)}
                  placeholder="学号（唯一 ID，如 202601001）"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="姓名"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  value={newGrade}
                  onChange={(e) => setNewGrade(e.target.value)}
                  placeholder="年级（如 2026级）"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="初始密码（留空自动随机生成）"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <Plus className="h-4 w-4" />
                生成账号
              </button>
            </form>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
              <h2 className="text-base font-semibold text-slate-900">批量生成账号（每行：学号,姓名,年级）</h2>
              <textarea
                rows={4}
                value={batchText}
                onChange={(e) => setBatchText(e.target.value)}
                placeholder={'202601001,张三,2026级\n202601002,李四,2026级'}
                className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs"
              />
              <button
                onClick={handleBatchCreate}
                className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
              >
                批量生成并输出初始密码
              </button>
            </div>
          </div>

          {createdCredentials.length > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="mb-2 text-sm font-semibold text-emerald-900">
                本次新生成的账号密码（请及时复制分发给队员，刷新页面后不再显示明文）：
              </div>
              <pre className="max-h-40 overflow-y-auto rounded bg-white p-3 font-mono text-xs text-slate-800">
                {createdCredentials.map((c) => `${c.student_id}\t${c.name}\t${c.password}`).join('\n')}
              </pre>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-left">学号</th>
                  <th className="px-4 py-3 text-left">姓名</th>
                  <th className="px-4 py-3 text-left">年级</th>
                  <th className="px-4 py-3 text-left">状态</th>
                  <th className="px-4 py-3 text-left">CF / AtCoder</th>
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className={u.is_active ? '' : 'bg-slate-50/70 text-slate-400'}>
                    <td className="px-4 py-2.5 font-mono text-xs">{u.student_id}</td>
                    <td className="px-4 py-2.5 font-medium">{u.display_name}</td>
                    <td className="px-4 py-2.5">{u.grade || '-'}</td>
                    <td className="px-4 py-2.5">
                      {u.is_active ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                          活跃
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                          不活跃（榜上隐藏）
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      {u.cf_handle || '-'} / {u.atcoder_handle || '-'}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-2">
                      <button
                        onClick={() => handleToggleActive(u)}
                        className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
                      >
                        {u.is_active ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                        {u.is_active ? '设为不活跃' : '恢复活跃'}
                      </button>
                      {u.student_id && (
                        <button
                          onClick={() => handleResetPwd(u.student_id!)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          重置密码
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SEASONS */}
      {tab === 'seasons' && (
        <div className="space-y-6">
          <form onSubmit={handleResetSeason} className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
            <h2 className="text-base font-semibold text-slate-900">赛季重置（开启新赛季，全员分数重回 1400）</h2>
            <p className="text-xs text-slate-500">
              旧赛季的比赛成绩、总榜与个人曲线会完整归档，可在前台下拉框随时切换回看。
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <input
                required
                value={seasonName}
                onChange={(e) => setSeasonName(e.target.value)}
                placeholder="新赛季名称，如 2027 春季选拔赛"
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
              />
              <input
                type="number"
                value={seasonInitial}
                onChange={(e) => setSeasonInitial(Number(e.target.value))}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
            >
              <RotateCcw className="h-4 w-4" />
              执行赛季重置并启用新赛季
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 text-left">赛季名称</th>
                  <th className="px-4 py-3 text-left">算法 / 初始分</th>
                  <th className="px-4 py-3 text-right">比赛场次</th>
                  <th className="px-4 py-3 text-left">状态</th>
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {seasons.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">{s.name}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {s.algorithm} / {s.initial_rating}
                    </td>
                    <td className="px-4 py-3 text-right font-mono">{s.contests_count}</td>
                    <td className="px-4 py-3">
                      {s.is_current ? (
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                          当前赛季
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">已归档</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2">
                      {!s.is_current && (
                        <button
                          onClick={async () => {
                            await api.adminActivateSeason(s.id)
                            flash(`已切换「${s.name}」为当前赛季`)
                            await loadAll()
                          }}
                          className="rounded px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
                        >
                          设为当前
                        </button>
                      )}
                      <button
                        onClick={async () => {
                          const r = await api.adminRecalculateSeason(s.id)
                          flash(`赛季「${s.name}」全量回放完成，重写 ${r.recalculated_records} 条历史记录`)
                        }}
                        className="rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                      >
                        强制全量重算
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
