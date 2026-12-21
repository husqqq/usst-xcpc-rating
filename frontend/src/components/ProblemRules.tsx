import type { ProblemRules } from '../types'
import { roundDeci, formatDeciNumber } from '../utils/practiceRating'
import { card, field, link, bar } from './SheetControls'
const tables = [
  ['rating_difficulty_steps', 'CF / 牛客 / USSTOJ 统一标尺'],
  ['atcoder_score_steps', 'AtCoder 官方 Score 标尺'],
] as const
export function ProblemRulesCard({
  config,
  change,
}: {
  config: ProblemRules
  change?: (patch: Partial<ProblemRules>) => void
}) {
  return (
    <section className={card + ' text-sm'}>
      <h3 className="text-lg font-semibold">单题难度训练分规则（0.1 分步长 · 与线上赛严格互斥）</h3>
      <p className="rounded-2xl bg-blue-50 p-4 text-blue-900">
        首次 AC
        必须在当前赛季内。本赛季启用训练分的线上赛题目不再计单题分。管理员手设难度优先，按统一标尺计分。已发布题单中的题目若不足最低档，按题单保底分计。区间包含下限，不含上限。
      </p>
      <div className={bar}>
        {change ? (
          <>
            <label>
              <input
                type="checkbox"
                checked={config.problem_practice_enabled}
                onChange={(e) => change({ problem_practice_enabled: e.target.checked })}
              />{' '}
              启用单题训练分
            </label>
            <label>
              题单保底分{' '}
              <input
                type="number"
                min="0"
                step="0.1"
                className={field + ' w-24'}
                value={config.sheet_min_points ?? 0.1}
                onChange={(e) =>
                  change({ sheet_min_points: Math.max(0, roundDeci(Number(e.target.value) || 0)) })
                }
              />
            </label>
            <label>
              单题日上限{' '}
              <input
                type="number"
                min="0"
                step="0.1"
                className={field + ' w-64'}
                placeholder="不单独限制，共享全局日上限"
                value={config.problem_daily_cap ?? ''}
                onChange={(e) =>
                  change({ problem_daily_cap: e.target.value === '' ? null : roundDeci(+e.target.value) })
                }
              />
            </label>
          </>
        ) : (
          <p>
            {config.problem_practice_enabled ? '已启用' : '已停用'}
            {(config.sheet_min_points ?? 0.1) > 0
              ? ' · 题单保底 +' + formatDeciNumber(config.sheet_min_points ?? 0.1) + ' 分'
              : ''}
            {' · '}
            {config.problem_daily_cap == null
              ? '共享全局日上限'
              : '单题日上限 ' + config.problem_daily_cap + ' 分'}
          </p>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        {tables.map(([k, title]) => {
          const rows = config[k]
          return (
            <div key={k}>
              <h4 className="mb-3 font-semibold">{title}</h4>
              <table className="w-full table-fixed text-left text-sm [&_td]:py-1">
                <thead>
                  <tr>
                    <th>下限</th>
                    <th>上限</th>
                    <th>分值</th>
                    {change && <th className="w-12" />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      {(['min_value', 'max_value', 'points'] as const).map((key) => (
                        <td key={key}>
                          {change ? (
                            <input
                              aria-label={key}
                              className={field + ' w-[95%]'}
                              type="number"
                              min="0"
                              step={key === 'points' ? '0.1' : '1'}
                              placeholder="无上限"
                              value={r[key] ?? ''}
                              onChange={(e) => {
                                const v = e.target.value
                                change({
                                  [k]: rows.map((x, j) =>
                                    j !== i
                                      ? x
                                      : {
                                          ...x,
                                          [key]:
                                            key === 'points'
                                              ? roundDeci(+v)
                                              : key === 'max_value' && !v
                                                ? null
                                                : Math.round(+v),
                                        }
                                  ),
                                })
                              }}
                            />
                          ) : key === 'points' ? (
                            '+' + formatDeciNumber(r.points)
                          ) : (
                            (r[key] ?? '无上限')
                          )}
                        </td>
                      ))}
                      {change && (
                        <td>
                          <button
                            className={link}
                            type="button"
                            onClick={() => change({ [k]: rows.filter((_, j) => i !== j) })}
                          >
                            删除
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {change && (
                <button
                  type="button"
                  className={link + ' mt-2'}
                  onClick={() =>
                    change({
                      [k]: [...rows, { min_value: rows.at(-1)?.max_value ?? 0, max_value: null, points: 0.1 }],
                    })
                  }
                >
                  添加区间 · 上限留空表示无上限
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
