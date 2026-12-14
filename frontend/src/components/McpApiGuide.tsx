import { useMemo, useState } from 'react'
import { Code2, Cpu, ShieldCheck, Terminal } from 'lucide-react'
import { CopyPromptButton } from './ImportGuideControls'

type DocMode = 'mcp' | 'api'

const MCP_TOOL_GROUPS: { group: string; tools: { name: string; desc: string }[] }[] = [
  {
    group: '系统与只读查询',
    tools: [
      { name: 'health_check', desc: '检查服务端连通性与当前管理员 JWT 登录状态' },
      { name: 'list_seasons', desc: '获取全部赛季（含当前/归档/定格及回放状态）' },
      { name: 'get_leaderboard', desc: '查询指定赛季总榜，支持年级/关键词/仅看已参赛筛选' },
      { name: 'list_contests', desc: '列出指定赛季的全部比赛列表' },
      { name: 'get_contest_detail', desc: '按比赛 slug 查看榜单明细与 Rating 变动' },
      { name: 'get_member_profile', desc: '查看队员个人主页、Rating 曲线、外站刷题统计与荣誉' },
    ],
  },
  {
    group: '队员账号管理',
    tools: [
      { name: 'list_members', desc: '查询全部队员（支持按姓名/学号/年级/活跃状态筛选）' },
      { name: 'create_member', desc: '单个生成 10 位学号队员账号并返回初始密码' },
      { name: 'batch_create_members', desc: '批量创建最多 500 名队员并返回跳过明细' },
      { name: 'update_member', desc: '修改姓名、年级、活跃状态或绑定/清空 CF & AtCoder 账号' },
      { name: 'reset_member_password', desc: '重置队员密码（留空随机生成）' },
      { name: 'delete_member', desc: '删除无参赛记录且无荣誉记录的账号' },
    ],
  },
  {
    group: '比赛导入、名单对应与补录',
    tools: [
      { name: 'preview_contest_import', desc: '解析预览榜单（支持本地文件路径或文本、无学号按姓名匹配、Unrated），返回重名候选与不活跃提醒' },
      { name: 'commit_contest_import', desc: '提交入库完整原始榜单并触发回放；支持 row_bindings 手动解决重名或排除不活跃队员' },
      { name: 'update_contest', desc: '修改已录入比赛的名称、时间、权重、赛季或切换 Rated / Unrated 并重算' },
      { name: 'delete_contest', desc: '删除比赛并全量重算本赛季 Rating' },
      { name: 'get_contest_roster', desc: '读取比赛留存的完整原始榜单、当前绑定与重名候选' },
      { name: 'update_contest_roster', desc: '按行绑定/纳入/取消纳入队员并切换个人打星，保存后重算赛季分' },
      { name: 'get_season_pending_backfills', desc: '扫描本赛季原始榜单中已新近建号的可补录队员及重名数量' },
      { name: 'backfill_season_members', desc: '一键补录勾选队员到本赛季所有匹配历史比赛并重算 Rating' },
    ],
  },
  {
    group: '赛季生命周期与回放',
    tools: [
      { name: 'reset_season', desc: '冻结归档当前赛季并开启新赛季（全员回到初始分）' },
      { name: 'activate_season', desc: '切换当前活跃赛季' },
      { name: 'freeze_season', desc: '定格/重建归档赛季的榜单快照' },
      { name: 'recalculate_season', desc: '手动触发整赛季 Elo-MMR 全量回放重算' },
      { name: 'get_replay_status', desc: '查询后台全量回放任务状态' },
    ],
  },
  {
    group: '集训队荣誉墙',
    tools: [
      { name: 'list_honors', desc: '查询荣誉墙汇总与获奖列表（按类别/年份/奖项/搜索）' },
      { name: 'create_honor_award', desc: '单条录入 XCPC（支持独立冠亚季军）/ 天梯赛 / 蓝桥杯获奖' },
      { name: 'preview_honors_csv', desc: '预览批量荣誉 CSV（支持 12/13 列 XCPC、8 列天梯赛、6 列蓝桥杯）' },
      { name: 'commit_honors_import', desc: '确认写入通过校验的批量荣誉记录' },
      { name: 'update_honor_contest', desc: '修改荣誉赛事名称、年月或天梯赛分数线' },
      { name: 'delete_honor_award', desc: '删除单条获奖记录' },
    ],
  },
  {
    group: '外部 OJ 同步',
    tools: [
      { name: 'sync_external_ratings', desc: '立即触发全队活跃队员 Codeforces & AtCoder 批量同步' },
    ],
  },
]

const API_GROUPS: {
  group: string
  endpoints: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; desc: string }[]
}[] = [
  {
    group: '认证与健康检查',
    endpoints: [
      { method: 'GET', path: '/api/health', desc: '健康检查（无需鉴权）' },
      { method: 'POST', path: '/api/auth/login', desc: '管理员 / 队员登录，返回 access_token（Bearer JWT）' },
      { method: 'GET', path: '/api/auth/me', desc: '校验当前 Token 并获取登录用户信息' },
    ],
  },
  {
    group: '队员管理（需 admin Bearer Token）',
    endpoints: [
      { method: 'GET', path: '/api/admin/users', desc: '获取全部队员及参赛场次' },
      { method: 'POST', path: '/api/admin/users', desc: '单个建号（10 位学号）' },
      { method: 'POST', path: '/api/admin/users/batch', desc: '批量建号（单次最多 500 人，自动跳过冲突行）' },
      { method: 'PATCH', path: '/api/admin/users/{student_id}', desc: '编辑姓名、年级、活跃状态、CF/AtCoder 账号' },
      { method: 'POST', path: '/api/admin/users/{student_id}/reset-password', desc: '重置队员密码' },
      { method: 'POST', path: '/api/admin/users/{student_id}/avatar', desc: '上传队员头像（multipart/form-data，JPG/PNG/WebP/GIF <= 1MB）' },
      { method: 'DELETE', path: '/api/admin/users/{student_id}', desc: '删除未参赛且无荣誉记录的账号' },
    ],
  },
  {
    group: '比赛导入、名单绑定与补录（需 admin Bearer Token）',
    endpoints: [
      { method: 'POST', path: '/api/admin/contests/preview', desc: '上传榜单预览（FormData: file, format, contest_id, title, contest_time, weight, is_rated, teams_file, groups_file）' },
      { method: 'POST', path: '/api/admin/contests', desc: '提交 CanonicalContestPayload（含可选 row_bindings）入库并触发回放' },
      { method: 'PATCH', path: '/api/admin/contests/{contest_id}', desc: '修改比赛权重、Rated/Unrated、名称、时间或赛季并重算' },
      { method: 'DELETE', path: '/api/admin/contests/{contest_id}', desc: '删除比赛并触发全量回放' },
      { method: 'GET', path: '/api/admin/contests/{contest_id}/roster', desc: '获取比赛完整原始榜单与匹配/绑定状态' },
      { method: 'PUT', path: '/api/admin/contests/{contest_id}/roster', desc: '按 assignments（row_key → student_id, is_rated）更新参赛名单并重算' },
      { method: 'GET', path: '/api/admin/seasons/{season_id}/pending-backfills', desc: '获取本赛季可补录队员清单与各场重名待确认计数' },
      { method: 'POST', path: '/api/admin/seasons/{season_id}/backfill-members', desc: '批量补录指定学号到本赛季匹配历史比赛并重算' },
    ],
  },
  {
    group: '赛季、荣誉墙与外站同步（需 admin Bearer Token）',
    endpoints: [
      { method: 'POST', path: '/api/admin/seasons/reset', desc: '归档当前赛季并开启新赛季' },
      { method: 'POST', path: '/api/admin/seasons/{season_id}/activate', desc: '切换当前活跃赛季' },
      { method: 'POST', path: '/api/admin/seasons/{season_id}/freeze', desc: '冻结/重建归档赛季榜单快照' },
      { method: 'POST', path: '/api/admin/seasons/{season_id}/recalculate', desc: '手动触发全赛季 Elo-MMR 回放' },
      { method: 'GET', path: '/api/admin/seasons/{season_id}/replay-status', desc: '查询赛季回放进度' },
      { method: 'POST', path: '/api/admin/honors/awards', desc: '单条录入荣誉（XCPC 支持独立 podium_title）' },
      { method: 'POST', path: '/api/admin/honors/import/preview', desc: '预览荣誉 CSV（FormData: category + csv_text 或 file）' },
      { method: 'POST', path: '/api/admin/honors/import/commit', desc: '批量提交校验通过的荣誉记录' },
      { method: 'PATCH', path: '/api/admin/honors/contests/{contest_id}', desc: '编辑荣誉赛事名称、年月或天梯赛分数线' },
      { method: 'DELETE', path: '/api/admin/honors/awards/{award_id}', desc: '删除单条获奖记录' },
      { method: 'POST', path: '/api/admin/sync-external', desc: '立即触发全队 CF & AtCoder 批量同步' },
    ],
  },
]

function methodBadgeCls(method: string): string {
  switch (method) {
    case 'GET':
      return 'bg-sky-100 text-sky-800'
    case 'POST':
      return 'bg-emerald-100 text-emerald-800'
    case 'PUT':
      return 'bg-amber-100 text-amber-800'
    case 'PATCH':
      return 'bg-violet-100 text-violet-800'
    default:
      return 'bg-rose-100 text-rose-800'
  }
}

export function McpApiGuide() {
  const [mode, setMode] = useState<DocMode>('mcp')

  const baseUrl = useMemo(() => {
    const prefix = import.meta.env.BASE_URL.replace(/\/+$/, '')
    if (typeof window === 'undefined') return `http://127.0.0.1:8000${prefix}`
    return `${window.location.origin}${prefix}`
  }, [])

  const mcpConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            'usst-xcpc-rating': {
              command: 'uv',
              args: ['run', '--directory', '/path/to/usst-xcpc-rating/mcp', 'usst-rating-mcp'],
              env: {
                USST_RATING_BASE_URL: baseUrl,
                USST_RATING_ADMIN_USERNAME: 'admin',
                USST_RATING_ADMIN_PASSWORD: '<你的管理员密码>',
              },
            },
          },
        },
        null,
        2
      ),
    [baseUrl]
  )

  const curlExample = useMemo(
    () => `# 1. 管理员登录换取 Bearer JWT
TOKEN=$(curl -sS -X POST "${baseUrl}/api/auth/login" \\
  -H "Content-Type: application/json" \\
  -d '{"username":"admin","password":"<你的管理员密码>"}' \\
  | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

# 2. 预览比赛导入（支持无学号按姓名匹配 + Unrated 选项）
curl -sS -X POST "${baseUrl}/api/admin/contests/preview" \\
  -H "Authorization: Bearer $TOKEN" \\
  -F "format=excel" \\
  -F "contest_id=2026-12-20-r8" \\
  -F "title=2026 冬季训练赛 #8" \\
  -F "is_rated=true" \\
  -F "file=@standings.csv"

# 3. 查询当前赛季可补录的历史比赛成员
curl -sS "${baseUrl}/api/admin/seasons/1/pending-backfills" \\
  -H "Authorization: Bearer $TOKEN"`,
    [baseUrl]
  )

  return (
    <section className="apple-card overflow-hidden" aria-label="MCP 与 API 帮助文档">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.06] bg-[#FAFAFC] px-4 py-4 sm:px-6">
        <h2 className="flex items-center gap-3 text-xl font-semibold text-[#1D1D1F]">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0071E3]/10 text-[#0071E3]">
            <Terminal size={20} />
          </span>
          管理员 MCP 与 REST API 帮助文档
        </h2>
        <div role="group" aria-label="MCP 与 API 视图切换" className="inline-flex rounded-full bg-black/[0.06] p-1">
          <button
            type="button"
            aria-pressed={mode === 'mcp'}
            onClick={() => setMode('mcp')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-base font-medium transition-all ${
              mode === 'mcp' ? 'bg-white text-[#0071E3] shadow-xs' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <Cpu size={16} />
            管理员 MCP 接入
          </button>
          <button
            type="button"
            aria-pressed={mode === 'api'}
            onClick={() => setMode('api')}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-base font-medium transition-all ${
              mode === 'api' ? 'bg-white text-[#0071E3] shadow-xs' : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <Code2 size={16} />
            REST API 速查
          </button>
        </div>
      </div>

      {mode === 'mcp' ? (
        <div className="space-y-6 p-5 sm:p-6">
          {/* Quick Start + JSON Config */}
          <div className="grid gap-6 lg:grid-cols-[1.05fr_1.25fr]">
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#0071E3]/[0.06] p-4 text-sm leading-relaxed text-[#0051A8]">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  纯 API 代理架构 · 无需直连数据库
                </div>
                <p className="mt-1.5 text-[#1D1D1F]/80">
                  仓库内置独立包 <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-xs">mcp/</code>（基于官方 Python MCP SDK），在管理员本地运行并通过 HTTPS/HTTP 调用当前站点接口，自动管理 JWT 登录与 401 续签，支持任意 MCP 客户端（T3 Code / Claude Desktop / Cursor 等）。
                </p>
              </div>

              <ol className="list-decimal space-y-2.5 pl-5 text-base leading-relaxed text-[#424245] marker:font-semibold">
                <li>
                  <strong>准备环境：</strong>本地克隆本仓库并安装 <code className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-sm">uv</code>（无需安装 PostgreSQL 或后端依赖）。
                </li>
                <li>
                  <strong>粘贴客户端配置：</strong>复制右侧 JSON 到你的 MCP 客户端配置，将 <code className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-sm">/path/to/usst-xcpc-rating/mcp</code> 改为本机路径，并填入管理员密码（切勿提交到 Git）。
                </li>
                <li>
                  <strong>推荐对话流程：</strong>导入比赛时让 AI 先调用 <code className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-sm">preview_contest_import</code>，核对<strong>重名候选</strong>与<strong>不活跃队员提醒</strong>后再调用 <code className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-sm">commit_contest_import</code>。
                </li>
                <li>
                  <strong>内置格式规范 Resource：</strong>MCP 自动暴露 <code className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-sm">usst://guides/import-format</code> 与 <code className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-sm">usst://guides/honors-format</code>，AI 可直接读取。
                </li>
              </ol>

              <div className="overflow-x-auto rounded-2xl border border-black/[0.08]">
                <table className="min-w-full divide-y divide-black/[0.06] text-sm">
                  <thead className="bg-[#FAFAFC] text-left font-semibold text-[#6E6E73]">
                    <tr>
                      <th className="px-3.5 py-2.5">环境变量</th>
                      <th className="px-3.5 py-2.5">说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] text-[#424245]">
                    <tr>
                      <td className="px-3.5 py-2 font-mono text-xs font-semibold text-[#1D1D1F]">USST_RATING_BASE_URL</td>
                      <td className="px-3.5 py-2">站点根地址（当前：<code className="font-mono text-xs">{baseUrl}</code>，勿加末尾 <code className="font-mono text-xs">/api</code>）</td>
                    </tr>
                    <tr>
                      <td className="px-3.5 py-2 font-mono text-xs font-semibold text-[#1D1D1F]">USST_RATING_ADMIN_USERNAME</td>
                      <td className="px-3.5 py-2">管理员用户名，默认 <code className="font-mono text-xs">admin</code></td>
                    </tr>
                    <tr>
                      <td className="px-3.5 py-2 font-mono text-xs font-semibold text-[#1D1D1F]">USST_RATING_ADMIN_PASSWORD</td>
                      <td className="px-3.5 py-2">管理员密码（或改用 <code className="font-mono text-xs">USST_RATING_TOKEN</code> 传预签发 JWT）</td>
                    </tr>
                    <tr>
                      <td className="px-3.5 py-2 font-mono text-xs font-semibold text-[#1D1D1F]">USST_RATING_TIMEOUT</td>
                      <td className="px-3.5 py-2">请求超时秒数，默认 <code className="font-mono text-xs">60</code></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="min-w-0 space-y-3 rounded-2xl bg-[#F5F5F7] p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#1D1D1F]">MCP 客户端配置模板（已自动填充当前站点地址）</p>
                  <p className="text-xs text-[#6E6E73]">适用于 Claude Desktop / Cursor / Windsurf / T3 Code</p>
                </div>
                <CopyPromptButton text={mcpConfigJson} label="复制 MCP 配置" />
              </div>
              <pre className="overflow-x-auto rounded-2xl bg-[#1D1D1F] p-4 font-mono text-xs leading-6 text-[#F5F5F7]">
                {mcpConfigJson}
              </pre>
              <div className="rounded-xl bg-white p-3.5 text-xs leading-relaxed text-[#424245]">
                <p className="font-semibold text-[#1D1D1F]">常用自然语言指令示例：</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li>「先调用 health_check 确认连接正常，再帮我看看当前赛季有没有可补录的历史比赛队员。」</li>
                  <li>「把本地 D:\scores\r8.csv 按 ICPC 赛制预览导入为 2026-12-20-r8，遇到重名或不活跃先列出来给我确认，不要直接入库。」</li>
                  <li>「把最近一场热身赛改成 Unrated（不计分），并检查回放是否完成。」</li>
                  <li>「帮我把这份 13 列 XCPC 获奖 CSV 预览导入荣誉墙，确认校排季军无误后再提交。」</li>
                </ul>
              </div>
            </div>
          </div>

          {/* 32 MCP Tools Reference */}
          <div className="space-y-3">
            <h3 className="text-lg font-semibold text-[#1D1D1F]">
              内置工具清单（共 {MCP_TOOL_GROUPS.reduce((acc, g) => acc + g.tools.length, 0)} 个工具）
            </h3>
            <div className="grid gap-4 md:grid-cols-2">
              {MCP_TOOL_GROUPS.map((grp) => (
                <div key={grp.group} className="rounded-2xl border border-black/[0.08] bg-[#FAFAFC] p-4">
                  <h4 className="text-sm font-semibold text-[#1D1D1F]">{grp.group}</h4>
                  <ul className="mt-2.5 space-y-2 text-xs leading-relaxed">
                    {grp.tools.map((t) => (
                      <li key={t.name} className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                        <code className="shrink-0 rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-[#0071E3] ring-1 ring-black/[0.06]">
                          {t.name}
                        </code>
                        <span className="text-[#424245]">{t.desc}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6 p-5 sm:p-6">
          {/* Auth & curl Example */}
          <div className="space-y-3 rounded-2xl bg-[#F5F5F7] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#1D1D1F]">鉴权方式与调用示例</h3>
                <p className="mt-0.5 text-sm text-[#6E6E73]">
                  所有 <code className="font-mono text-xs">/api/admin/*</code> 接口均需请求头{' '}
                  <code className="font-mono text-xs">Authorization: Bearer &lt;JWT&gt;</code>，当前 API 根路径：
                  <code className="ml-1 font-mono text-xs text-[#1D1D1F]">{baseUrl}/api</code>
                </p>
              </div>
              <CopyPromptButton text={curlExample} label="复制 curl 示例" />
            </div>
            <pre className="overflow-x-auto rounded-2xl bg-[#1D1D1F] p-4 font-mono text-xs leading-6 text-[#F5F5F7]">
              {curlExample}
            </pre>
          </div>

          {/* Endpoint Reference Tables */}
          <div className="space-y-5">
            {API_GROUPS.map((grp) => (
              <div key={grp.group} className="overflow-hidden rounded-2xl border border-black/[0.08]">
                <div className="border-b border-black/[0.06] bg-[#FAFAFC] px-4 py-2.5 text-sm font-semibold text-[#1D1D1F]">
                  {grp.group}
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-black/[0.05] text-sm">
                    <tbody className="divide-y divide-black/[0.05] bg-white">
                      {grp.endpoints.map((ep) => (
                        <tr key={`${ep.method}-${ep.path}`} className="hover:bg-[#FAFAFC]">
                          <td className="w-20 px-4 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-md px-2 py-0.5 font-mono text-xs font-bold ${methodBadgeCls(
                                ep.method
                              )}`}
                            >
                              {ep.method}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-xs font-medium text-[#1D1D1F] whitespace-nowrap">
                            {ep.path}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-[#424245]">{ep.desc}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
