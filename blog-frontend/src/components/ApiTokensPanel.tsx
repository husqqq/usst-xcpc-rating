import { useEffect, useRef, useState } from 'react'
import { Copy, KeyRound } from 'lucide-react'
import { api, getAssetUrlEnv } from '../api'
import { useAuth } from '../context/AuthContext'
import type { ApiTokenCreated, ApiTokenItem, ApiTokenScope } from '../types'
import { resolveCliBaseUrl, toolSnippets } from '../utils/cliConfig'
import { copyTextToClipboard } from '../utils/clipboard'

const statusNames = { active: '有效', revoked: '已吊销', expired: '已过期', invalidated: '因改密失效' }
const scopes: ApiTokenScope[] = ['blog:read', 'blog:write', 'media:write']
const operations = [
  ['whoami、categories、ls、pull、media / MCP 查询', 'blog:read'],
  ['upload、Typora / upload_local_image', 'media:write'],
  ['push、sync / upsert_post、publish_markdown_file（无本地图）', 'blog:read + blog:write'],
  ['push、sync / publish_markdown_file（本地图或封面）', 'blog:read + blog:write + media:write'],
  ['moment / create_moment（纯文字）', 'blog:write'],
  ['moment -i / create_moment（带图）', 'blog:write + media:write'],
]
const card = 'koharu-surface min-w-0 space-y-3 rounded-2xl p-4 sm:p-6'
const row = 'flex flex-wrap items-center gap-2'
const input = 'mt-1 block w-full min-w-0 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-2'
const button = 'rounded-full bg-[hsl(var(--muted))] px-3 py-2 text-xs font-semibold hover:text-[hsl(var(--primary))] disabled:opacity-50'
const date = (iso: string) => new Date(iso).toLocaleString('zh-CN')

function Snippet({ label, value }: { label: string; value: string }) {
  const [result, setResult] = useState('')
  useEffect(() => setResult(''), [value])
  return <div className="min-w-0 space-y-1">
    <div className={row}>
      <strong>{label}</strong>
      <button type="button" className={button} onClick={async () => {
        setResult(await copyTextToClipboard(value) ? '已复制' : '请手动选中复制')
      }}><Copy className="inline h-3 w-3" /> 复制</button>
      <span role="status" className="text-xs">{result}</span>
    </div>
    <pre className="max-w-full rounded-xl bg-[hsl(var(--muted))] p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</pre>
  </div>
}

export function ApiTokensPanel() {
  const { sessionVersion, getSessionVersion } = useAuth()
  const [items, setItems] = useState<ApiTokenItem[]>([])
  const [name, setName] = useState('')
  const [days, setDays] = useState(30)
  const [selected, setSelected] = useState<ApiTokenScope[]>(['blog:read'])
  const [created, setCreated] = useState<ApiTokenCreated | null>(null)
  const [fill, setFill] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const seq = useRef(0)
  const snippets = toolSnippets(resolveCliBaseUrl(getAssetUrlEnv(), window.location.origin), fill ? created?.token : undefined)

  function dismiss() {
    setCreated(null)
    setFill(false)
  }

  async function run(action?: () => Promise<void>) {
    const request = ++seq.current
    const current = () => request === seq.current && sessionVersion === getSessionVersion()
    setBusy(true)
    setError('')
    try {
      if (action) await action()
      if (!current()) return
      const list = await api.listApiTokens()
      if (current()) setItems(list.items)
    } catch (err) {
      if (current()) setError(err instanceof Error ? err.message : '操作失败，请刷新列表重试')
    } finally {
      if (current()) setBusy(false)
    }
  }
  useEffect(() => {
    void run()
    return () => { seq.current++ }
  }, [])

  function revoke(item?: ApiTokenItem) {
    if (!window.confirm(`确定吊销${item ? '「' + item.name + '」' : '全部 API 密钥'}？使用它们的工具将立即失去访问权限。`)) return
    void run(async () => {
      if (item) await api.revokeApiToken(item.id)
      else await api.revokeAllApiTokens()
      if (!item || item.id === created?.item.id) dismiss()
    })
  }

  return <div className="min-w-0 space-y-5 text-sm leading-relaxed [overflow-wrap:anywhere]">
    <section className={card}>
      <h2 className="flex items-center gap-2 text-base font-bold"><KeyRound size={18} />个人 API 密钥</h2>
      <p>每个工具单独创建密钥，只勾选需要的权限。最多同时使用 10 个密钥，均无管理、删除和账号设置权限。</p>
      {created ? <div className="space-y-3 rounded-xl border border-amber-500/50 p-3">
        <p role="status">「{created.item.name}」的完整密钥仅显示这一次。请立即安全保存，关闭或切换标签后无法找回。</p>
        <Snippet label="新密钥" value={created.token} />
        <label className={row}><input type="checkbox" checked={fill} onChange={e => setFill(e.target.checked)} />临时填入下方配置示例（复制时会包含密钥）</label>
        <button type="button" className={button} onClick={dismiss}>已保存，关闭明文</button>
      </div> : <form className="space-y-3" onSubmit={e => {
        e.preventDefault()
        if (busy || !name.trim() || !selected.length) return
        void run(async () => {
          const result = await api.createApiToken({
            name: name.trim(), scopes: selected,
            expires_at: days ? new Date(Date.now() + days * 86400000).toISOString() : null,
          })
          if (getSessionVersion() !== sessionVersion) return
          setCreated(result)
          setItems(prev => [result.item, ...prev])
          setName('')
        })
      }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label>名称<input className={input} required maxLength={64} placeholder="例如，笔记本上的 Typora" value={name} onChange={e => setName(e.target.value)} /></label>
          <label>有效期<select className={input} value={days} onChange={e => setDays(Number(e.target.value))}>
            {[7, 30, 90, 365, 0].map(n => <option key={n} value={n}>{n ? n + ' 天' : '永不过期'}</option>)}
          </select></label>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            {scopes.map(scope => <label key={scope} className={row}>
              <input type="checkbox" checked={selected.includes(scope)} onChange={e => setSelected(e.target.checked ? [...selected, scope] : selected.filter(s => s !== scope))} />
              {scope}
            </label>)}
          </div>
          <button className="btn-shoka justify-self-start rounded-full px-4 py-2 disabled:opacity-50" disabled={!name.trim() || !selected.length}>创建密钥</button>
        </fieldset>
      </form>}
      {error && <p role="alert" className="text-rose-600 dark:text-rose-300">{error}</p>}
    </section>
    <section className={card}>
      <div className={row}>
        <h2 className="mr-auto text-base font-bold">我的密钥</h2>
        <button type="button" className={button} disabled={busy} onClick={() => void run()}>{busy ? '处理中…' : '刷新'}</button>
        <button type="button" className={button} disabled={busy || !items.some(t => !t.revoked_at)} onClick={() => revoke()}>全部吊销</button>
      </div>
      {!busy && !error && !items.length && <p>尚未创建密钥。</p>}
      {items.map(t => <article key={t.id} className="space-y-1 border-t border-[hsl(var(--border))] pt-3">
        <div className={row}>
          <strong>{t.name}</strong>
          <span className={`rounded-full px-2 py-1 text-xs ${t.status === 'active' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-[hsl(var(--muted))]'}`}>{statusNames[t.status]}</span>
          {t.status === 'active' && <button type="button" className={button} disabled={busy} onClick={() => revoke(t)}>吊销</button>}
        </div>
        <p><code>{t.token_prefix}…</code> · {t.scopes.join(' / ')}</p>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">创建于 {date(t.created_at)} · 最近使用 {t.last_used_at ? date(t.last_used_at) : '暂无'} · {t.expires_at ? date(t.expires_at) + ' 到期' : '永不过期'}{t.revoked_at && ' · 吊销于 ' + date(t.revoked_at)}</p>
      </article>)}
      <p>修改或重置账号密码会使旧密钥失效。发现泄露请立即吊销。</p>
    </section>
    <section className={card}>
      <h2 className="text-base font-bold">连接本地工具</h2>
      <p>使用 Python 3.10+，在项目的 blog-cli 目录执行 <code>uv tool install .</code>。请使用可信的 HTTPS 地址，不要把密钥发到聊天、截图或代码仓库。</p>
      <Snippet label="1. 在终端登录，按提示粘贴密钥" value={snippets.login} />
      <p>有读取权限时可用 <code>usst-blog whoami</code> 验证身份。运行 <code>usst-blog push notes.md</code> 同步文章，新文章未指定可见性时保存为草稿。</p>
      <details>
        <summary className="cursor-pointer">手动配置 CLI（可选）</summary>
        <Snippet label="~/.usst-blog/config.json（仅本人可读写）" value={snippets.cli} />
      </details>
      <Snippet label="2. Typora 图像上传服务 → 自定义命令" value={snippets.typora} />
      <p>Typora 会自动追加图片路径。找不到命令时请改用可执行文件的绝对路径。</p>
      <Snippet label="3. 本地 stdio MCP 客户端配置" value={snippets.mcp} />
      <p>替换密钥占位符，或在登录后移除整个 env 项以共用本地配置。仅授权可信客户端读取本地文件和发布内容。</p>
      <table className="w-full table-fixed text-left text-xs leading-relaxed">
        <caption className="pb-2 text-left text-sm font-bold">最低权限对照表</caption>
        <thead><tr><th>CLI / MCP 操作</th><th>所需 Scope</th></tr></thead>
        <tbody>{operations.map(([op, scope]) => <tr key={op} className="border-t border-[hsl(var(--border))]">
          <td className="py-2 pr-2">{op}</td><td>{scope}</td>
        </tr>)}</tbody>
      </table>
    </section>
  </div>
}
