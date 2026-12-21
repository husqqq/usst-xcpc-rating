import { useState } from 'react'
import { Download } from 'lucide-react'
import { downloadTextFile } from '../utils/downloadTextFile'
import { CopyPromptButton, ImportGuideHeader } from './ImportGuideControls'
import { btn } from './SheetControls'
const examples = [
  ['USSTOJ', 'http://10.16.2.20:8080/p/P1001', 'P1001 / usstoj:P1001'],
  ['Codeforces', 'https://codeforces.com/problemset/problem/1900/C', 'CF1900C'],
  ['AtCoder', 'https://atcoder.jp/contests/abc350/tasks/abc350_d', 'abc350_d'],
  ['牛客', 'https://ac.nowcoder.com/acm/problem/274123', 'NC274123'],
]
const sample = '## 基础练习\nP1001 | 1600 | 热身\nCF1900C | 树上搜索\n\n## 进阶练习\nabc350_d\nNC274123'
const prompt = [
  '请把以下洛谷（Luogu）、VJudge、Markdown、Excel 或 PDF 题单转换为 USST XCPC 智能导入纯文本。只输出可导入内容，不加代码围栏、序号或解释。保留原顺序与章节，章节行写 ## 章节名。每行一题，使用原平台 URL 或下列简写之一。',
  ...examples.map((x) => x.join(' · ')),
  '可在题号后添加 | 难度 | 备注 或 | 备注。仅保留明确给出的 100–4000 整数难度，不猜测难度，不将 AtCoder Score 当作难度。备注保持单行且不含竖线。跳过无法还原到这四个平台的题目，按原题号去重。',
  '格式示例',
  sample,
  '待转换题单如下',
].join('\n')
export function SheetImportGuide() {
  const [mode, set] = useState<'human' | 'ai'>('human')
  return (
    <section className="apple-card overflow-hidden">
      <ImportGuideHeader title="题单导入帮助" mode={mode} onChange={set} />
      {mode === 'human' ? (
        <div className="grid gap-6 p-6 lg:grid-cols-[1.25fr_1fr]">
          <div className="space-y-4 text-sm">
            <p>
              每行一题，粘贴完整链接或任一简写。用 <code>## 章节名</code> 开始新章节，首个章节前的题目不分组。
            </p>
            {examples.map(([name, url, key]) => (
              <div className="break-all" key={name}>
                <strong>{name}</strong> · <code>{key}</code>
                <div className="text-[#6E6E73]">{url}</div>
              </div>
            ))}
            <p>
              题号后可加「 | 难度 | 备注」或「 | 备注」。未定级题目可在预览或题单页填写 100–4000
              的整数难度。手动难度优先，对所有题单生效。
            </p>
          </div>
          <div className="space-y-4">
            <pre className="rounded-2xl bg-[#F5F5F7] p-5 text-sm whitespace-pre-wrap">{sample}</pre>
            <button
              className={btn}
              onClick={() => downloadTextFile('题单示例.txt', sample, 'text/plain;charset=utf-8')}
            >
              <Download size={16} />
              下载示例
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 p-6">
          <CopyPromptButton text={prompt} />
          <pre className="rounded-2xl bg-[#F5F5F7] p-5 text-sm whitespace-pre-wrap break-all">{prompt}</pre>
        </div>
      )}
    </section>
  )
}
