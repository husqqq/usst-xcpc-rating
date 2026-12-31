import { useEffect, useRef, useState } from 'react'
import { Copy, Download, Eye, EyeOff, KeyRound, Trash2 } from 'lucide-react'
import { api, getAssetUrlEnv } from '../api'
import { useAuth } from '../context/AuthContext'
import type { ApiTokenCreated, ApiTokenItem, ApiTokenScope } from '../types'
import { resolveCliBaseUrl, resolveCliWheelUrl, toolSnippets } from '../utils/cliConfig'
import { copyTextToClipboard } from '../utils/clipboard'

const scopes: { value: ApiTokenScope; label: string; desc: string }[] = [
  { value: 'blog:read', label: 'blog:read', desc: '读取个人资料、文章与媒体库' },
  { value: 'blog:write', label: 'blog:write', desc: '创建/更新文章、发布杂谈' },
  { value: 'media:write', label: 'media:write', desc: '上传本地图片与封面（Typora 必需）' },
]
const operations = [
  ['whoami、categories、ls、pull、media / MCP 查询', 'blog:read'],
  ['upload、Typora / upload_local_image', 'media:write'],
  ['push、sync / upsert_post、publish_markdown_file（无本地图）', 'blog:read + blog:write'],
  ['push、sync / publish_markdown_file（含本地图或封面）', 'blog:read + blog:write + media:write'],
  ['moment / create_moment（纯文字）', 'blog:write'],
  ['moment -i / create_moment（带图）', 'blog:write + media:write'],
]
const card = 'koharu-surface min-w-0 space-y-3 rounded-2xl p-4 sm:p-6'
const row = 'flex flex-wrap items-center gap-2'
const input = 'mt-1 block w-full min-w-0 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-2'
const button = 'inline-flex items-center gap-1 rounded-full bg-[hsl(var(--muted))] px-3 py-1.5 text-xs font-semibold hover:text-[hsl(var(--primary))] disabled:opacity-50'
const date = (iso: string) => new Date(iso).toLocaleString('zh-CN')

function Snippet({ label, value }: { label: string; value: string }) {
  const [result, setResult] = useState('')
  useEffect(() => setResult(''), [value])
  return <div className="min-w-0 space-y-1">
    <div className={row}>
      <strong className="text-xs sm:text-sm">{label}</strong>
      <button type="button" className={button} onClick={async () => {
        setResult(await copyTextToClipboard(value) ? '已复制' : '请手动选中复制')
      }}><Copy className="h-3 w-3" /> 复制</button>
      <span role="status" className="text-xs text-[hsl(var(--primary))]">{result}</span>
    </div>
    <pre className="max-w-full overflow-x-auto rounded-xl bg-[hsl(var(--muted))] p-3 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</pre>
  </div>
}

export function ApiTokensPanel() {
  const { sessionVersion, getSessionVersion } = useAuth()
  const [items, setItems] = useState<ApiTokenItem[]>([])
  const [name, setName] = useState('')
  const [days, setDays] = useState(30)
  const [selected, setSelected] = useState<ApiTokenScope[]>(['blog:read', 'blog:write', 'media:write'])
  const [created, setCreated] = useState<ApiTokenCreated | null>(null)
  const [fillToken, setFillToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  // Password-verified reveal state
  const [revealPromptId, setRevealPromptId] = useState<number | null>(null)
  const [revealPassword, setRevealPassword] = useState('')
  const [revealBusy, setRevealBusy] = useState(false)
  const [revealError, setRevealError] = useState('')
  const [revealedTokens, setRevealedTokens] = useState<Record<number, string>>({})

  const seq = useRef(0)
  const env = getAssetUrlEnv()
  const baseUrl = resolveCliBaseUrl(env, window.location.origin)
  const wheelUrl = resolveCliWheelUrl(env, window.location.origin)
  const snippets = toolSnippets(baseUrl, fillToken || undefined, wheelUrl)

  function dismissCreated() {
    if (created && fillToken === created.token) setFillToken(null)
    setCreated(null)
  }

  function hideRevealed(id: number) {
    setRevealedTokens(prev => {
      const next = { ...prev }
      if (next[id] && fillToken === next[id]) setFillToken(null)
      delete next[id]
      return next
    })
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

  function removeToken(item?: ApiTokenItem) {
    if (!window.confirm(`确定删除${item ? '「' + item.name + '」' : '全部 API 密钥'}？删除后将立即失效并从列表移除，使用它们的本地工具将失去访问权限。`)) return
    void run(async () => {
      if (item) {
        await api.revokeApiToken(item.id)
        hideRevealed(item.id)
        if (revealPromptId === item.id) {
          setRevealPromptId(null)
          setRevealPassword('')
          setRevealError('')
        }
        if (item.id === created?.item.id) dismissCreated()
      } else {
        await api.revokeAllApiTokens()
        setRevealedTokens({})
        setRevealPromptId(null)
        setRevealPassword('')
        setRevealError('')
        setFillToken(null)
        setCreated(null)
      }
    })
  }

  async function submitReveal(tokenId: number) {
    if (!revealPassword || revealBusy) return
    setRevealBusy(true)
    setRevealError('')
    try {
      const result = await api.revealApiToken(tokenId, revealPassword)
      if (getSessionVersion() !== sessionVersion) return
      setRevealedTokens(prev => ({ ...prev, [tokenId]: result.token }))
      setRevealPromptId(null)
      setRevealPassword('')
    } catch (err) {
      if (getSessionVersion() !== sessionVersion) return
      setRevealError(err instanceof Error ? err.message : '密码验证失败')
    } finally {
      if (getSessionVersion() === sessionVersion) setRevealBusy(false)
    }
  }

  return <div className="min-w-0 space-y-5 text-sm leading-relaxed [overflow-wrap:anywhere]">
    <section className={card}>
      <h2 className="flex items-center gap-2 text-base font-bold"><KeyRound size={18} />个人 API 密钥</h2>
      <p>每个本地工具可单独创建密钥并按需勾选权限。最多同时持有 10 个有效密钥；所有密钥均为<strong>严格用户向</strong>，不包含任何管理员、删除文章/图片或修改账号密码权限。</p>
      {created ? <div className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/5 p-3">
        <p role="status">已创建「{created.item.name}」。你可以立即复制使用，后续也可以在下方列表中通过输入登录密码再次查看。</p>
        <Snippet label="新密钥" value={created.token} />
        <label className={row}>
          <input
            type="checkbox"
            checked={fillToken === created.token}
            onChange={e => setFillToken(e.target.checked ? created.token : null)}
          />
          临时填入下方配置示例（复制配置时会带上此密钥）
        </label>
        <button type="button" className={button} onClick={dismissCreated}>完成，收起新密钥提示</button>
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
          <label>名称<input className={input} required maxLength={64} placeholder="例如：笔记本 Typora / Claude Code" value={name} onChange={e => setName(e.target.value)} /></label>
          <label>有效期<select className={input} value={days} onChange={e => setDays(Number(e.target.value))}>
            {[7, 30, 90, 365, 0].map(n => <option key={n} value={n}>{n ? n + ' 天' : '永不过期'}</option>)}
          </select></label>
          <div className="space-y-1.5 sm:col-span-2">
            <div className="text-xs font-semibold text-[hsl(var(--muted-foreground))]">权限范围（仅配 Typora 传图可只选 media:write；CLI 推文建议全选）</div>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {scopes.map(scope => <label key={scope.value} className={row}>
                <input
                  type="checkbox"
                  checked={selected.includes(scope.value)}
                  onChange={e => setSelected(e.target.checked ? [...selected, scope.value] : selected.filter(s => s !== scope.value))}
                />
                <span><code>{scope.label}</code>（{scope.desc}）</span>
              </label>)}
            </div>
          </div>
          <button className="btn-shoka justify-self-start rounded-full px-4 py-2 disabled:opacity-50" disabled={!name.trim() || !selected.length}>创建密钥</button>
        </fieldset>
      </form>}
      {error && <p role="alert" className="text-rose-600 dark:text-rose-300">{error}</p>}
    </section>

    <section className={card}>
      <div className={row}>
        <h2 className="mr-auto text-base font-bold">我的有效密钥（{items.length}/10）</h2>
        <button type="button" className={button} disabled={busy} onClick={() => void run()}>{busy ? '处理中…' : '刷新'}</button>
        <button type="button" className={button} disabled={busy || !items.length} onClick={() => removeToken()}>全部删除</button>
      </div>
      {!busy && !error && !items.length && <p className="text-[hsl(var(--muted-foreground))]">当前没有有效密钥。你可以在上方创建一个。</p>}
      {items.map(t => {
        const revealed = revealedTokens[t.id]
        const prompting = revealPromptId === t.id
        return <article key={t.id} className="space-y-2 border-t border-[hsl(var(--border))] pt-3">
          <div className={row}>
            <strong>{t.name}</strong>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-300">有效</span>
            {revealed ? <button type="button" className={button} onClick={() => hideRevealed(t.id)}>
              <EyeOff className="h-3 w-3" /> 隐藏密钥
            </button> : t.can_reveal !== false ? <button type="button" className={button} disabled={busy} onClick={() => {
              setRevealPromptId(prompting ? null : t.id)
              setRevealPassword('')
              setRevealError('')
            }}>
              <Eye className="h-3 w-3" /> 查看密钥
            </button> : <span className="text-xs text-[hsl(var(--muted-foreground))]">旧密钥不支持查密，可删除重建</span>}
            <button type="button" className={button} disabled={busy} onClick={() => removeToken(t)}>
              <Trash2 className="h-3 w-3" /> 删除
            </button>
          </div>
          <p><code>{t.token_prefix}…</code> · {t.scopes.join(' / ')}</p>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            创建于 {date(t.created_at)} · 最近使用 {t.last_used_at ? date(t.last_used_at) : '暂无'} · {t.expires_at ? date(t.expires_at) + ' 到期' : '永不过期'}
          </p>
          {prompting && <form
            className="space-y-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 p-3"
            onSubmit={e => { e.preventDefault(); void submitReveal(t.id) }}
          >
            <p className="text-xs text-[hsl(var(--muted-foreground))]">请输入当前账号的登录密码以验证身份并查看明文密钥：</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                autoComplete="current-password"
                required
                className="min-w-[180px] flex-1 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-1.5 text-xs"
                placeholder="输入登录密码"
                value={revealPassword}
                onChange={e => setRevealPassword(e.target.value)}
                disabled={revealBusy}
              />
              <button type="submit" className="btn-shoka rounded-full px-3 py-1.5 text-xs disabled:opacity-50" disabled={revealBusy || !revealPassword}>
                {revealBusy ? '验证中…' : '验证并查看'}
              </button>
              <button type="button" className={button} disabled={revealBusy} onClick={() => {
                setRevealPromptId(null)
                setRevealPassword('')
                setRevealError('')
              }}>取消</button>
            </div>
            {revealError && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{revealError}</p>}
          </form>}
          {revealed && <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
            <Snippet label={`明文密钥（${t.name}）`} value={revealed} />
            <label className={row}>
              <input
                type="checkbox"
                checked={fillToken === revealed}
                onChange={e => setFillToken(e.target.checked ? revealed : null)}
              />
              <span className="text-xs">临时填入下方配置示例</span>
            </label>
          </div>}
        </article>
      })}
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        说明：删除、过期或修改/重置账号密码后，失效密钥会自动彻底删除，刷新列表后不会残留。
      </p>
    </section>

    <section className={card}>
      <h2 className="text-base font-bold">连接本地工具（CLI / Typora / MCP 详细教程）</h2>
      <p className="text-[hsl(var(--muted-foreground))]">
        普通队员<strong>无需下载或克隆项目仓库</strong>，只要本机安装了 <strong>Python 3.10 及以上</strong>，按下面步骤即可直接在终端、Typora 或 AI 助手中发文和传图。请勿将密钥发到聊天群、截图或 Git 仓库。
      </p>

      <div className="space-y-3 rounded-xl border border-[hsl(var(--border))] p-3 sm:p-4">
        <div className={row}>
          <h3 className="mr-auto font-bold">第 1 步：安装本地工具包（二选一）</h3>
          <a href={wheelUrl} download className={button}>
            <Download className="h-3 w-3" /> 直接下载 .whl 安装包
          </a>
        </div>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          先在终端（Windows PowerShell / 命令提示符 / macOS 终端）确认有 <code>python --version</code>（≥ 3.10），然后复制下方任意一条命令执行，会自动安装 <code>usst-blog</code>（命令行）和 <code>usst-blog-mcp</code>（AI MCP 服务）：
        </p>
        <Snippet label="方式 A：使用系统 Python pip 直接安装（推荐，已配清华源）" value={snippets.pipInstall} />
        <Snippet label="方式 B：如果你已安装 uv，可用全局隔离安装" value={snippets.uvInstall} />
        <details className="text-xs text-[hsl(var(--muted-foreground))]">
          <summary className="cursor-pointer font-medium">安装后提示找不到命令 / 开发者源码安装说明</summary>
          <div className="mt-2 space-y-1.5">
            <p>• 若执行 <code>usst-blog</code> 提示“不是内部或外部命令”，请把 Python 的 <code>Scripts</code>（Windows）或 <code>~/.local/bin</code>（macOS/Linux）加入环境变量 PATH，或运行 <code>python -m pip show -f usst-blog-cli</code> 查看安装位置。</p>
            <p>• 也可以点击右上角「直接下载 .whl 安装包」，然后进入下载目录执行 <code>pip install ./usst_blog_cli-0.1.0-py3-none-any.whl</code>。</p>
            <p>• 仓库开发者可在本地源码的 <code>blog-cli</code> 目录执行 <code>uv tool install .</code> 或 <code>pip install -e .</code>。</p>
          </div>
        </details>
      </div>

      <div className="space-y-3 rounded-xl border border-[hsl(var(--border))] p-3 sm:p-4">
        <h3 className="font-bold">第 2 步：绑定 API 密钥并同步 Markdown 文章</h3>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          在上方创建一个密钥（推文章并自动上传本地图建议勾选全部 3 个权限），然后执行下方登录命令，按提示粘贴密钥（输入时不回显，配置会自动保存到 <code>~/.usst-blog/config.json</code>）：
        </p>
        <Snippet label="登录绑定站点与密钥" value={snippets.login} />
        <Snippet label="验证身份并推送第一篇 Markdown（自动上传本地图，首次默认存为草稿）" value={snippets.pushExample} />
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          常用进阶用法：加 <code>--public</code> 直接公开发布；用 <code>usst-blog pull &lt;slug&gt; -o ./文章.md</code> 拉取已有文章；用 <code>usst-blog moment "今日刷题打卡" -i ./ac.png</code> 发带图杂谈。
        </p>
        <details className="text-xs">
          <summary className="cursor-pointer font-medium text-[hsl(var(--muted-foreground))]">手动编写 ~/.usst-blog/config.json（可选）</summary>
          <div className="mt-2">
            <Snippet label="~/.usst-blog/config.json（建议仅本人可读写）" value={snippets.cli} />
          </div>
        </details>
      </div>

      <div className="space-y-3 rounded-xl border border-[hsl(var(--border))] p-3 sm:p-4">
        <h3 className="font-bold">第 3 步：配置 Typora 粘贴图片自动上传</h3>
        <ol className="list-decimal space-y-1 pl-5 text-xs text-[hsl(var(--muted-foreground))]">
          <li>完成第 1、2 步（只需至少拥有 <code>media:write</code> 权限）。</li>
          <li>打开 Typora → <strong>文件 → 偏好设置 → 图像</strong>。</li>
          <li>「插入图片时」选择 <strong>上传图片</strong>，勾选本地/网络图片按需处理。</li>
          <li>「上传服务」选择 <strong>Custom Command（自定义命令）</strong>，命令填入下方内容，然后点击「验证图片上传选项」即可。</li>
        </ol>
        <Snippet label="Typora 自定义上传命令" value={snippets.typora} />
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          提示：Typora 会自动在命令末尾追加图片路径；同用户重复上传同一张图片会自动去重复用，不额外占配额。若提示找不到命令，请把 <code>usst-blog</code> 替换为 <code>where usst-blog</code>（Windows）或 <code>which usst-blog</code>（macOS/Linux）查到的绝对路径。
        </p>
      </div>

      <div className="space-y-3 rounded-xl border border-[hsl(var(--border))] p-3 sm:p-4">
        <h3 className="font-bold">第 4 步：连接 AI 助手（Claude Code / Cursor / Windsurf 等本地 stdio MCP）</h3>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          将下方 JSON 添加到你使用的 AI 客户端 MCP 配置文件中，重启客户端即可让 AI 帮你整理题解、上传本地配图、保存草稿或发布杂谈（共 9 个用户向工具，无管理员与删除能力）：
        </p>
        <Snippet label="本地 stdio MCP 配置（mcpServers）" value={snippets.mcp} />
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          提示：可勾选上方密钥卡片里的「临时填入下方配置示例」直接复制带密钥的 JSON；如果你已完成第 2 步的 <code>usst-blog login</code>，也可以直接删掉整个 <code>env</code> 字段复用本地配置。
        </p>
      </div>

      <table className="w-full table-fixed text-left text-xs leading-relaxed">
        <caption className="pb-2 text-left text-sm font-bold">最低权限（Scope）对照表</caption>
        <thead><tr><th>CLI / MCP 操作</th><th>所需 Scope</th></tr></thead>
        <tbody>{operations.map(([op, scope]) => <tr key={op} className="border-t border-[hsl(var(--border))]">
          <td className="py-2 pr-2">{op}</td><td><code>{scope}</code></td>
        </tr>)}</tbody>
      </table>
    </section>
  </div>
}
