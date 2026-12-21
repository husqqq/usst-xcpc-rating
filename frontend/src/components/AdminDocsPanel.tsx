import { SheetImportGuide } from "./SheetImportGuide"
import { BookOpen, Award, FileSpreadsheet, Terminal, Users } from 'lucide-react'
import type { AdminMember } from '../types'
import { HonorImportGuide } from './HonorImportGuide'
import { ImportHelpGuide, type ImportFormatType } from './ImportHelpGuide'
import { McpApiGuide } from './McpApiGuide'
import { MemberImportGuide } from './MemberImportGuide'

export type AdminDocSection = 'contests' | 'members' | 'honors' | 'sheets' | 'mcp'

interface AdminDocsPanelProps {
  section: AdminDocSection
  onSelectSection: (section: AdminDocSection) => void
  activeImportFormat: ImportFormatType
  onSelectImportFormat: (fmt: ImportFormatType) => void
  users: AdminMember[]
}

const DOC_TABS: {
  id: AdminDocSection
  label: string
  desc: string
  icon: typeof FileSpreadsheet
}[] = [
  {
    id: 'contests',
    label: '比赛导入文档',
    desc: 'ICPC / IOI / 奖项 / DOMjudge / 标准 JSON 及仅姓名匹配说明',
    icon: FileSpreadsheet,
  },
  {
    id: 'members',
    label: '队员建号文档',
    desc: '10 位学号格式规范、批量粘贴与 AI 整理提示词',
    icon: Users,
  },
  {
    id: 'honors',
    label: '荣誉导入文档',
    desc: 'XCPC（含独立冠亚季军）/ 天梯赛 / 蓝桥杯 CSV 模板与提示词',
    icon: Award,
  },
  {
    id:'sheets',label:'题单导入文档',desc:'章节、题号简写、难度与 AI 转换提示词',icon:BookOpen,
  }, {
    id: 'mcp',
    label: 'MCP & API 文档',
    desc: '管理员 MCP 接入配置、32 个工具清单与 REST API 速查',
    icon: Terminal,
  },
]

export function AdminDocsPanel({
  section,
  onSelectSection,
  activeImportFormat,
  onSelectImportFormat,
  users,
}: AdminDocsPanelProps) {
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {DOC_TABS.map((item) => {
          const Icon = item.icon
          const active = section === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              aria-pressed={active}
              className={`flex flex-col items-start gap-2 rounded-3xl border p-4 text-left transition-all ${
                active
                  ? 'border-[#0071E3] bg-[#0071E3]/[0.06] shadow-xs'
                  : 'border-black/[0.08] bg-white hover:border-black/15 hover:bg-[#FAFAFC]'
              }`}
            >
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-2xl ${
                  active ? 'bg-[#0071E3] text-white' : 'bg-black/[0.05] text-[#424245]'
                }`}
              >
                <Icon size={18} />
              </span>
              <div>
                <div className={`text-base font-semibold ${active ? 'text-[#0071E3]' : 'text-[#1D1D1F]'}`}>
                  {item.label}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#6E6E73]">{item.desc}</p>
              </div>
            </button>
          )
        })}
      </div>

      {section === 'contests' && (
        <ImportHelpGuide
          activeFormat={activeImportFormat}
          onSelectFormat={onSelectImportFormat}
          users={users}
        />
      )}
      {section === 'members' && <MemberImportGuide />}
      {section === 'honors' && <HonorImportGuide />}
      {section === 'sheets' && <SheetImportGuide />}
      {section === 'mcp' && <McpApiGuide />}
    </div>
  )
}
