import { useState } from 'react'
import { Download, Users } from 'lucide-react'
import { CopyPromptButton, ImportGuideHeader } from './ImportGuideControls'
import { downloadTextFile } from '../utils/downloadTextFile'
import type { UserSummary } from '../types'

export type ImportFormatType = 'excel' | 'ioi' | 'award' | 'domjudge' | 'canonical_json'

interface ImportHelpGuideProps {
  activeFormat: ImportFormatType
  onSelectFormat: (fmt: ImportFormatType) => void
  users: UserSummary[]
}

function buildRosterBlock(users: UserSummary[]): string {
  const members = users.filter((u) => u.student_id)
  if (members.length === 0) {
    return '（当前系统尚未建号，请先在「队员账号」页创建学号后再附带花名册）'
  }
  const lines = members.map(
    (u) => `${u.student_id}\t${u.display_name}\t${u.grade || ''}${u.is_active ? '' : '\t[非活跃]'}`
  )
  return ['学号\t姓名\t年级', ...lines].join('\n')
}

function buildAiPrompt(format: ImportFormatType, users: UserSummary[], includeRoster: boolean): string {
  const rosterSection = includeRoster
    ? `\n\n## 系统当前已建号队员花名册（优先匹配这里的 student_id 学号）\n\`\`\`tsv\n${buildRosterBlock(users)}\n\`\`\`\n匹配规则：\n- 优先根据姓名/昵称/原表信息对应到花名册中的准确「学号」，禁止编造学号。\n- 若原始榜单中某人暂未在花名册内但原表带有明确学号，请保留该行一起写入导入数据（系统会自动匹配当前已建号队员并留存完整原表，后续建号后可随时一键补录）；仅在既不在花名册又缺少学号时，在代码块外列出「待核对名单」。`
    : '\n\n（提示：如果原始数据只有姓名没有学号，请向我索要队员学号花名册后再进行匹配。）'

  if (format === 'excel') {
    return `你现在是高校 ICPC/XCPC 集训队的数据转换助手。请将我接下来发给你的原始 ICPC 赛制榜单（可能是表格文本、OCR/截图内容、牛客/VJudge/PTA 榜单或杂乱文本）整理为「USST XCPC Rating 系统」可直接上传导入的标准 CSV 文件。

## 输出格式要求（严格遵守）
1. 仅输出一个纯 CSV 代码块（UTF-8 编码，英文逗号分隔），不要在 CSV 中插入任何说明文字、空行或“合计/平均”汇总行。
2. 第一行表头固定为：
   \`student_id,name,solved,penalty,is_rated\`
3. 各列规范：
   - \`student_id\`：队员唯一学号（纯字符串，禁止科学计数法、禁止 \`.0\`，同一文件不允许重复）。
   - \`name\`：队员姓名。
   - \`solved\`：过题数（非负整数）。
   - \`penalty\`：总罚时，统一换算为**分钟整数**（\`HH:MM:SS\` 请换算为 \`HH*60 + MM\`）。
   - \`is_rated\`：\`true\` 或 \`false\`（打星 / 队名带 \`*\` / 作弊请填 \`false\`）。
4. 全程零提交/缺考人员请直接剔除；按 \`solved\` 降序、\`penalty\` 升序排列。

## 合法输出示例
\`\`\`csv
student_id,name,solved,penalty,is_rated
2026010001,张三,6,412,true
2026010002,李四,5,380,true
2026010003,王五,5,380,true
2026010099,*学长打星,7,290,false
\`\`\`${rosterSection}

收到请回复“明白”，然后等待我发送原始比赛榜单数据。`
  }

  if (format === 'ioi') {
    return `你现在是高校 ICPC/XCPC 集训队的数据转换助手。请将我接下来发给你的原始 **IOI 赛制榜单**（如天梯赛 GPLT、CSP、Hydro/洛谷 IOI、牛客 OI 赛制、蓝桥杯分数表或截图文字）整理为「USST XCPC Rating 系统」可直接上传导入的标准 IOI CSV 文件。

## 输出格式要求（严格遵守）
1. 仅输出一个纯 CSV 代码块（UTF-8 编码，英文逗号分隔），禁止在 CSV 中插入说明文字、空行或汇总行。
2. 第一行表头固定为：
   \`student_id,name,score,penalty,is_rated\`
3. 各列规范：
   - \`student_id\`：队员唯一学号（纯字符串，禁止科学计数法、禁止重复）。
   - \`name\`：队员姓名。
   - \`score\`：比赛总分（支持整数或小数，例如 \`380\` 或 \`265.5\`，必填）。
   - \`penalty\`：耗时/罚时（可选次要排序键，单位分钟整数；若原表没有耗时列请统一填 \`0\`，同分选手将自动严格并列）。
   - \`is_rated\`：\`true\` 或 \`false\`（正式参赛填 \`true\`，打星/非正式填 \`false\`）。
4. 缺考/未参赛人员请直接剔除；按 \`score\` 降序、\`penalty\` 升序排列。

## 合法输出示例
\`\`\`csv
student_id,name,score,penalty,is_rated
2026010001,张三,400,195,true
2026010002,李四,350,210,true
2026010003,王五,350,210,true
2026010004,赵六,285.5,0,true
\`\`\`${rosterSection}

收到请回复“明白”，然后等待我发送 IOI 原始榜单数据。`
  }

  if (format === 'award') {
    return `你现在是高校 ICPC/XCPC 集训队的数据转换助手。有些比赛（如蓝桥杯、省赛、天梯赛、睿抗等）赛后只公布了**获奖等级/奖项**而没有精确个人名次。请将我接下来发给你的获奖名单整理为「USST XCPC Rating 系统」可直接上传导入的**奖项分档 CSV 文件**（系统底层 Elo-MMR 会将同一奖项的选手自动作为同档并列区间进行公平算分）。

## 输出格式要求（严格遵守）
1. 仅输出一个纯 CSV 代码块（UTF-8 编码，英文逗号分隔），禁止插入多余文字或汇总行。
2. 第一行表头固定为：
   \`student_id,name,award,is_rated\`
3. \`award\` 列标准写法（系统内置自动识别，同档选手自动并列）：
   - **金银铜体系**：\`金奖\` / \`银奖\` / \`铜奖\` / \`优胜奖\` / \`铁牌\`（或 \`未获奖\`）
   - **一二三等体系**：\`特等奖\` / \`一等奖\` / \`二等奖\` / \`三等奖\` / \`优胜奖\` / \`未获奖\`
   - **国省组合体系**（如蓝桥杯）：\`国一\` > \`国二\` > \`国三\` > \`省一\` > \`省二\` > \`省三\` > \`未获奖\`
   - 若遇到特殊自定义奖项，可加一列 \`rank\`（数字越小档位越高，同档填相同数字，如 1, 1, 2, 2, 3）。
4. 重要提醒：只参赛但未获奖的正式队员请写 \`未获奖\` 或 \`铁牌\`（不要漏掉），这样获奖者相对未获奖者才能合理加分；没报名/缺考的同学不要写入。

## 合法输出示例
\`\`\`csv
student_id,name,award,is_rated
2026010001,张三,国一,true
2026010002,李四,省一,true
2026010003,王五,省一,true
2026010004,赵六,省二,true
2026010005,孙七,未获奖,true
\`\`\`${rosterSection}

收到请回复“明白”，然后等待我发送获奖名单数据。`
  }

  if (format === 'domjudge') {
    return `你现在是高校 ICPC/XCPC 集训队的数据转换助手。我会把从 DOMjudge 导出的原始数据（\`scoreboard.json\`、\`teams.json\`、\`groups.json\`、\`results.tsv\` 或网页榜单复制文本）发给你，请你帮我转换成「USST XCPC Rating 系统」可直接导入的唯一标准 JSON 文件（\`*.contest.json\`）。

## 输出目标：标准 \`*.contest.json\`（Schema v1）
\`\`\`json
{
  "schema_version": 1,
  "contest_id": "2026-10-18-freshman-r1",
  "title": "2026级新生训练赛 #1",
  "contest_time": "2026-10-18T14:00:00+08:00",
  "source": "domjudge",
  "scoring_mode": "icpc",
  "weight": 1.0,
  "is_rated": true,
  "standings": [
    { "student_id": "2026010001", "name": "张三", "rank": 1, "solved": 6, "penalty": 412, "is_rated": true }
  ]
}
\`\`\`

## DOMjudge 字段转换规则
1. \`contest_id\` 仅允许 \`A-Za-z0-9_-\`；\`contest_time\` 必须是带时区 ISO-8601（\`+08:00\`）。
2. \`student_id\` 提取优先级：\`icpc_id\` → \`username\`/\`members\` → 队名中的 10 位数字学号 → 按花名册用姓名匹配。同一场内绝对不能重复。
3. 剔除全程 0 提交的缺考队伍（\`problems\` 中 \`num_judged + num_pending == 0\`）。
4. 罚时 \`total_time\` 若 \`> 100000\`（秒）请整除 \`60\` 转分钟整数。
5. \`Observer\` / \`Jury\` / 隐藏分组或 \`*\` 开头队名设 \`is_rated: false\`。${rosterSection}

收到请回复“明白”，然后等待我发送 DOMjudge 原始数据与比赛名称/时间。`
  }

  return `你现在是高校 ICPC/XCPC 集训队的数据转换助手。请把接下来我发给你的任意来源比赛榜单转换成「USST XCPC Rating 系统」唯一标准导入格式（Canonical Contest JSON v1，扩展名 \`.contest.json\`）。

## 唯一标准 JSON Schema v1（支持 \`icpc\` / \`ioi\` / \`award\` 三种赛制）
\`\`\`json
{
  "schema_version": 1,
  "contest_id": "2026-10-18-freshman-r1",
  "title": "2026级新生训练赛 #1",
  "contest_time": "2026-10-18T14:00:00+08:00",
  "source": "canonical_json",
  "scoring_mode": "icpc",
  "weight": 1.0,
  "is_rated": true,
  "standings": [
    { "student_id": "2026010001", "name": "张三", "rank": 1, "solved": 6, "penalty": 412, "is_rated": true },
    { "student_id": "2026010002", "name": "李四", "rank": 2, "solved": 5, "penalty": 380, "is_rated": true }
  ]
}
\`\`\`

## 赛制差异说明
- \`scoring_mode: "icpc"\`：填写 \`solved\`（过题数）与 \`penalty\`（分钟整数），\`rank\` 可填 \`null\` 自动计算并列排名。
- \`scoring_mode: "ioi"\`：填写 \`score\`（总分，可小数）与可选 \`penalty\`（耗时分钟，无则填 \`0\`），\`rank\` 可填 \`null\` 按总分降序自动算并列排名。
- \`scoring_mode: "award"\`：填写 \`award\`（如 \`"金奖"\` / \`"国一"\` / \`"省二"\` / \`"未获奖"\`），\`rank\` 可填 \`null\`（系统自动按奖项档位生成并列区间）或填整数档位（同档填相同数字）。
- 所有模式均要求：\`student_id\` 全局唯一且不重复；输出严格合法 JSON 代码块（禁止注释与尾随逗号）。${rosterSection}

收到请回复“明白”，然后等待我发送比赛信息与原始榜单。`
}

export function ImportHelpGuide({ activeFormat, onSelectFormat, users }: ImportHelpGuideProps) {
  const [viewMode, setViewMode] = useState<'human' | 'ai'>('human')
  const [includeRoster, setIncludeRoster] = useState(true)

  const promptText = [
    '学号按文本处理。新账号使用 10 位数字，保留前导零。已有账号严格照抄花名册，不要补零或截断。',
    buildAiPrompt(activeFormat, users, includeRoster),
  ].join('\n\n')

  const handleDownloadSample = () => {
    if (activeFormat === 'excel') {
      const csv =
        '\uFEFFstudent_id,name,solved,penalty,is_rated\n' +
        '2026010001,张三,6,412,true\n' +
        '2026010002,李四,5,380,true\n' +
        '2026010003,王五,5,380,true\n' +
        '2026010099,*学长打星,7,290,false\n'
      downloadTextFile('usst_icpc_template.csv', csv, 'text/csv;charset=utf-8')
    } else if (activeFormat === 'ioi') {
      const csv =
        '\uFEFFstudent_id,name,score,penalty,is_rated\n' +
        '2026010001,张三,400,195,true\n' +
        '2026010002,李四,350,210,true\n' +
        '2026010003,王五,350,210,true\n' +
        '2026010004,赵六,285.5,0,true\n'
      downloadTextFile('usst_ioi_template.csv', csv, 'text/csv;charset=utf-8')
    } else if (activeFormat === 'award') {
      const csv =
        '\uFEFFstudent_id,name,award,is_rated\n' +
        '2026010001,张三,国一,true\n' +
        '2026010002,李四,省一,true\n' +
        '2026010003,王五,省一,true\n' +
        '2026010004,赵六,省二,true\n' +
        '2026010005,孙七,未获奖,true\n'
      downloadTextFile('usst_award_template.csv', csv, 'text/csv;charset=utf-8')
    } else if (activeFormat === 'canonical_json') {
      const sample = {
        schema_version: 1,
        contest_id: '2026-10-18-freshman-r1',
        title: '2026级新生训练赛 #1',
        contest_time: '2026-10-18T14:00:00+08:00',
        source: 'canonical_json',
        scoring_mode: 'icpc',
        weight: 1.0,
        is_rated: true,
        standings: [
          { student_id: '2026010001', name: '张三', rank: 1, solved: 6, penalty: 412, is_rated: true },
          { student_id: '2026010002', name: '李四', rank: 2, solved: 5, penalty: 380, is_rated: true },
          { student_id: '2026010003', name: '王五', rank: 2, solved: 5, penalty: 380, is_rated: true },
        ],
      }
      downloadTextFile(
        'sample.contest.json',
        JSON.stringify(sample, null, 2) + '\n',
        'application/json;charset=utf-8'
      )
    }
  }

  const formatTabs: { id: ImportFormatType; label: string }[] = [
    { id: 'excel', label: 'ICPC 表格' },
    { id: 'ioi', label: 'IOI 赛制' },
    { id: 'award', label: '按奖项导入' },
    { id: 'domjudge', label: 'DOMjudge' },
    { id: 'canonical_json', label: '唯一标准 JSON' },
  ]

  const sampleExt = activeFormat === 'canonical_json' ? '.contest.json' : '.csv'

  return (
    <section className="apple-card overflow-hidden">
      <ImportGuideHeader title="比赛导入帮助" mode={viewMode} onChange={setViewMode} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] px-7 py-3.5">
        <div className="flex flex-wrap gap-2">
          {formatTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectFormat(t.id)}
              className={`rounded-full px-4 py-1.5 text-base font-medium transition-colors ${
                activeFormat === t.id
                  ? 'bg-[#1D1D1F] text-white'
                  : 'bg-[#F5F5F7] text-[#424245] hover:bg-black/[0.08]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeFormat !== 'domjudge' && (
          <button
            type="button"
            onClick={handleDownloadSample}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 py-1.5 text-sm font-medium text-[#0071E3] hover:bg-[#0071E3]/5"
          >
            <Download className="h-4 w-4" />
            下载示例模板（{sampleExt}）
          </button>
        )}
      </div>

      <div className="p-7">
        {viewMode === 'human' ? (
          <div className="space-y-6 text-base leading-relaxed text-[#1D1D1F]">
            <p className="text-base text-[#424245]">
              新账号的学号必须是 10 位数字。请将学号列设为文本，保留开头的 0。已有账号按花名册原样填写。
            </p>
            {activeFormat === 'excel' && (
              <>
                <div>
                  <h3 className="text-lg font-semibold">一、ICPC 赛制表格规范（`.xlsx` / `.csv`）</h3>
                  <p className="mt-1.5 text-base text-[#424245]">
                    只保留第一张工作表，首行为表头，支持中英文表头别名自动识别：
                  </p>
                  <div className="mt-3 overflow-x-auto rounded-2xl border border-black/[0.08]">
                    <table className="min-w-full divide-y divide-black/[0.06] text-base">
                      <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                        <tr>
                          <th className="px-4 py-3 text-left">字段</th>
                          <th className="px-4 py-3 text-center">必填</th>
                          <th className="px-4 py-3 text-left">支持的表头列名</th>
                          <th className="px-4 py-3 text-left">说明</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05]">
                        <tr>
                          <td className="px-4 py-3 font-semibold">学号</td>
                          <td className="px-4 py-3 text-center font-semibold text-rose-600">是</td>
                          <td className="px-4 py-3 font-mono text-sm">student_id / 学号 / username / 账号</td>
                          <td className="px-4 py-3 text-[#424245]">唯一匹配键，须先在「队员账号」中建号</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">过题数</td>
                          <td className="px-4 py-3 text-center font-semibold text-rose-600">是</td>
                          <td className="px-4 py-3 font-mono text-sm">solved / ac / 过题数 / 题数</td>
                          <td className="px-4 py-3 text-[#424245]">非负整数</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">罚时</td>
                          <td className="px-4 py-3 text-center font-semibold text-rose-600">是</td>
                          <td className="px-4 py-3 font-mono text-sm">penalty / time / 罚时 / 总罚时</td>
                          <td className="px-4 py-3 text-[#424245]">分钟整数，也兼容 HH:MM:SS</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">是否计分</td>
                          <td className="px-4 py-3 text-center text-[#86868B]">否</td>
                          <td className="px-4 py-3 font-mono text-sm">is_rated / 是否计分 / 打星</td>
                          <td className="px-4 py-3 text-[#424245]">默认计分；写“否”或姓名前加 * 视为打星</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="rounded-2xl bg-[#F5F5F7] p-5 text-base text-[#424245] space-y-1.5">
                  <div className="font-semibold text-[#1D1D1F]">避坑提示</div>
                  <p>学号列建议设为「文本」防止科学计数法；系统自动按（过题数降序、罚时升序）生成并列排名，并自动过滤末尾“合计/平均”行。</p>
                </div>
              </>
            )}

            {activeFormat === 'ioi' && (
              <>
                <div>
                  <h3 className="text-lg font-semibold">一、IOI 赛制榜单规范（天梯赛 / CSP / Hydro IOI / 洛谷等）</h3>
                  <p className="mt-1.5 text-base text-[#424245]">
                    适用于按**部分分总分**排名的比赛，支持整数或小数总分，自动按 <code>(总分降序, 耗时升序)</code> 生成并列排名并走 Elo-MMR 结算：
                  </p>
                  <div className="mt-3 overflow-x-auto rounded-2xl border border-black/[0.08]">
                    <table className="min-w-full divide-y divide-black/[0.06] text-base">
                      <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                        <tr>
                          <th className="px-4 py-3 text-left">字段</th>
                          <th className="px-4 py-3 text-center">必填</th>
                          <th className="px-4 py-3 text-left">支持的表头列名</th>
                          <th className="px-4 py-3 text-left">说明</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05]">
                        <tr>
                          <td className="px-4 py-3 font-semibold">学号</td>
                          <td className="px-4 py-3 text-center font-semibold text-rose-600">是</td>
                          <td className="px-4 py-3 font-mono text-sm">student_id / 学号 / username</td>
                          <td className="px-4 py-3 text-[#424245]">全局唯一匹配键</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">总分</td>
                          <td className="px-4 py-3 text-center font-semibold text-rose-600">是</td>
                          <td className="px-4 py-3 font-mono text-sm">score / total_score / 总分 / 得分 / 成绩</td>
                          <td className="px-4 py-3 text-[#424245]">支持整数或小数（如 380、285.5）</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">耗时（次要排序）</td>
                          <td className="px-4 py-3 text-center text-[#86868B]">否</td>
                          <td className="px-4 py-3 font-mono text-sm">penalty / time / 耗时 / 用时</td>
                          <td className="px-4 py-3 text-[#424245]">不填则默认 0，同分选手严格并列</td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">是否计分</td>
                          <td className="px-4 py-3 text-center text-[#86868B]">否</td>
                          <td className="px-4 py-3 font-mono text-sm">is_rated / 是否计分 / 打星</td>
                          <td className="px-4 py-3 text-[#424245]">默认计分</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {activeFormat === 'award' && (
              <>
                <div className="space-y-3">
                  <h3 className="text-lg font-semibold">一、按比赛奖项导入（仅知获奖等级时的 Elo-MMR 结算）</h3>
                  <p className="text-base text-[#424245]">
                    适用于蓝桥杯、省赛、天梯赛等只公布获奖等级、没有精确个人名次的比赛。系统采用**截断分档模型（Ordered-Threshold Elo-MMR）**：同档内部顺序视为“未知”而非强行算平局——最高奖项（如前十全获 <code>省一</code>）只施加单侧下界约束，**队内高分大佬拿最高奖项绝不会掉分**（微涨确认），低分黑马大幅加分；中间档位按区间上下界结算；最低档位单侧上界结算。
                  </p>
                  <div className="overflow-x-auto rounded-2xl border border-black/[0.08]">
                    <table className="min-w-full divide-y divide-black/[0.06] text-base">
                      <thead className="bg-[#FAFAFC] text-sm font-semibold text-[#6E6E73]">
                        <tr>
                          <th className="px-4 py-3 text-left">支持的奖项体系</th>
                          <th className="px-4 py-3 text-left">自动识别的从高到低档位</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/[0.05]">
                        <tr>
                          <td className="px-4 py-3 font-semibold">国省组合（蓝桥杯等）</td>
                          <td className="px-4 py-3 text-[#424245]">
                            <code>国一</code> &gt; <code>国二</code> &gt; <code>国三</code> &gt; <code>省一</code> &gt; <code>省二</code> &gt; <code>省三</code> &gt; <code>优胜奖</code> &gt; <code>未获奖</code>
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">金银铜体系（XCPC）</td>
                          <td className="px-4 py-3 text-[#424245]">
                            <code>金奖/金牌</code> &gt; <code>银奖/银牌</code> &gt; <code>铜奖/铜牌</code> &gt; <code>优胜奖</code> &gt; <code>铁牌/未获奖</code>
                          </td>
                        </tr>
                        <tr>
                          <td className="px-4 py-3 font-semibold">一二三等体系（校赛）</td>
                          <td className="px-4 py-3 text-[#424245]">
                            <code>特等奖</code> &gt; <code>一等奖</code> &gt; <code>二等奖</code> &gt; <code>三等奖</code> &gt; <code>优胜奖</code> &gt; <code>未获奖</code>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="rounded-2xl bg-[#F5F5F7] p-5 text-base text-[#424245] space-y-1.5">
                  <div className="font-semibold text-[#1D1D1F]">建议与注意事项</div>
                  <ul className="list-disc pl-5 space-y-1">
                    <li><b>权重建议</b>：按奖项分档的信息粒度较粗，已自动将默认权重调为 <b>0.8</b>（你也可以按赛事重要程度手动改成 0.6 ~ 1.2）。</li>
                    <li><b>包含未获奖参赛者</b>：请把实际参赛但未获奖的队员也列入表格并标为 <code>未获奖</code> 或 <code>铁牌</code>，否则所有人都获奖会导致分档过于集中。</li>
                    <li><b>自定义档位</b>：如果比赛有非标准奖项名，可在表格多加一列 <code>rank</code> 填整数档位（1 最高，同档填相同数字）。</li>
                  </ul>
                </div>
              </>
            )}

            {activeFormat === 'domjudge' && (
              <>
                <div className="space-y-3">
                  <h3 className="text-lg font-semibold">一、从 DOMjudge 导出榜单（推荐 API v4 JSON）</h3>
                  <pre className="overflow-x-auto rounded-2xl bg-[#1D1D1F] p-4 font-mono text-sm leading-relaxed text-[#F5F5F7]">{`DJ_URL="http://10.16.2.20/domjudge"
CID="1"
DJ_USER="admin"
DJ_PASS="你的DOMjudge裁判密码"

curl -fsS -u "\${DJ_USER}:\${DJ_PASS}" "\${DJ_URL}/api/v4/contests/\${CID}/scoreboard?public=false" -o scoreboard.json
curl -fsS -u "\${DJ_USER}:\${DJ_PASS}" "\${DJ_URL}/api/v4/contests/\${CID}/teams" -o teams.json
curl -fsS -u "\${DJ_USER}:\${DJ_PASS}" "\${DJ_URL}/api/v4/contests/\${CID}/groups" -o groups.json`}</pre>
                  <p className="text-sm text-[#6E6E73]">
                    系统自动按 <code>icpc_id → username/members → 队名数字学号</code> 匹配学号，自动剔除全程 0 提交缺考队伍，并将隐藏/Observer 分组标为不计分。若队名里没有学号，切到「AI 生成提示词」让 AI 自动按花名册映射即可。
                  </p>
                </div>
              </>
            )}

            {activeFormat === 'canonical_json' && (
              <>
                <div className="space-y-3">
                  <h3 className="text-lg font-semibold">一、唯一标准格式（Canonical Contest JSON v1）</h3>
                  <p className="text-base text-[#424245]">
                    通过 <code>scoring_mode</code>（<code>icpc</code> / <code>ioi</code> / <code>award</code>）统一承载所有赛制，后台所有导入器最终都会转成该格式入库留档：
                  </p>
                  <pre className="overflow-x-auto rounded-2xl bg-[#1D1D1F] p-4 font-mono text-sm leading-relaxed text-[#F5F5F7]">{`{
  "schema_version": 1,
  "contest_id": "2026-10-18-freshman-r1",
  "title": "2026级新生训练赛 #1",
  "contest_time": "2026-10-18T14:00:00+08:00",
  "scoring_mode": "icpc",
  "weight": 1.0,
  "is_rated": true,
  "standings": [
    { "student_id": "2026010001", "name": "张三", "rank": 1, "solved": 6, "penalty": 412, "is_rated": true }
  ]
}`}</pre>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#0071E3]/[0.06] px-5 py-4">
              <div className="space-y-1">
                <div className="text-base font-semibold text-[#1D1D1F]">
                  直接复制下方提示词发给任意 AI（ChatGPT / Claude / DeepSeek / Gemini）
                </div>
                <p className="text-sm text-[#424245]">
                  发送提示词后再把任意原始表格、获奖名单或截图丢给 AI，保存 AI 生成的代码块即可直接上传预览导入。
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-[#1D1D1F] shadow-xs">
                  <input
                    type="checkbox"
                    checked={includeRoster}
                    onChange={(e) => setIncludeRoster(e.target.checked)}
                    className="h-4 w-4 accent-[#0071E3]"
                  />
                  <Users className="h-4 w-4 text-[#0071E3]" />
                  自动附带本队学号花名册（{users.filter((u) => u.student_id).length} 人）
                </label>

                <CopyPromptButton text={promptText} />
              </div>
            </div>

            <pre className="max-h-[460px] overflow-auto whitespace-pre-wrap rounded-2xl bg-[#1D1D1F] p-5 font-mono text-sm leading-relaxed text-[#F5F5F7]">
              {promptText}
            </pre>
          </div>
        )}
      </div>
    </section>
  )
}
