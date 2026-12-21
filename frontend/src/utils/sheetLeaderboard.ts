import type { Item, SheetSolver } from '../types'
import { roundDeci } from './practiceRating'

type Row = Omit<SheetSolver, 'first_ac_at'> & {
  rank: number
  solvedCount: number
  totalCount: number
  completionPct: number
  earnedPoints: number
  acByItemId: Record<number, true>
}

function compareScore(a: Row, b: Row) {
  return b.solvedCount - a.solvedCount || b.earnedPoints - a.earnedPoints
}

export function rankSolvers(items: Item[]) {
  const members = new Map<string, Row>()
  for (const item of items) {
    item.solvers?.forEach(({ first_ac_at: _ac, ...member }) => {
      let row = members.get(member.student_id)
      if (!row) {
        row = {
          ...member,
          rank: 0,
          solvedCount: 0,
          totalCount: items.length,
          completionPct: 0,
          earnedPoints: 0,
          acByItemId: {},
        }
        members.set(member.student_id, row)
      }
      row.solvedCount++
      row.earnedPoints += item.effective_points
      row.acByItemId[item.id] = true
    })
  }
  const rows = [...members.values()]
  for (const row of rows) {
    row.earnedPoints = roundDeci(row.earnedPoints)
    row.completionPct = (100 * row.solvedCount) / row.totalCount
  }
  rows.sort((a, b) => compareScore(a, b) || a.student_id.localeCompare(b.student_id))
  rows.forEach((row, i) => {
    row.rank = i && !compareScore(row, rows[i - 1]) ? rows[i - 1].rank : i + 1
  })
  return rows
}
