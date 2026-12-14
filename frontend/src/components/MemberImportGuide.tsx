import { useState } from 'react'
import { Download } from 'lucide-react'
import { downloadTextFile } from '../utils/downloadTextFile'
import { CopyPromptButton, ImportGuideHeader } from './ImportGuideControls'

const sample = `2026010001,张三,2026级
0123456789,李四,2025级
2026010003,王五`

const prompt = `请把我提供的表格、截图或文本整理成 USST XCPC Rating 管理后台可直接粘贴的队员名单。如果还没有收到原始名单，请先让我提供名单。

输出格式
1. 每人一行，用英文逗号分隔，依次为学号、姓名、入学年级。年级缺失时只输出学号和姓名。不要表头、序号、引号、空行、合计行或其他列。
2. 学号按文本处理，必须恰好是 10 个半角数字（0–9），保留前导零。不要猜测、补零或截断。遇到缺失、位数错误、科学计数法、小数或图片辨认不清的学号，移到待核对名单。
3. 姓名必填，最长 128 个字符，保留原文。年级最长 32 个字符，明确的入学年份统一写为“2026级”这样的格式。不要根据学号或毕业年份推断年级。去掉字段两端空白。姓名或年级内含逗号、制表符或换行时，移到待核对名单。
4. 按学号去重。相同学号且资料一致时保留第一条。相同学号对应不同姓名或年级时，整组移到待核对名单。同名不同学号分别保留。如果我提供了已建号名单，跳过已有学号，并单独说明冲突。
5. 按原顺序输出可导入记录，每个纯文本代码块最多 500 人。只在代码块外列出待核对的原始行号、原因和跳过数量。没有有效记录时只说明原因。不要输出密码、联系方式或其他无关信息。

格式示例（仅示范，不能混入实际输出）
${sample}`

export function MemberImportGuide() {
  const [mode, setMode] = useState<'human' | 'ai'>('human')
  return (
    <section className="apple-card overflow-hidden" aria-label="队员导入帮助">
      <ImportGuideHeader title="队员导入帮助" mode={mode} onChange={setMode} />
      {mode === 'human' ? (
        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1.5fr_1fr]">
          <ol className="list-decimal space-y-2.5 pl-5 text-[15px] leading-relaxed text-[#424245] marker:font-semibold">
            <li>
              <strong>整理名单。</strong>学号和姓名必填，入学年级选填。Excel 学号列先设为文本，保留全部 10 位数字。姓名最多 128 个字符，年级最多 32 个字符。
            </li>
            <li>
              <strong>粘贴数据。</strong>从 Excel 复制数据行，跳过表头，粘贴到上方批量建号框。也可以用中英文逗号或制表符分列。每次最多创建 500 个账号。
            </li>
            <li>
              <strong>核对再生成。</strong>已有学号会跳过，同批重复只取首条有效记录。若姓名不同，先核对再提交。跳过的行会留在输入框里，方便修正。
            </li>
            <li>
              <strong>保存初始密码。</strong>批量建号会随机生成密码，请在刷新前复制，分别发给对应队员。单个建号也可以自定 6 至 128 位的密码。
            </li>
          </ol>
          <div className="min-w-0 space-y-3 rounded-2xl bg-[#F5F5F7] p-4">
            <p className="font-semibold">学号、姓名、年级</p>
            <pre className="overflow-x-auto rounded-xl bg-white p-3 font-mono text-sm leading-6">{sample}</pre>
            <button
              type="button"
              onClick={() => downloadTextFile('usst_members.txt', sample + '\n', 'text/plain;charset=utf-8')}
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-[15px] font-medium text-[#0071E3] shadow-xs hover:bg-blue-50"
            >
              <Download size={16} />下载示例名单（.txt）
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[15px] text-[#424245]">把提示词和原始名单交给 AI，核对结果后，只复制代码块内的名单到批量建号框。</p>
            <CopyPromptButton text={prompt} />
          </div>
          <pre className="max-h-96 overflow-auto rounded-2xl bg-[#1D1D1F] p-5 font-mono text-sm leading-relaxed whitespace-pre-wrap text-[#F5F5F7]">{prompt}</pre>
        </div>
      )}
    </section>
  )
}
