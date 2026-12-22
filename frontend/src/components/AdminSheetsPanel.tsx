import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUp, ArrowDown, Trash2, Plus, Tag, Pencil, Check, X } from 'lucide-react'
import { api } from '../api/client'
import type { Detail, Sheet, SheetEdit, SheetTagInfo, Preview, ItemInput, ExternalPlatform } from '../types'
import type { AdminDocSection } from './AdminDocsPanel'
import { bar, btn, card, link, field, Badge, Difficulty, PlatformSelect, official, points } from './SheetControls'

function SheetTagManager({
  tags,
  onRefresh,
  onNotice,
}: {
  tags: SheetTagInfo[]
  onRefresh: () => void
  onNotice: (msg: string) => void
}) {
  const [newTag, setNewTag] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const name = newTag.trim()
    if (!name) return
    setBusy(true)
    try {
      await api.adminCreateSheetTag(name)
      setNewTag('')
      onRefresh()
      onNotice(`已添加标签「${name}」`)
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRename(oldName: string) {
    const next = draftName.trim()
    if (!next || next === oldName) {
      setEditing(null)
      return
    }
    setBusy(true)
    try {
      const res = await api.adminRenameSheetTag(oldName, next)
      setEditing(null)
      onRefresh()
      onNotice(`已将标签「${oldName}」重命名为「${next}」（同步更新 ${res.updated_sheets} 份题单）`)
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(tag: SheetTagInfo) {
    const tip =
      tag.count > 0
        ? `标签「${tag.name}」当前被 ${tag.count} 份题单使用，删除后将从这些题单中移除，确定删除？`
        : `确定删除标签「${tag.name}」？`
    if (!confirm(tip)) return
    setBusy(true)
    try {
      const res = await api.adminDeleteSheetTag(tag.name)
      onRefresh()
      onNotice(`已删除标签「${tag.name}」（影响 ${res.updated_sheets} 份题单）`)
    } catch (err) {
      onNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={card}>
      <div className={bar}>
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <Tag size={18} className="text-[#0071E3]" />
          题单标签管理
        </h3>
        <span className="text-xs text-[#6E6E73]">共 {tags.length} 个标签 · 重命名或删除会自动同步所有题单</span>
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          className={field + ' w-56'}
          placeholder="输入新标签名（如 图论、构造）"
          value={newTag}
          maxLength={64}
          disabled={busy}
          onChange={(e) => setNewTag(e.target.value)}
        />
        <button type="submit" className={btn} disabled={busy || !newTag.trim()}>
          <Plus size={16} />
          新增标签
        </button>
      </form>

      {tags.length === 0 ? (
        <p className="text-sm text-[#6E6E73]">暂无标签，可在上方新增或直接在题单中添加。</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {tags.map((t) =>
            editing === t.name ? (
              <div
                key={t.name}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#0071E3]/40 bg-blue-50/60 px-2.5 py-1 text-sm"
              >
                <input
                  type="text"
                  autoFocus
                  value={draftName}
                  maxLength={64}
                  disabled={busy}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void handleRename(t.name)
                    } else if (e.key === 'Escape') {
                      setEditing(null)
                    }
                  }}
                  className="w-28 rounded-lg border border-black/10 bg-white px-2 py-0.5 text-xs focus:outline-[#0071E3]"
                />
                <button
                  type="button"
                  title="保存"
                  disabled={busy || !draftName.trim()}
                  onClick={() => void handleRename(t.name)}
                  className="rounded-full p-1 text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
                >
                  <Check size={14} />
                </button>
                <button
                  type="button"
                  title="取消"
                  disabled={busy}
                  onClick={() => setEditing(null)}
                  className="rounded-full p-1 text-[#6E6E73] hover:bg-black/10"
                >
                  <X size={14} />
                </button>
              </div>
            ) : (
              <div
                key={t.name}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-[#F5F5F7] py-1 pr-2 pl-3 text-sm"
              >
                <span className="font-medium text-[#1D1D1F]">{t.name}</span>
                <span className="rounded-full bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#6E6E73] tabular-nums">
                  {t.count}
                </span>
                <button
                  type="button"
                  title={`重命名「${t.name}」`}
                  disabled={busy}
                  onClick={() => {
                    setEditing(t.name)
                    setDraftName(t.name)
                  }}
                  className="rounded-full p-1 text-[#6E6E73] hover:bg-white hover:text-[#0071E3]"
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  title={`删除「${t.name}」`}
                  disabled={busy}
                  onClick={() => void handleDelete(t)}
                  className="rounded-full p-1 text-[#6E6E73] hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            )
          )}
        </div>
      )}
    </section>
  )
}

function ProblemManager({ changed }: { changed: (id: number) => void }) {
  const [platform, select] = useState<ExternalPlatform | ''>(''),
    [q, search] = useState(''),
    [only, toggle] = useState(false),
    [offset, page] = useState(0),
    [version, reload] = useState(0)
  const [data, set] = useState<Awaited<ReturnType<typeof api.adminListProblems>>>(),
    [msg, notice] = useState('')
  useEffect(() => {
    let live = true
    set(undefined)
    const timer = setTimeout(
      () =>
        api
          .adminListProblems({ platform: platform || undefined, q, unrated_only: only, offset, limit: 30 })
          .then((r) => live && set(r))
          .catch((e) => live && notice(String(e))),
      250
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [platform, q, only, offset, version])
  return (
    <div className="mt-4 space-y-3 text-sm">
      <div className={bar}>
        <input
          type="search"
          className={field}
          value={q}
          placeholder="题号或标题"
          onChange={(e) => {
            search(e.target.value)
            page(0)
          }}
        />
        <PlatformSelect
          value={platform}
          change={(v) => {
            select(v)
            page(0)
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={only}
            onChange={(e) => {
              toggle(e.target.checked)
              page(0)
            }}
          />{' '}
          仅看未定级
        </label>
      </div>
      <p role="status">{msg}</p>
      {data?.items.map((p) => (
        <div className={bar + ' border-t border-black/5 pt-3'} key={p.id}>
          <Badge platform={p.platform} />
          <a className={link + ' mr-auto'} href={p.url} target="_blank" rel="noopener noreferrer">
            {p.problem_key} {p.title}
          </a>
          {official(p)}
          <Difficulty
            p={p}
            updated={(n) => {
              notice('难度已更新，已重算 ' + n + ' 人')
              changed(p.id)
              reload((v) => v + 1)
            }}
          />
        </div>
      ))}
      {data && (
        <div className={bar}>
          共 {data.total} 题
          <button className={link} disabled={!offset} onClick={() => page(offset - 30)}>
            上一页
          </button>
          <button className={link} disabled={offset + 30 >= data.total} onClick={() => page(offset + 30)}>
            下一页
          </button>
        </div>
      )}
    </div>
  )
}

function itemInput(p: Preview): ItemInput[] {
  if (!p.valid || !p.platform || !p.problem_key) return []
  const {
    problem_id,
    platform,
    problem_key,
    title,
    url,
    contest_external_id,
    official_difficulty,
    official_score,
    tags,
    section_name,
    note,
    manual_difficulty,
  } = p
  return [
    {
      problem_id,
      platform,
      problem_key,
      title,
      url,
      contest_external_id,
      official_difficulty,
      official_score,
      tags,
      section_name,
      note,
      manual_difficulty,
    },
  ]
}
function validate(items: ItemInput[]) {
  if (items.some(({ manual_difficulty: d }) => d != null && (!Number.isInteger(d) || d < 100 || d > 4000)))
    throw Error('手动难度应为 100–4000 的整数')
}
function ratingInput(d: number | null, change: (d: number | null) => void, highlight = false) {
  return (
    <input
      aria-label="手动难度"
      className={field + ' w-28 ' + (highlight ? 'border-amber-400! bg-amber-50!' : '')}
      type="number"
      min={100}
      max={4000}
      placeholder="未设置"
      value={d ?? ''}
      onChange={(e) => change(e.target.value === '' ? null : Number(e.target.value))}
    />
  )
}
export function AdminSheetsPanel({ onOpenDocs }: { onOpenDocs: (s: AdminDocSection) => void }) {
  const [sheets, list] = useState<Sheet[]>([]),
    [managedTags, setManagedTags] = useState<SheetTagInfo[]>([]),
    [sheet, set] = useState<Detail>(),
    [selectedTags, setSelectedTags] = useState<string[]>([]),
    [tagDraft, setTagDraft] = useState(''),
    [text, paste] = useState(''),
    [preview, show] = useState<Preview[]>([]),
    [recalculate, toggle] = useState(true),
    [busy, wait] = useState(false),
    [msg, notice] = useState(''),
    [revision, bump] = useState(0),
    [manager, open] = useState(false)
  const [changes, update] = useState<Record<number, number | null>>({})
  useEffect(() => {
    let live = true
    Promise.all([api.listSheets(true), api.adminListSheetTags()])
      .then(([s, t]) => {
        if (!live) return
        list(s)
        setManagedTags(t)
        if (sheet) {
          const fresh = s.find((item) => item.id === sheet.id)
          if (fresh) {
            set((prev) => (prev && prev.id === fresh.id ? { ...prev, tags: fresh.tags } : prev))
            setSelectedTags(fresh.tags)
          }
        }
      })
      .catch((e) => live && notice(String(e)))
    return () => {
      live = false
    }
  }, [revision])
  const [dirty, markDirty] = useState(false)
  function choose(s?: Detail) {
    markDirty(false)
    set(s)
    setSelectedTags(s?.tags ?? [])
    setTagDraft('')
    paste('')
    show([])
    update({})
  }
  function toggleSheetTag(name: string) {
    setSelectedTags((prev) => (prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name]))
  }
  function addDraftTag() {
    const parts = tagDraft
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (!parts.length) return
    setSelectedTags((prev) => [...prev, ...parts.filter((p) => !prev.includes(p))])
    setTagDraft('')
  }
  async function run(fn: () => Promise<void>) {
    notice('')
    wait(true)
    try {
      await fn()
    } catch (e) {
      notice(String(e))
    } finally {
      wait(false)
    }
  }
  async function save(meta: SheetEdit) {
    const r = sheet ? await api.adminUpdateSheet(sheet.id, meta) : await api.adminCreateSheet(meta)
    if (sheet) set({ ...r, items: sheet.items })
    else choose(r)
    bump((v) => v + 1)
    notice('题单信息已保存')
  }
  async function commit(mode: 'append' | 'replace' | 'edit') {
    if (!sheet) return
    const items =
      mode === 'edit'
        ? sheet.items.map(({ problem_id, note, section_name }) => ({
            problem_id,
            note,
            section_name,
            manual_difficulty: changes[problem_id],
          }))
        : preview.flatMap(itemInput)
    validate(items)
    if (
      mode === 'append' &&
      dirty &&
      !confirm('追加到「' + sheet.title + '」后将重新加载题目，未保存的排序和难度修改会丢失。继续？')
    )
      return
    if (mode !== 'append' && !confirm('确认用当前 ' + items.length + ' 道题覆盖「' + sheet.title + '」？')) return
    const r = await (mode === 'append' ? api.adminAppendSheetItems : api.adminReplaceSheetItems)(sheet.id, {
      items,
      recalculate,
    })
    if (mode === 'edit') {
      set(r)
      update({})
      markDirty(false)
      show([])
    } else choose(r)
    bump((v) => v + 1)
    notice('已保存 ' + r.total_count + ' 题，重算 ' + r.recalculated_users + ' 人')
  }
  function move(i: number, delta: number) {
    markDirty(true)
    if (!sheet) return
    const items = [...sheet.items]
    const [item] = items.splice(i, 1)
    if (delta) items.splice(i + delta, 0, item)
    set({ ...sheet, items })
  }
  function patch(i: number, value: Partial<Preview>) {
    show((rows) => rows.map((row, j) => (i === j ? { ...row, ...value } : row)))
  }
  const count = preview.filter((p) => p.valid).length
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-5 disabled:opacity-70">
      {msg && (
        <button
          role="status"
          className="sticky top-20 z-20 block rounded-2xl bg-[#1D1D1F] px-5 py-3 text-sm text-white"
          onClick={() => notice('')}
        >
          {msg} ×
        </button>
      )}
      <section className={card}>
        <div className={bar}>
          <h2 className="text-xl font-semibold">题单管理</h2>
          <select
            aria-label="选择题单"
            className={field + ' grow'}
            value={sheet?.id ?? ''}
            onChange={(e) => {
              const s = sheets.find((s) => s.id === Number(e.target.value))
              if (s) void run(async () => choose(await api.getSheet(s.slug)))
              else choose()
            }}
          >
            <option value="">新建题单</option>
            {sheets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.is_published ? '' : '[草稿] '}
                {s.title} · {s.total_count} 题
              </option>
            ))}
          </select>
          <button className={link + ' flex'} onClick={() => choose()}>
            <Plus size={18} />
            新建
          </button>
          {sheet && (
            <>
              <Link className={link} to={'/sheets/' + encodeURIComponent(sheet.slug)}>
                打开题单
              </Link>
              <button
                className="text-sm text-red-600"
                onClick={() => {
                  if (confirm('确定删除「' + sheet.title + '」？'))
                    void run(async () => {
                      await api.adminDeleteSheet(sheet.id)
                      choose()
                      bump((v) => v + 1)
                      notice('已删除题单')
                    })
                }}
              >
                删除
              </button>
            </>
          )}
        </div>
        <form
          key={sheet?.id ?? 'new'}
          className="grid gap-4 text-sm sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            const d = new FormData(e.currentTarget)
            const val = (k: string) => String(d.get(k) ?? '').trim()
            const draftExtras = tagDraft
              .split(/[,，]/)
              .map((t) => t.trim())
              .filter(Boolean)
            const mergedTags = [...selectedTags, ...draftExtras.filter((t) => !selectedTags.includes(t))]
            setSelectedTags(mergedTags)
            setTagDraft('')
            void run(() =>
              save({
                title: val('title'),
                slug: val('slug'),
                summary: val('summary'),
                tags: mergedTags,
                description_md: val('description_md'),
                is_published: d.has('published'),
              })
            )
          }}
        >
          {(
            [
              ['title', '标题', false],
              ['slug', '路径标识（字母、数字、下划线或短横线）', false],
              ['summary', '简介', true],
            ] as const
          ).map(([k, label, fullWidth]) => (
            <label key={k} className={fullWidth ? 'sm:col-span-2' : undefined}>
              {label}
              <input
                className={field + ' mt-1 block w-full'}
                name={k}
                required={k === 'slug' || k === 'title'}
                type="text"
                defaultValue={sheet?.[k] ?? ''}
              />
            </label>
          ))}
          <div className="space-y-2 sm:col-span-2">
            <div className="font-medium text-[#1D1D1F]">题单标签（点击选择或新增）</div>
            <div className="flex flex-wrap items-center gap-2">
              {[...new Set([...managedTags.map((t) => t.name), ...selectedTags])]
                .sort((a, b) => {
                  const al = a.toLowerCase(),
                    bl = b.toLowerCase()
                  return al < bl ? -1 : al > bl ? 1 : a < b ? -1 : a > b ? 1 : 0
                })
                .map((tagName) => {
                const active = selectedTags.includes(tagName)
                return (
                  <button
                    key={tagName}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleSheetTag(tagName)}
                    className={
                      'rounded-full px-3 py-1 text-xs font-medium transition ' +
                      (active
                        ? 'bg-[#0071E3] text-white shadow-xs'
                        : 'bg-[#F5F5F7] text-[#424245] hover:bg-black/10')
                    }
                  >
                    {tagName}
                  </button>
                )
              })}
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="text"
                  className={field + ' w-36 py-1 text-xs'}
                  placeholder="新标签名"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addDraftTag()
                    }
                  }}
                />
                <button
                  type="button"
                  disabled={!tagDraft.trim()}
                  onClick={addDraftTag}
                  className="rounded-full bg-black/[0.06] px-2.5 py-1 text-xs font-medium text-[#1D1D1F] hover:bg-black/10 disabled:opacity-40"
                >
                  + 添加
                </button>
              </div>
            </div>
          </div>
          <label className="self-center">
            <input type="checkbox" name="published" defaultChecked={sheet?.is_published} /> 发布题单
          </label>
          <label className="sm:col-span-2">
            详细说明
            <textarea
              className={field + ' mt-1 block w-full'}
              name="description_md"
              defaultValue={sheet?.description_md}
            />
          </label>
          <button className={btn + ' justify-self-start'}>{sheet ? '保存信息' : '创建题单'}</button>
        </form>
      </section>
      <SheetTagManager
        tags={managedTags}
        onRefresh={() => bump((v) => v + 1)}
        onNotice={(m) => notice(m)}
      />
      {sheet && (
        <>
          <section className={card}>
            <div className={bar}>
              <h3 className="mr-auto text-lg font-semibold">智能粘贴导入</h3>
              <button className={link} onClick={() => onOpenDocs('sheets')}>
                查看题单导入文档
              </button>
            </div>
            <textarea
              className={field + ' w-full font-mono'}
              rows={6}
              placeholder={'## 基础练习\nP1001 | 1600 | 热身\nCF1900C'}
              value={text}
              onChange={(e) => {
                paste(e.target.value)
                show([])
              }}
            />
            <div className={bar}>
              <input
                type="file"
                className="max-w-full text-sm"
                accept=".txt,.md"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f)
                    void run(async () => {
                      paste(await f.text())
                      show([])
                    })
                }}
              />
              <button
                className={btn}
                disabled={!text.trim()}
                onClick={() =>
                  run(async () => {
                    const r = await api.adminParseSheetImport(text)
                    show(r.items)
                    if (!r.items.length) notice('未识别到题目')
                  })
                }
              >
                解析并预览
              </button>
            </div>
            <label className="block text-sm">
              <input type="checkbox" checked={recalculate} onChange={(e) => toggle(e.target.checked)} />{' '}
              保存后立即重算本赛季训练分
            </label>
            <p className="text-xs text-[#6E6E73]">
              手动难度影响所有题单。留空保留原值，清除请使用下方全局管理。建议分为解析时的估算。
            </p>
            {!!preview.length && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm whitespace-nowrap [&_td]:p-2 [&_th]:p-2">
                    <thead className="bg-[#F5F5F7]">
                      <tr>
                        {['状态', '章节', '平台', '题目', '官方难度', '手动难度', '建议分', '备注'].map((t) => (
                          <th key={t}>{t}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((p, i) => (
                        <tr className="border-b border-black/5" key={i}>
                          <td className={p.valid ? 'text-emerald-700' : 'text-red-600'}>
                            {p.valid ? '有效' : p.error || '无效'}
                          </td>
                          <td>{p.section_name}</td>
                          <td>{p.platform && <Badge platform={p.platform} />}</td>
                          <td>
                            <a
                              className={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              href={p.url || undefined}
                            >
                              {p.problem_key} {p.title}
                            </a>
                          </td>
                          <td>{official(p)}</td>
                          <td>
                            {p.valid &&
                              ratingInput(
                                p.manual_difficulty,
                                (d) => patch(i, { manual_difficulty: d }),
                                official(p) === '未定级' && p.manual_difficulty == null
                              )}
                          </td>
                          <td>{points(p.suggested_points)}</td>
                          <td>
                            <input
                              className={field}
                              value={p.note}
                              onChange={(e) => patch(i, { note: e.target.value })}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className={bar}>
                  有效 {count} 题，跳过 {preview.length - count} 行
                  <button disabled={!count} className={btn} onClick={() => run(() => commit('append'))}>
                    追加导入（自动去重）
                  </button>
                  <button
                    disabled={!count}
                    className="text-sm text-red-600"
                    onClick={() => run(() => commit('replace'))}
                  >
                    覆盖替换本题单
                  </button>
                </div>
              </>
            )}
          </section>
          <section className={card}>
            <h3 className="text-lg font-semibold">当前题目 · {sheet.items.length}</h3>
            {sheet.items.map((p, i) => (
              <div key={p.id} className={bar + ' border-t border-black/5 pt-3 text-sm'}>
                <Badge platform={p.platform} />
                <span className="min-w-36 flex-1">
                  {p.section_name} · {p.problem_key} {p.title}
                </span>
                {official(p)}
                {ratingInput(p.problem_id in changes ? changes[p.problem_id] : p.manual_difficulty, (d) => {
                  markDirty(true)
                  update({ ...changes, [p.problem_id]: d })
                })}
                <button title="上移" disabled={!i} onClick={() => move(i, -1)}>
                  <ArrowUp size={16} />
                </button>
                <button title="下移" disabled={i === sheet.items.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={16} />
                </button>
                <button title="移除" onClick={() => move(i, 0)}>
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <button className={btn} onClick={() => run(() => commit('edit'))}>
              保存题目与顺序
            </button>
          </section>
        </>
      )}
      <details className={card} onToggle={(e) => open(e.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">全局题目难度管理</summary>
        {manager && (
          <ProblemManager
            key={revision}
            changed={(id) => {
              if (preview.some((p) => p.problem_id === id)) show([])
              if (sheet?.items.some((p) => p.problem_id === id))
                void run(async () => {
                  const r = await api.getSheet(sheet.slug)
                  set({ ...sheet, items: sheet.items.map((p) => r.items.find((x) => x.id === p.id) ?? p) })
                  update((prev) => {
                    const next = { ...prev }
                    delete next[id]
                    return next
                  })
                })
            }}
          />
        )}
      </details>
    </fieldset>
  )
}
