import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  CheckCircle2,
  Crown,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { api } from '../api/client'
import type {
  AdminHonorAwardCreate,
  AdminHonorImportPreviewResponse,
  AdminMember,
  HonorCategory,
  HonorContestOut,
  HonorDivision,
  HonorPodium,
  HonorsResponse,
} from '../types'
import {
  getAwardBadgeClass,
  getCategoryTag,
  HONOR_PODIUM_OPTIONS,
  LANQIAO_DIVISIONS,
} from '../utils/honors'

interface AdminHonorsPanelProps {
  users: AdminMember[]
  onFlash: (msg: string) => void
  onError: (msg: string) => void
  onOpenDocs?: () => void
}

type PresetKey =
  | 'xcpc_regional'
  | 'xcpc_invitational'
  | 'xcpc_city'
  | 'gplt_national'
  | 'lanqiao_national'
  | 'lanqiao_provincial'

const PRESETS: Record<
  PresetKey,
  { label: string; category: HonorCategory; subtype: string; defaultAward: string }
> = {
  xcpc_regional: { label: 'XCPC 区域赛', category: 'xcpc', subtype: 'regional', defaultAward: 'gold' },
  xcpc_invitational: { label: 'XCPC 邀请赛', category: 'xcpc', subtype: 'invitational', defaultAward: 'gold' },
  xcpc_city: { label: 'XCPC 市赛', category: 'xcpc', subtype: 'city', defaultAward: 'gold' },
  gplt_national: { label: '天梯赛 GPLT（个人国奖）', category: 'gplt', subtype: 'national', defaultAward: 'nat1' },
  lanqiao_national: { label: '蓝桥杯 · 国赛', category: 'lanqiao', subtype: 'national', defaultAward: 'nat1' },
  lanqiao_provincial: { label: '蓝桥杯 · 省赛', category: 'lanqiao', subtype: 'provincial', defaultAward: 'prov1' },
}

function awardOptionsForPreset(preset: PresetKey): { value: string; label: string }[] {
  if (preset.startsWith('xcpc_')) {
    return [
      { value: 'gold', label: '金奖' },
      { value: 'silver', label: '银奖' },
      { value: 'bronze', label: '铜奖' },
    ]
  }
  if (preset === 'gplt_national' || preset === 'lanqiao_national') {
    return [
      { value: 'nat1', label: '国一' },
      { value: 'nat2', label: '国二' },
      { value: 'nat3', label: '国三' },
    ]
  }
  return [
    { value: 'prov1', label: '省一' },
    { value: 'prov2', label: '省二' },
    { value: 'prov3', label: '省三' },
  ]
}

function parseStrictInt(raw: string, label: string, min: number): number {
  const trimmed = raw.trim()
  if (!/^[0-9]+$/.test(trimmed)) {
    throw new Error(`${label}必须为非负整数`)
  }
  const n = Number.parseInt(trimmed, 10)
  if (!Number.isSafeInteger(n) || n < min) {
    throw new Error(`${label}必须 ≥ ${min}`)
  }
  return n
}

export function AdminHonorsPanel({ users, onFlash, onError, onOpenDocs }: AdminHonorsPanelProps) {
  const [mode, setMode] = useState<'manual' | 'csv'>('manual')
  const [busy, setBusy] = useState(false)
  const [honorsData, setHonorsData] = useState<HonorsResponse | null>(null)
  const [listLoading, setListLoading] = useState(false)
  const [listFilterCat, setListFilterCat] = useState<string>('')
  const [listSearch, setListSearch] = useState('')

  // Manual entry form state
  const [preset, setPreset] = useState<PresetKey>('xcpc_regional')
  const [selectedExistingContestId, setSelectedExistingContestId] = useState<string>('')
  const [title, setTitle] = useState('')
  const [contestMonth, setContestMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [awardLevel, setAwardLevel] = useState('gold')

  // XCPC fields
  const [teamName, setTeamName] = useState('')
  const [podiumTitle, setPodiumTitle] = useState<'' | HonorPodium>('')
  const [solvedCount, setSolvedCount] = useState('')
  const [totalProblems, setTotalProblems] = useState('')
  const [overallRank, setOverallRank] = useState('')
  const [totalTeams, setTotalTeams] = useState('')
  const [officialRank, setOfficialRank] = useState('')
  const [officialTeams, setOfficialTeams] = useState('')

  // GPLT fields
  const [cutoffNat1, setCutoffNat1] = useState('')
  const [cutoffNat2, setCutoffNat2] = useState('')
  const [cutoffNat3, setCutoffNat3] = useState('')
  const [score, setScore] = useState('')

  // Lanqiao fields
  const [division, setDivision] = useState<HonorDivision>('C/C++ A组')

  // Member picker state
  const [selectedMembers, setSelectedMembers] = useState<string[]>([])
  const [memberQuery, setMemberQuery] = useState('')

  // CSV import state
  const [csvCategory, setCsvCategory] = useState<HonorCategory>('xcpc')
  const [csvText, setCsvText] = useState('')
  const [csvFile, setCsvFile] = useState<File | null>(null)
  const [csvPreview, setCsvPreview] = useState<AdminHonorImportPreviewResponse | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Inline contest edit state
  const [editingContestId, setEditingContestId] = useState<number | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editMonth, setEditMonth] = useState('')
  const [editCut1, setEditCut1] = useState('')
  const [editCut2, setEditCut2] = useState('')
  const [editCut3, setEditCut3] = useState('')

  const loadHonors = useCallback(async () => {
    setListLoading(true)
    try {
      const res = await api.getHonors()
      setHonorsData(res)
    } catch (e) {
      onError(e instanceof Error ? e.message : '加载荣誉列表失败')
    } finally {
      setListLoading(false)
    }
  }, [onError])

  useEffect(() => {
    void loadHonors()
  }, [loadHonors])

  const activePreset = PRESETS[preset]
  const maxMembers = activePreset.category === 'xcpc' ? 3 : 1

  const handlePresetChange = (next: PresetKey) => {
    setPreset(next)
    setSelectedExistingContestId('')
    setAwardLevel(PRESETS[next].defaultAward)
    setPodiumTitle('')
    if (PRESETS[next].category !== 'xcpc' && selectedMembers.length > 1) {
      setSelectedMembers((prev) => prev.slice(0, 1))
    }
  }

  const matchingExistingContests = useMemo(() => {
    return (honorsData?.available_contests ?? []).filter(
      (c) => c.category === activePreset.category && c.subtype === activePreset.subtype
    )
  }, [honorsData, activePreset.category, activePreset.subtype])

  const handlePickExistingContest = (idStr: string) => {
    setSelectedExistingContestId(idStr)
    if (!idStr) return
    const found = matchingExistingContests.find((c) => String(c.id) === idStr)
    if (!found) return
    setTitle(found.title)
    setContestMonth(found.contest_month)
    if (found.category === 'gplt') {
      setCutoffNat1(found.gplt_cutoff_nat1 !== null ? String(found.gplt_cutoff_nat1) : '')
      setCutoffNat2(found.gplt_cutoff_nat2 !== null ? String(found.gplt_cutoff_nat2) : '')
      setCutoffNat3(found.gplt_cutoff_nat3 !== null ? String(found.gplt_cutoff_nat3) : '')
    }
  }

  const userMap = useMemo(() => {
    const map = new Map<string, AdminMember>()
    for (const u of users) map.set(u.student_id, u)
    return map
  }, [users])

  const memberCandidates = useMemo(() => {
    const q = memberQuery.trim().toLowerCase()
    const filtered = users.filter((u) => {
      if (selectedMembers.includes(u.student_id)) return false
      if (!q) return true
      return (
        u.display_name.toLowerCase().includes(q) ||
        u.student_id.includes(q) ||
        (u.grade ?? '').toLowerCase().includes(q)
      )
    })
    return filtered.slice(0, 12)
  }, [users, memberQuery, selectedMembers])

  const addMember = (sid: string) => {
    if (selectedMembers.includes(sid)) return
    if (selectedMembers.length >= maxMembers) {
      if (maxMembers === 1) {
        setSelectedMembers([sid])
        setMemberQuery('')
      }
      return
    }
    setSelectedMembers((prev) => [...prev, sid])
    setMemberQuery('')
  }

  const removeMember = (sid: string) => {
    setSelectedMembers((prev) => prev.filter((id) => id !== sid))
  }

  const handlePreviewPodiumChange = (rowNum: number, next: '' | HonorPodium) => {
    setCsvPreview((prev) => {
      if (!prev) return prev
      const nextVal: HonorPodium | null = next || null
      const rows = prev.rows.map((r) => {
        if (r.row !== rowNum || !r.item || r.item.category !== 'xcpc') return r
        return {
          ...r,
          podium_title: nextVal,
          item: { ...r.item, podium_title: nextVal },
        }
      })
      const valid_items = rows
        .filter((r): r is typeof r & { item: AdminHonorAwardCreate } => r.ok && r.item !== null)
        .map((r) => r.item)
      return { ...prev, rows, valid_items }
    })
  }

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    try {
      const cleanTitle = title.trim()
      const cleanMonth = contestMonth.trim()
      if (!cleanTitle) throw new Error('请填写比赛名称')
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanMonth)) {
        throw new Error('比赛年月格式必须为 YYYY-MM')
      }
      if (selectedMembers.length === 0) {
        throw new Error('请至少选择 1 名获奖队员')
      }
      if (selectedMembers.length > maxMembers) {
        throw new Error(`该赛事每条记录最多选择 ${maxMembers} 名队员`)
      }

      const payload: AdminHonorAwardCreate = {
        category: activePreset.category,
        subtype: activePreset.subtype,
        title: cleanTitle,
        contest_month: cleanMonth,
        award_level: awardLevel,
        member_student_ids: selectedMembers,
      }

      if (activePreset.category === 'xcpc') {
        const cleanTeam = teamName.trim()
        if (!cleanTeam) throw new Error('请填写队名')
        const solved = parseStrictInt(solvedCount, '过题数', 0)
        const totalP = parseStrictInt(totalProblems, '总题数', 1)
        const oRank = parseStrictInt(overallRank, '总排名', 1)
        const tTeams = parseStrictInt(totalTeams, '总队数', 1)
        const offRank = parseStrictInt(officialRank, '正式排名', 1)
        const offTeams = parseStrictInt(officialTeams, '正式队数', 1)
        if (solved > totalP) throw new Error('过题数不能大于总题数')
        if (oRank > tTeams) throw new Error('总排名不能大于总队数')
        if (offRank > offTeams) throw new Error('正式排名不能大于正式队数')
        if (offTeams > tTeams) throw new Error('正式队数不能大于总队数')
        payload.team_name = cleanTeam
        payload.podium_title = podiumTitle || null
        payload.solved_count = solved
        payload.total_problems = totalP
        payload.overall_rank = oRank
        payload.total_teams = tTeams
        payload.official_rank = offRank
        payload.official_teams = offTeams
      } else if (activePreset.category === 'gplt') {
        const c1 = parseStrictInt(cutoffNat1, '国一分数线', 0)
        const c2 = parseStrictInt(cutoffNat2, '国二分数线', 0)
        const c3 = parseStrictInt(cutoffNat3, '国三分数线', 0)
        if (!(c1 >= c2 && c2 >= c3)) {
          throw new Error('分数线需满足：国一 ≥ 国二 ≥ 国三')
        }
        payload.gplt_cutoff_nat1 = c1
        payload.gplt_cutoff_nat2 = c2
        payload.gplt_cutoff_nat3 = c3
        payload.score = parseStrictInt(score, '个人分数', 0)
      } else {
        payload.division = division
      }

      setBusy(true)
      const created = await api.adminCreateHonorAward(payload)
      onFlash(
        `已录入获奖记录：${cleanTitle} · ${created.award_label}${
          created.podium_title ? `（${created.podium_title}）` : ''
        }`
      )
      // Keep contest title/month/cutoffs so admin can rapidly add another award for the same contest
      setSelectedMembers([])
      setTeamName('')
      setPodiumTitle('')
      setSolvedCount('')
      setOverallRank('')
      setOfficialRank('')
      setScore('')
      await loadHonors()
    } catch (err) {
      onError(err instanceof Error ? err.message : '录入获奖记录失败')
    } finally {
      setBusy(false)
    }
  }

  const handleCsvPreview = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!csvFile && !csvText.trim()) {
      onError('请上传 CSV 文件或粘贴 CSV 内容')
      return
    }
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('category', csvCategory)
      // Backend enforces strict XOR: pass either file OR csv_text, never both
      if (csvFile) {
        fd.append('file', csvFile)
      } else {
        fd.append('csv_text', csvText)
      }
      const res = await api.adminPreviewHonorImport(fd)
      setCsvPreview(res)
      if (res.errors.length === 0) {
        onFlash(`解析成功：共 ${res.valid_items.length} 条记录通过校验，请核对后确认导入`)
      } else {
        onFlash(
          `解析完成：${res.valid_items.length} 条通过校验，${res.errors.length} 行存在错误（请查看下方明细）`
        )
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'CSV 预览失败')
    } finally {
      setBusy(false)
    }
  }

  const handleCsvCommit = async () => {
    if (busy || !csvPreview || csvPreview.valid_items.length === 0) return
    setBusy(true)
    try {
      const res = await api.adminCommitHonorImport(csvPreview.valid_items)
      onFlash(`已成功导入 ${res.created_count} 条获奖记录（涉及 ${res.contests_touched} 场赛事）`)
      setCsvPreview(null)
      setCsvText('')
      setCsvFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      await loadHonors()
    } catch (err) {
      onError(err instanceof Error ? err.message : '导入失败')
    } finally {
      setBusy(false)
    }
  }

  const startEditContest = (c: HonorContestOut) => {
    setEditingContestId(c.id)
    setEditTitle(c.title)
    setEditMonth(c.contest_month)
    setEditCut1(c.gplt_cutoff_nat1 !== null ? String(c.gplt_cutoff_nat1) : '')
    setEditCut2(c.gplt_cutoff_nat2 !== null ? String(c.gplt_cutoff_nat2) : '')
    setEditCut3(c.gplt_cutoff_nat3 !== null ? String(c.gplt_cutoff_nat3) : '')
  }

  const handleSaveContestEdit = async (contest: HonorContestOut) => {
    if (busy) return
    try {
      const patch: {
        title?: string
        contest_month?: string
        gplt_cutoff_nat1?: number | null
        gplt_cutoff_nat2?: number | null
        gplt_cutoff_nat3?: number | null
      } = {
        title: editTitle.trim(),
        contest_month: editMonth.trim(),
      }
      if (!patch.title) throw new Error('比赛名称不能为空')
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(patch.contest_month || '')) {
        throw new Error('年月格式必须为 YYYY-MM')
      }
      if (contest.category === 'gplt') {
        const c1 = parseStrictInt(editCut1, '国一分数线', 0)
        const c2 = parseStrictInt(editCut2, '国二分数线', 0)
        const c3 = parseStrictInt(editCut3, '国三分数线', 0)
        if (!(c1 >= c2 && c2 >= c3)) {
          throw new Error('分数线需满足：国一 ≥ 国二 ≥ 国三')
        }
        patch.gplt_cutoff_nat1 = c1
        patch.gplt_cutoff_nat2 = c2
        patch.gplt_cutoff_nat3 = c3
      }
      setBusy(true)
      await api.adminUpdateHonorContest(contest.id, patch)
      setEditingContestId(null)
      onFlash(`已更新赛事「${patch.title}」`)
      await loadHonors()
    } catch (err) {
      onError(err instanceof Error ? err.message : '更新赛事失败')
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteAward = async (awardId: number, label: string) => {
    if (busy) return
    if (!window.confirm(`确定删除获奖记录「${label}」吗？若该赛事无其他获奖，赛事条目也会一并移除。`)) {
      return
    }
    setBusy(true)
    try {
      await api.adminDeleteHonorAward(awardId)
      onFlash('已删除获奖记录')
      await loadHonors()
    } catch (err) {
      onError(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  const filteredContests = useMemo(() => {
    const q = listSearch.trim().toLowerCase()
    return (honorsData?.contests ?? []).filter((c) => {
      if (listFilterCat === 'xcpc_regional' && !(c.category === 'xcpc' && c.subtype === 'regional')) {
        return false
      }
      if (listFilterCat === 'xcpc_inv_city' && !(c.category === 'xcpc' && c.subtype !== 'regional')) {
        return false
      }
      if ((listFilterCat === 'gplt' || listFilterCat === 'lanqiao') && c.category !== listFilterCat) {
        return false
      }
      if (!q) return true
      if (c.title.toLowerCase().includes(q) || c.contest_month.includes(q)) return true
      return c.awards.some(
        (a) =>
          (a.team_name ?? '').toLowerCase().includes(q) ||
          (a.division ?? '').toLowerCase().includes(q) ||
          a.members.some(
            (m) => m.display_name.toLowerCase().includes(q) || m.student_id.includes(q)
          )
      )
    })
  }, [honorsData, listFilterCat, listSearch])

  const inputCls =
    'h-11 w-full rounded-2xl border border-black/12 bg-[#FAFAFC] px-4 text-base text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none'

  return (
    <div className="space-y-6">
      {/* Entry Card: Manual vs CSV */}
      <div className="apple-card p-6 sm:p-7">
        <div className="flex flex-col gap-4 border-b border-black/[0.06] pb-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-[#1D1D1F]">录入获奖记录</h2>
            <p className="mt-1 text-sm text-[#6E6E73]">
              支持单条精准录入或按模板 CSV 批量导入，仅管理员可操作
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenDocs && (
              <button
                type="button"
                onClick={onOpenDocs}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3]/[0.08] px-3.5 py-1.5 text-sm font-medium text-[#0071E3] hover:bg-[#0071E3]/15"
              >
                <BookOpen className="h-4 w-4" />
                查看荣誉导入文档
              </button>
            )}
            <div className="inline-flex rounded-full bg-black/[0.06] p-1">
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                mode === 'manual' ? 'bg-white text-[#1D1D1F] shadow-xs' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              <Plus className="h-4 w-4" />
              手动录入
            </button>
            <button
              type="button"
              onClick={() => setMode('csv')}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-all ${
                mode === 'csv' ? 'bg-white text-[#1D1D1F] shadow-xs' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              CSV 批量导入
            </button>
            </div>
          </div>
        </div>

        {mode === 'manual' ? (
          <form onSubmit={handleManualSubmit} className="mt-6 space-y-5">
            {/* Preset + Existing Contest Quick-Pick */}
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">赛事类别与赛段</label>
                <select
                  value={preset}
                  onChange={(e) => handlePresetChange(e.target.value as PresetKey)}
                  className={inputCls}
                >
                  {(Object.keys(PRESETS) as PresetKey[]).map((key) => (
                    <option key={key} value={key}>
                      {PRESETS[key].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">
                  复用已有赛事（可选，选中后自动填充名称/年月/分数线）
                </label>
                <select
                  value={selectedExistingContestId}
                  onChange={(e) => handlePickExistingContest(e.target.value)}
                  className={inputCls}
                >
                  <option value="">新建赛事 / 手动输入</option>
                  {matchingExistingContests.map((c) => (
                    <option key={c.id} value={c.id}>
                      [{c.contest_month}] {c.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Contest Title, Month, Award Level */}
            <div className="grid gap-4 md:grid-cols-[2fr_1fr_1fr]">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">比赛名称</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value)
                    setSelectedExistingContestId('')
                  }}
                  placeholder={
                    activePreset.category === 'xcpc'
                      ? '如：2025 ICPC 亚洲区域赛（上海站）'
                      : activePreset.category === 'gplt'
                        ? '如：2025 团体程序设计天梯赛'
                        : '如：第十六届蓝桥杯全国总决赛'
                  }
                  className={inputCls}
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">年月 (YYYY-MM)</label>
                <input
                  type="month"
                  required
                  value={contestMonth}
                  onChange={(e) => setContestMonth(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">奖项等级</label>
                <select
                  value={awardLevel}
                  onChange={(e) => setAwardLevel(e.target.value)}
                  className={inputCls}
                >
                  {awardOptionsForPreset(preset).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Category-Specific Fields */}
            {activePreset.category === 'xcpc' && (
              <div className="space-y-4 rounded-2xl bg-[#F5F5F7]/80 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#1D1D1F]">XCPC 团队成绩</span>
                  {podiumTitle && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-3 py-0.5 text-xs font-bold text-white shadow-xs">
                      <Crown className="h-3.5 w-3.5" />
                      已标记：{podiumTitle}
                    </span>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">队名</label>
                    <input
                      type="text"
                      required
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                      placeholder="如：USST_Aurora"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">
                      冠亚季军（可选，按校排等实际奖项）
                    </label>
                    <select
                      value={podiumTitle}
                      onChange={(e) => setPodiumTitle(e.target.value as '' | HonorPodium)}
                      className={inputCls}
                    >
                      {HONOR_PODIUM_OPTIONS.map((opt) => (
                        <option key={opt.value || 'none'} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">过题数</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={solvedCount}
                      onChange={(e) => setSolvedCount(e.target.value)}
                      placeholder="如：9"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">总题数</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={totalProblems}
                      onChange={(e) => setTotalProblems(e.target.value)}
                      placeholder="如：13"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">总排名</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={overallRank}
                      onChange={(e) => setOverallRank(e.target.value)}
                      placeholder="如：18"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">总队伍数</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={totalTeams}
                      onChange={(e) => setTotalTeams(e.target.value)}
                      placeholder="如：320"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">正式排名</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={officialRank}
                      onChange={(e) => setOfficialRank(e.target.value)}
                      placeholder="如：15"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">正式队伍数</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={officialTeams}
                      onChange={(e) => setOfficialTeams(e.target.value)}
                      placeholder="如：280"
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>
            )}

            {activePreset.category === 'gplt' && (
              <div className="space-y-4 rounded-2xl bg-emerald-50/60 p-4 ring-1 ring-emerald-200/70 sm:p-5">
                <span className="block text-sm font-semibold text-emerald-900">
                  天梯赛分数线与个人成绩（国一 ≥ 国二 ≥ 国三）
                </span>
                <div className="grid gap-4 sm:grid-cols-4">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#424245]">国一分数线</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={cutoffNat1}
                      onChange={(e) => setCutoffNat1(e.target.value)}
                      placeholder="如：235"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#424245]">国二分数线</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={cutoffNat2}
                      onChange={(e) => setCutoffNat2(e.target.value)}
                      placeholder="如：195"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#424245]">国三分数线</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={cutoffNat3}
                      onChange={(e) => setCutoffNat3(e.target.value)}
                      placeholder="如：155"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-[#424245]">获奖人个人分数</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={score}
                      onChange={(e) => setScore(e.target.value)}
                      placeholder="如：258"
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>
            )}

            {activePreset.category === 'lanqiao' && (
              <div className="rounded-2xl bg-sky-50/60 p-4 ring-1 ring-sky-200/70 sm:p-5">
                <div className="max-w-sm">
                  <label className="mb-1.5 block text-sm font-medium text-[#424245]">参赛组别</label>
                  <select
                    value={division}
                    onChange={(e) => setDivision(e.target.value as HonorDivision)}
                    className={inputCls}
                  >
                    {LANQIAO_DIVISIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Member Picker */}
            <div className="space-y-3 rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-sm font-semibold text-[#1D1D1F]">
                  获奖队员（已选 {selectedMembers.length}/{maxMembers}）
                </label>
                <span className="text-xs text-[#6E6E73]">
                  {maxMembers === 3 ? 'XCPC 团队可选 1~3 名队员' : '个人赛选择 1 名队员'}
                </span>
              </div>

              {selectedMembers.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {selectedMembers.map((sid) => {
                    const u = userMap.get(sid)
                    return (
                      <span
                        key={sid}
                        className="inline-flex items-center gap-2 rounded-full bg-[#0071E3]/10 px-3.5 py-1.5 text-sm font-medium text-[#0071E3]"
                      >
                        <span>{u?.display_name ?? sid}</span>
                        <span className="font-mono text-xs opacity-80">{sid}</span>
                        <button
                          type="button"
                          onClick={() => removeMember(sid)}
                          aria-label={`移除 ${u?.display_name ?? sid}`}
                          className="rounded-full p-0.5 hover:bg-[#0071E3]/15"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    )
                  })}
                </div>
              )}

              {(selectedMembers.length < maxMembers || maxMembers === 1) && (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
                    <input
                      type="text"
                      value={memberQuery}
                      onChange={(e) => setMemberQuery(e.target.value)}
                      placeholder="搜索队员姓名、学号或年级，点击添加..."
                      className="h-10 w-full rounded-xl border border-black/10 bg-[#FAFAFC] pr-4 pl-10 text-sm text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {memberCandidates.map((u) => (
                      <button
                        key={u.student_id}
                        type="button"
                        onClick={() => addMember(u.student_id)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-[#FAFAFC] px-3 py-1 text-xs font-medium text-[#1D1D1F] transition-colors hover:border-[#0071E3] hover:bg-blue-50 hover:text-[#0071E3]"
                      >
                        <Plus className="h-3 w-3" />
                        <span>{u.display_name}</span>
                        <span className="font-mono text-[#86868B]">{u.student_id}</span>
                      </button>
                    ))}
                    {memberCandidates.length === 0 && (
                      <span className="text-xs text-[#86868B]">没有匹配的未选队员</span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-[#0071E3] px-6 text-base font-medium text-white shadow-xs transition-all hover:bg-[#0077ED] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {busy ? '提交中...' : '保存获奖记录'}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-6 space-y-5">
            <form onSubmit={handleCsvPreview} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">
                    导入赛事类别
                  </label>
                  <select
                    value={csvCategory}
                    onChange={(e) => {
                      setCsvCategory(e.target.value as HonorCategory)
                      setCsvPreview(null)
                    }}
                    className={inputCls}
                  >
                    <option value="xcpc">XCPC（区域赛 / 邀请赛 / 市赛 · 12~13 列）</option>
                    <option value="gplt">天梯赛 GPLT（个人国奖 · 8 列）</option>
                    <option value="lanqiao">蓝桥杯（国赛 / 省赛 · 6 列）</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">
                    上传 CSV 文件（或留空并在下方直接粘贴文本）
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.txt,text/csv,text/plain"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null
                        setCsvFile(f)
                        if (f) setCsvText('')
                        setCsvPreview(null)
                      }}
                      className="block w-full rounded-2xl border border-black/12 bg-[#FAFAFC] px-3 py-2 text-sm text-[#424245] file:mr-3 file:rounded-full file:border-0 file:bg-[#0071E3]/10 file:px-3.5 file:py-1 file:text-xs file:font-semibold file:text-[#0071E3] hover:file:bg-[#0071E3]/15"
                    />
                    {csvFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setCsvFile(null)
                          if (fileInputRef.current) fileInputRef.current.value = ''
                        }}
                        className="rounded-full p-2 text-[#6E6E73] hover:bg-black/[0.06]"
                        title="清除文件"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#6E6E73]">
                  或直接粘贴 CSV 内容（上传文件与文本粘贴二选一；支持包含首行表头）
                </label>
                <textarea
                  rows={6}
                  value={csvText}
                  onChange={(e) => {
                    setCsvText(e.target.value)
                    if (e.target.value && csvFile) {
                      setCsvFile(null)
                      if (fileInputRef.current) fileInputRef.current.value = ''
                    }
                    setCsvPreview(null)
                  }}
                  placeholder="可直接粘贴下方帮助模板或 AI 整理后的 CSV 内容..."
                  className="w-full rounded-2xl border border-black/12 bg-[#FAFAFC] p-4 font-mono text-sm leading-6 text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={busy || (!csvFile && !csvText.trim())}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-[#1D1D1F] px-6 text-base font-medium text-white shadow-xs transition-all hover:bg-[#3A3A3C] disabled:opacity-50"
                >
                  <Upload className="h-4 w-4" />
                  {busy ? '解析中...' : '解析并预览'}
                </button>
                {csvFile && (
                  <span className="text-sm text-[#6E6E73]">
                    当前将读取文件：<strong className="text-[#1D1D1F]">{csvFile.name}</strong>
                  </span>
                )}
              </div>
            </form>

            {/* CSV Preview Result */}
            {csvPreview && (
              <div className="space-y-4 rounded-2xl border border-black/[0.08] bg-[#FAFAFC] p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="font-semibold text-[#1D1D1F]">
                      解析结果：共 {csvPreview.rows.length} 行
                    </span>
                    <span className="rounded-full bg-emerald-100 px-3 py-0.5 font-semibold text-emerald-800">
                      通过 {csvPreview.valid_items.length} 条
                    </span>
                    {csvPreview.errors.length > 0 && (
                      <span className="rounded-full bg-rose-100 px-3 py-0.5 font-semibold text-rose-700">
                        错误 {csvPreview.errors.length} 行
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={busy || csvPreview.valid_items.length === 0}
                    onClick={handleCsvCommit}
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-[#0071E3] px-5 text-sm font-medium text-white shadow-xs hover:bg-[#0077ED] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    确认导入 {csvPreview.valid_items.length} 条有效记录
                  </button>
                </div>

                <div className="overflow-x-auto rounded-xl border border-black/[0.06] bg-white">
                  <table className="min-w-full divide-y divide-black/[0.06] text-sm">
                    <thead className="bg-[#FAFAFC] text-left font-semibold text-[#6E6E73]">
                      <tr>
                        <th className="px-4 py-2.5">行号</th>
                        <th className="px-4 py-2.5">状态</th>
                        <th className="px-4 py-2.5">赛事 / 年月</th>
                        <th className="px-4 py-2.5">奖项</th>
                        <th className="px-4 py-2.5">匹配队员</th>
                        <th className="px-4 py-2.5">详情 / 错误说明</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {csvPreview.rows.map((r) => (
                        <tr key={r.row} className={r.ok ? '' : 'bg-rose-50/50'}>
                          <td className="px-4 py-2.5 font-mono text-[#6E6E73]">{r.row}</td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {r.ok ? (
                              <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                                通过
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                                失败
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {r.item ? (
                              <div>
                                <div className="font-medium text-[#1D1D1F]">{r.item.title}</div>
                                <div className="font-mono text-xs text-[#86868B]">{r.item.contest_month}</div>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            {r.item ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getAwardBadgeClass(
                                    r.item.award_level
                                  )}`}
                                >
                                  {r.item.award_level}
                                </span>
                                {r.ok && r.item.category === 'xcpc' ? (
                                  <select
                                    aria-label={`第 ${r.row} 行冠亚季军`}
                                    value={(r.podium_title as '' | HonorPodium | null) ?? ''}
                                    onChange={(e) =>
                                      handlePreviewPodiumChange(r.row, e.target.value as '' | HonorPodium)
                                    }
                                    className={`h-7 rounded-full border px-2 text-xs font-semibold focus:border-[#0071E3] focus:outline-none ${
                                      r.podium_title
                                        ? 'border-amber-400 bg-amber-500 text-white'
                                        : 'border-black/10 bg-[#FAFAFC] text-[#6E6E73]'
                                    }`}
                                  >
                                    <option value="" className="bg-white text-[#1D1D1F]">
                                      无冠亚季
                                    </option>
                                    <option value="冠军" className="bg-white text-[#1D1D1F]">
                                      冠军
                                    </option>
                                    <option value="亚军" className="bg-white text-[#1D1D1F]">
                                      亚军
                                    </option>
                                    <option value="季军" className="bg-white text-[#1D1D1F]">
                                      季军
                                    </option>
                                  </select>
                                ) : (
                                  r.podium_title && (
                                    <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">
                                      {r.podium_title}
                                    </span>
                                  )
                                )}
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            {r.matched_members.length > 0
                              ? r.matched_members.map((m) => `${m.display_name}(${m.student_id})`).join('、')
                              : '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            {r.error ? (
                              <span className="text-rose-700">{r.error}</span>
                            ) : r.item?.category === 'xcpc' ? (
                              <span className="font-mono text-xs text-[#424245]">
                                {r.item.team_name} · 过题 {r.item.solved_count}/{r.item.total_problems} · 正式{' '}
                                {r.item.official_rank}/{r.item.official_teams}
                              </span>
                            ) : r.item?.category === 'gplt' ? (
                              <span className="font-mono text-xs text-[#424245]">
                                分数 {r.item.score}（线 {r.item.gplt_cutoff_nat1}/{r.item.gplt_cutoff_nat2}/
                                {r.item.gplt_cutoff_nat3}）
                              </span>
                            ) : r.item?.category === 'lanqiao' ? (
                              <span className="text-xs text-[#424245]">{r.item.division}</span>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Existing Honors Management List */}
      <div className="apple-card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-black/[0.06] px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-[#1D1D1F]">
              已录入荣誉列表
              {honorsData && (
                <span className="ml-2 font-mono text-base font-medium text-[#6E6E73]">
                  ({honorsData.summary.contests_count} 场 · {honorsData.summary.total} 项)
                </span>
              )}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={listFilterCat}
              onChange={(e) => setListFilterCat(e.target.value)}
              className="h-10 rounded-xl border border-black/[0.08] bg-[#FAFAFC] px-3 text-sm font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none"
            >
              <option value="">全部类别</option>
              <option value="xcpc_regional">XCPC 区域赛</option>
              <option value="xcpc_inv_city">邀请赛 / 市赛</option>
              <option value="gplt">天梯赛</option>
              <option value="lanqiao">蓝桥杯</option>
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
              <input
                type="text"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="筛选赛事或队员..."
                className="h-10 rounded-xl border border-black/[0.08] bg-[#FAFAFC] pr-3 pl-9 text-sm text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none"
              />
            </div>
          </div>
        </div>

        {listLoading && !honorsData ? (
          <div className="p-12 text-center text-base text-[#86868B]">正在加载荣誉数据...</div>
        ) : filteredContests.length === 0 ? (
          <div className="p-12 text-center text-base text-[#86868B]">暂无匹配的荣誉记录</div>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {filteredContests.map((contest) => {
              const catTag = getCategoryTag(contest.category, contest.subtype, contest.subtype_label)
              const isEditing = editingContestId === contest.id
              return (
                <div key={contest.id} className="p-5 sm:px-6">
                  {isEditing ? (
                    <div className="mb-4 space-y-3 rounded-2xl bg-[#F5F5F7] p-4">
                      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className={inputCls}
                          placeholder="比赛名称"
                        />
                        <input
                          type="month"
                          value={editMonth}
                          onChange={(e) => setEditMonth(e.target.value)}
                          className={inputCls}
                        />
                      </div>
                      {contest.category === 'gplt' && (
                        <div className="grid gap-3 sm:grid-cols-3">
                          <input
                            type="number"
                            min={0}
                            value={editCut1}
                            onChange={(e) => setEditCut1(e.target.value)}
                            className={inputCls}
                            placeholder="国一分数线"
                          />
                          <input
                            type="number"
                            min={0}
                            value={editCut2}
                            onChange={(e) => setEditCut2(e.target.value)}
                            className={inputCls}
                            placeholder="国二分数线"
                          />
                          <input
                            type="number"
                            min={0}
                            value={editCut3}
                            onChange={(e) => setEditCut3(e.target.value)}
                            className={inputCls}
                            placeholder="国三分数线"
                          />
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveContestEdit(contest)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#0071E3] px-4 text-sm font-medium text-white hover:bg-[#0077ED] disabled:opacity-50"
                        >
                          <Check className="h-4 w-4" />
                          保存赛事信息
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingContestId(null)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-medium text-[#424245] hover:bg-black/[0.05]"
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${catTag.cls}`}>
                          {catTag.label}
                        </span>
                        <h3 className="text-base font-semibold text-[#1D1D1F]">{contest.title}</h3>
                        <span className="font-mono text-xs text-[#86868B]">{contest.contest_month}</span>
                        {contest.category === 'gplt' && contest.gplt_cutoff_nat1 !== null && (
                          <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-xs text-emerald-800">
                            线：{contest.gplt_cutoff_nat1}/{contest.gplt_cutoff_nat2}/{contest.gplt_cutoff_nat3}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => startEditContest(contest)}
                        className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium text-[#0071E3] hover:bg-[#0071E3]/10"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        编辑赛事
                      </button>
                    </div>
                  )}

                  <div className="space-y-2">
                    {contest.awards.map((a) => {
                      const memberStr = a.members
                        .map((m) => `${m.display_name}(${m.student_id})`)
                        .join(' / ')
                      return (
                        <div
                          key={a.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#FAFAFC] px-4 py-2.5 text-sm"
                        >
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${getAwardBadgeClass(
                                a.award_level
                              )}`}
                            >
                              {a.award_label}
                            </span>
                            {a.podium_title && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">
                                <Crown className="h-3 w-3" />
                                {a.podium_title}
                              </span>
                            )}
                            <span className="font-medium text-[#1D1D1F]">{memberStr}</span>
                            {contest.category === 'xcpc' && (
                              <span className="font-mono text-xs text-[#6E6E73]">
                                {a.team_name} · 过题 {a.solved_count}/{a.total_problems} · 总排{' '}
                                {a.overall_rank}/{a.total_teams} · 正式 {a.official_rank}/{a.official_teams}
                              </span>
                            )}
                            {contest.category === 'gplt' && (
                              <span className="font-mono text-xs text-[#6E6E73]">分数 {a.score}</span>
                            )}
                            {contest.category === 'lanqiao' && (
                              <span className="text-xs text-[#6E6E73]">{a.division}</span>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleDeleteAward(a.id, `${contest.title} - ${a.award_label} (${memberStr})`)
                            }
                            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            删除
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
