# 题单、USSTOJ 与练习分接口

下列路径均相对 `/api`。管理接口使用管理员 Bearer token。时间字段为 ISO 8601 字符串，贡献事件的 `ac_time` 为 Unix 秒。可选身份接口未登录时个人进度为零。

## 题单

| 方法和路径 | 输入 | 输出 |
|---|---|---|
| GET /sheets | 查询参数 include_unpublished 默认为 false，仅管理员可查看草稿 | Sheet[] |
| GET /sheets/{slug} | 草稿仅管理员可访问 | Detail |
| POST /admin/sheets | SheetEdit，必填 slug、title | Detail |
| PATCH /admin/sheets/{sheet_id} | 部分 SheetEdit | Detail |
| DELETE /admin/sheets/{sheet_id} | 无 | `{ok:true}` |
| POST /admin/sheets/parse-import | `{text:string}` | `{items:Preview[]}` |
| PUT /admin/sheets/{sheet_id}/items | `{items:ItemInput[],recalculate?:boolean}` | Detail 加 recalculated_users |
| POST /admin/sheets/{sheet_id}/items/append | 同上，已存在的题目不重复添加 | Detail 加 recalculated_users |
| GET /admin/problems | 可选 platform、q、unrated_only、offset=0、limit=100（1–500） | `{total:number,items:(ProblemData & {id:number})[]}` |
| PATCH /admin/problems/{problem_id}/difficulty | `{manual_difficulty:number|null,recalculate?:boolean}` | ProblemData 加 id、recalculated_users |

题单条目按请求数组顺序保存，从 0 起编号。追加时排在末尾。传入预览结果前过滤无效行。传 problem_id 时复用题库记录。手填难度为 100–4000 的整数，影响所有题单和所有队员。条目写入时省略或传 null 保留原难度，清除时使用专门的难度 PATCH。recalculate 默认为 true。effective_points 和 suggested_points 表示当前难度档位对应的分数，实际入账还需通过赛季、互斥和上限检查。

```ts
type Platform = "codeforces" | "atcoder" | "nowcoder" | "hydro"
type SheetEdit = {
  slug: string, title: string, summary?: string, tags?: string[],
  description_md?: string, sort_order?: number, is_published?: boolean
}
type Sheet = Required<Omit<SheetEdit,"description_md">> & {
  id: number, total_count: number, solved_count: number,
  created_at: string, updated_at: string
}
type ProblemData = {
  problem_id: number, platform: Platform, problem_key: string, title: string, url: string,
  contest_external_id: string|null, official_difficulty: number|null, official_score: number|null,
  manual_difficulty: number|null, effective_points: number
}
type Item = ProblemData & {
  id: number, section_name: string, sort_order: number, note: string,
  team_solved_count: number, solved: boolean, first_ac_at: string|null
}
type Detail = Sheet & {description_md:string, items:Item[]}
type Preview = {
  valid: boolean, error: string|null, section_name: string, note: string,
  platform: Platform|null, problem_key: string|null, title: string, url: string,
  official_difficulty: number|null, official_score: number|null, manual_difficulty: number|null,
  suggested_points: number, problem_id?: number, contest_external_id?: string|null,
  tags?: string[], effective_points?: number
}
type ItemInput = Partial<Omit<ProblemData,"effective_points">> &
  ({problem_id:number} | {platform:Platform,problem_key:string}) &
  {section_name?:string,note?:string,tags?:string[]}
```

## 外部账号与练习分

- PUT /profile/handles 接收完整的 `{cf_handles,atcoder_handles,nowcoder_handles,hydro_handles,verify_online?}`，各平台使用字符串数组，空数组解绑。也接受对应单数 handle。省略平台会清空该平台绑定。返回 ExternalRatingOut[]。
- POST /profile/refresh-external 返回 ExternalRatingOut[]。POST /profile/practice-sync 可传 `{platforms:Platform[]}`，沿用已有任务响应。Hydro 仅读取提交和题目。
- PATCH /admin/users/{student_id} 支持 hydro_handle、hydro_handles、clear_hydro_handle，返回 UserSummary。UserSummary 增加 hydro_handle 和 hydro_handles，训练统计增加 hydro_solved。
- POST /admin/sync-external 查询参数 include_history 和 only_active 默认 true，返回各平台名到 `{total,ok,failed}` 的映射，另有顶层数字 practice_recalculated_users。POST /admin/practice-rating/recalculate 返回 `{users_count:number}`。
- GET /practice-rating/config 和 GET、PUT /admin/practice-rating/config 使用原配置结构，新增 problem_practice_enabled、problem_daily_cap、rating_difficulty_steps、atcoder_score_steps。两组区间均为 `{min_value:number,max_value:number|null,points:number}[]`，左闭右开。各上限和 points 接受非负 0.1 倍数。PUT 提交完整配置。
- GET /users/{student_id} 的 practice_summary 增加 problems_scored_count 和 problem_daily_cap。contributions 按 source 区分 contest 与 problem。历史冻结账本缺失 source 时按 contest 展示。单题贡献包含 id、platform、problem_key、title、url、effective_difficulty、official_score、is_manual_difficulty、ac_time、ac_date、week_key、raw_points、matched_label。
