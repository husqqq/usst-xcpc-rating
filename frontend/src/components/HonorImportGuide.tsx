import { useState } from 'react'
import { Download } from 'lucide-react'
import type { HonorCategory } from '../types'
import { downloadTextFile } from '../utils/downloadTextFile'
import { CopyPromptButton, ImportGuideHeader } from './ImportGuideControls'

const SAMPLE_XCPC = `赛事类型,比赛名称,年月,奖项,队员学号,队名,过题数,总题数,总排名,总队数,正式排名,正式队数,冠亚季军
区域赛,2025 ICPC 亚洲区域赛（上海站）,2025-11,金奖,2026010001|2026010002|2026010003,USST_Aurora,9,13,18,320,15,280,
邀请赛,2025 CCPC 全国邀请赛（武汉站）,2025-05,金奖,2026010001|2026010002,USST_Spark,10,12,5,260,4,240,季军
市赛,2025 上海市大学生程序设计竞赛,2025-06,银奖,2026010001|2026010002,USST_Nova,7,12,28,180,25,165,`

const SAMPLE_GPLT = `比赛名称,年月,国一分数线,国二分数线,国三分数线,奖项,学号,分数
2025 团体程序设计天梯赛,2025-04,235,195,155,国一,2026010001,258
2025 团体程序设计天梯赛,2025-04,235,195,155,国二,2026010002,214`

const SAMPLE_LANQIAO = `赛段,比赛名称,年月,奖项,学号,组别
国赛,第十六届蓝桥杯全国总决赛,2025-06,国一,2026010001,C/C++ A组
省赛,第十六届蓝桥杯上海赛区省赛,2025-04,省一,2026010002,Python A组`

const SAMPLES: Record<HonorCategory, { label: string; filename: string; cols: string; text: string }> = {
  xcpc: {
    label: 'XCPC（12~13 列）',
    filename: 'usst_honors_xcpc.csv',
    cols: '赛事类型, 比赛名称, 年月, 奖项, 队员学号(|分隔), 队名, 过题数, 总题数, 总排名, 总队数, 正式排名, 正式队数, [可选]冠亚季军',
    text: SAMPLE_XCPC,
  },
  gplt: {
    label: '天梯赛（8 列）',
    filename: 'usst_honors_gplt.csv',
    cols: '比赛名称, 年月, 国一分数线, 国二分数线, 国三分数线, 奖项, 学号, 分数',
    text: SAMPLE_GPLT,
  },
  lanqiao: {
    label: '蓝桥杯（6 列）',
    filename: 'usst_honors_lanqiao.csv',
    cols: '赛段, 比赛名称, 年月, 奖项, 学号, 组别',
    text: SAMPLE_LANQIAO,
  },
}

const AI_PROMPT = `请把我提供的获奖公示文件、PDF、Excel 表格或截图，整理成 USST XCPC Rating 管理后台「荣誉管理 → CSV 批量导入」可直接使用的标准 CSV。如果我还没有提供原始材料和学号对照表，请先向我索取。

请按赛事类别分别输出独立的 CSV 代码块（不要把不同类别混在同一个代码块里）：

【类别一：XCPC（13 列，第 13 列冠亚季军可选）】
表头：赛事类型,比赛名称,年月,奖项,队员学号,队名,过题数,总题数,总排名,总队数,正式排名,正式队数,冠亚季军
规则：
1. 赛事类型只能是：区域赛、邀请赛、市赛。
2. 年月必须为 YYYY-MM（如 2025-11）。
3. 奖项只能是：金奖、银奖、铜奖（不录入优胜奖/铁牌/打星未获奖记录）。
4. 队员学号为 1~3 名队员的 10 位学号，用竖线 | 连接，不要加空格（例如 2026010001|2026010002）。
5. 过题数、总题数、总排名、总队数、正式排名、正式队数均为整数，且 过题数 <= 总题数、总排名 <= 总队数、正式排名 <= 正式队数。
6. 冠亚季军列（可选，按校排或实际颁发的冠亚季军奖杯填写）：仅填 冠军 / 亚军 / 季军，非冠亚季军留空（系统不再按正式排名 1/2/3 自动判定）。
7. 若队名包含英文逗号，请用英文双引号包裹该字段。

【类别二：天梯赛 GPLT（固定 8 列，仅个人国家级奖）】
表头：比赛名称,年月,国一分数线,国二分数线,国三分数线,奖项,学号,分数
规则：
1. 仅录入个人国家级奖项（国一、国二、国三），忽略团队奖和省级奖。
2. 同一场比赛的国一/国二/国三分数线必须完全一致，且满足 国一分数线 >= 国二分数线 >= 国三分数线。
3. 学号为单名队员的 10 位学号，分数为非负整数。

【类别三：蓝桥杯（固定 6 列）】
表头：赛段,比赛名称,年月,奖项,学号,组别
规则：
1. 赛段只能是：国赛、省赛。
2. 国赛奖项只能是 国一/国二/国三；省赛奖项只能是 省一/省二/省三。
3. 学号为单名队员的 10 位学号。
4. 组别必须严格匹配以下 6 种之一：C/C++ A组、C/C++ B组、Java A组、Java B组、Python A组、Python B组。

【通用校验要求】
- 学号必须按文本保留全部 10 位数字（含前导零），绝不猜测或编造学号。
- 无法确定学号、缺必填字段（如天梯赛分数线或 XCPC 排名/队数）或信息存疑的记录，不要放入 CSV 代码块，而是在代码块外单独列出「待核对清单」并说明原因。

格式示例（仅示范，切勿混入实际输出）：
--- XCPC ---
${SAMPLE_XCPC}

--- 天梯赛 GPLT ---
${SAMPLE_GPLT}

--- 蓝桥杯 ---
${SAMPLE_LANQIAO}`

export function HonorImportGuide() {
  const [mode, setMode] = useState<'human' | 'ai'>('human')
  const [sampleTab, setSampleTab] = useState<HonorCategory>('xcpc')
  const activeSample = SAMPLES[sampleTab]

  return (
    <section className="apple-card overflow-hidden" aria-label="荣誉导入帮助">
      <ImportGuideHeader title="荣誉导入帮助" mode={mode} onChange={setMode} />
      {mode === 'human' ? (
        <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[1.25fr_1fr]">
          <ol className="list-decimal space-y-2.5 pl-5 text-base leading-relaxed text-[#424245] marker:font-semibold">
            <li>
              <strong>按三大类分开导入。</strong>支持 <strong>XCPC</strong>（区域赛 / 邀请赛 / 市赛）、<strong>天梯赛 GPLT</strong>（仅个人国一/国二/国三）与 <strong>蓝桥杯</strong>（国赛 / 省赛）。请先在上方选择对应赛事类别，再粘贴文本或上传 UTF-8 编码的 <code>.csv</code> 文件（支持自动跳过首行表头及 <code>#</code> 注释行）。
            </li>
            <li>
              <strong>XCPC 规则。</strong>仅录入金奖/银奖/铜奖；1~3 名队员学号用 <code>|</code> 连接；由于冠亚季军常按校排评选，不再按正式排名 1~3 自动判断，可在第 13 列填写<strong>冠军 / 亚军 / 季军</strong>（留空则无，兼容旧 12 列格式），也可在解析预览表中直接下拉选择。
            </li>
            <li>
              <strong>天梯赛规则。</strong>同一场比赛需填写一致的<strong>国一 / 国二 / 国三分数线</strong>（国一 ≥ 国二 ≥ 国三），仅记录个人国家级获奖及个人分数。
            </li>
            <li>
              <strong>蓝桥杯规则。</strong>国赛对应国一~国三，省赛对应省一~省三；组别固定为 <code>C/C++ A组</code>、<code>C/C++ B组</code>、<code>Java A组</code>、<code>Java B组</code>、<code>Python A组</code>、<code>Python B组</code> 六种之一。
            </li>
            <li>
              <strong>先预览后入库。</strong>点击「解析并预览」后，系统会校验全部字段、匹配队员学号并提示逐行错误；确认无误后点击「确认导入」即可一次性写入，并即时同步到「荣誉」页与队员个人主页。
            </li>
          </ol>

          <div className="min-w-0 space-y-3 rounded-2xl bg-[#F5F5F7] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-full bg-black/[0.06] p-0.5">
                {(['xcpc', 'gplt', 'lanqiao'] as HonorCategory[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSampleTab(cat)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                      sampleTab === cat
                        ? 'bg-white text-[#1D1D1F] shadow-xs'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    {SAMPLES[cat].label}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[#6E6E73]">
              列顺序：<span className="font-mono text-[#424245]">{activeSample.cols}</span>
            </p>
            <pre className="overflow-x-auto rounded-xl bg-white p-3 font-mono text-xs leading-6 text-[#1D1D1F]">
              {activeSample.text}
            </pre>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  activeSample.filename,
                  '\ufeff' + activeSample.text + '\n',
                  'text/csv;charset=utf-8'
                )
              }
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium text-[#0071E3] shadow-xs hover:bg-blue-50"
            >
              <Download size={16} />
              下载示例模板（{activeSample.filename}）
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-base text-[#424245]">
              复制下方提示词，连同官方获奖公示（PDF / Excel / 截图）与队员学号表一起发给 AI；核对「待核对清单」后，将生成的 CSV 代码块直接粘贴到上方导入框即可。
            </p>
            <CopyPromptButton text={AI_PROMPT} />
          </div>
          <pre className="max-h-[420px] overflow-auto rounded-2xl bg-[#1D1D1F] p-5 font-mono text-sm leading-relaxed whitespace-pre-wrap text-[#F5F5F7]">
            {AI_PROMPT}
          </pre>
        </div>
      )}
    </section>
  )
}
