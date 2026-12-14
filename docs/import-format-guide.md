# 统一榜单导入格式规范与转换指南（DOMjudge & Excel）

本文档借鉴了 [greenthree/usts-rating](https://github.com/greenthree/usts-rating) 中 `scripts/import_contest.py` 与 `scripts/validate_data.py` 的「多源转唯一标准格式 + 严格前置校验」工程实践，定义了本系统**唯一的标准比赛导入格式**，并详细说明如何将 **DOMjudge 导出数据** 和 **Excel 表格** 转换为该格式并导入后台。

---

## 1. 为什么采用「唯一标准格式」？

```mermaid
flowchart LR
    A["DOMjudge\nscoreboard.json + teams.json\n或 results.tsv"] --> C["转换器\nconvert_contest.py\n(或后台上传自动转换)"]
    B["Excel / CSV\n(.xlsx / .csv)"] --> C
    C --> D["唯一标准导入文件\n*.contest.json (Schema v1)"]
    D --> E["管理员后台预览校验\n账号匹配 / 重名检查 / 并列检查"]
    E --> F["入库 + 赛季全量回放重算"]
```

- **解耦**：算分引擎和数据库入库只对接**一种**严格校验过的 JSON Schema，不关心比赛是在 DOMjudge、Excel 还是未来的 VJudge/牛客上打的。
- **可审计、可重放**：每场比赛原始的标准 JSON 会完整保存在数据库 `contests.raw_import_json` 中，随时可导出、修正或重新导入。
- **零门槛落地**：管理员既可以在本地用命令行脚本把 DOMjudge / Excel 转成 `.contest.json` 后上传，也可以在网页后台直接上传源文件和选定格式，由后端调用同一套转换逻辑生成标准 JSON 并在界面预览确认。

---

## 2. 唯一标准导入格式规范（Canonical Contest JSON v1）

### 2.1 JSON 完整示例

文件编码统一为 **UTF-8（无 BOM）**，扩展名推荐 `.contest.json`（或 `.json`）：

```json
{
  "schema_version": 1,
  "contest_id": "2026-10-18-freshman-r1",
  "title": "2026级新生训练赛 #1",
  "contest_time": "2026-10-18T14:00:00+08:00",
  "source": "domjudge",
  "weight": 1.0,
  "standings": [
    {
      "student_id": "202601001",
      "name": "张三",
      "rank": 1,
      "solved": 6,
      "penalty": 412,
      "is_rated": true
    },
    {
      "student_id": "202601002",
      "name": "李四",
      "rank": 2,
      "solved": 5,
      "penalty": 380,
      "is_rated": true
    },
    {
      "student_id": "202601003",
      "name": "王五",
      "rank": 2,
      "solved": 5,
      "penalty": 380,
      "is_rated": true
    },
    {
      "student_id": "202601099",
      "name": "*学长打星",
      "rank": 4,
      "solved": 7,
      "penalty": 290,
      "is_rated": false
    }
  ]
}
```

### 2.2 字段校验规则

| 字段路径 | 类型 | 必填 | 说明与校验规则 |
| :--- | :--- | :---: | :--- |
| `schema_version` | `int` | 是 | 固定为 `1` |
| `contest_id` | `string` | 是 | 全局唯一标识（仅允许 `a-z0-9_-`），推荐 `YYYY-MM-DD-slug` |
| `title` | `string` | 是 | 比赛展示名称（非空） |
| `contest_time` | `string` | 是 | ISO-8601 带时区时间（如 `2026-10-18T14:00:00+08:00`），决定全量回放先后顺序 |
| `source` | `string` | 否 | 来源标记：`domjudge` / `excel` / `manual` |
| `weight` | `float` | 否 | 赛事权重，默认 `1.0`（范围 `0.1 ~ 3.0`） |
| `standings` | `array` | 是 | 参赛记录列表，至少包含 2 条 `is_rated: true` 记录才参与算分 |
| `standings[].student_id` | `string` | 是 | **全局唯一匹配键（学号）**：严格对应系统内队员的 `student_id`，必须先由 `admin` 生成（兼容别名 `identifier`） |
| `standings[].name` | `string` | 否 | 原始榜单上的姓名/队名，仅用于后台导入预览核对，不作为唯一主键 |
| `standings[].rank` | `int \| null` | 否 | 名次（从 1 开始，允许并列）。若为 `null`，导入器自动按 `(solved DESC, penalty ASC)` 计算标准竞赛并列排名（`1, 2, 2, 4`） |
| `standings[].solved` | `int` | 是 | 过题数（`>= 0`） |
| `standings[].penalty` | `int` | 是 | 总罚时，单位统一为**分钟**（`>= 0`） |
| `standings[].is_rated` | `bool` | 否 | 默认 `true`；若为 `false`（如学长打星、作弊取消成绩、缺席未交），仅保留成绩展示，不参与 Elo-MMR 算分 |

### 2.3 关键边界规则（防踩坑）

1. **禁止重复选手**：同一份 `standings` 中不允许出现两个相同的 `student_id`，校验器直接拦截报错。
2. **账号预检**：如果 `student_id` 在系统 `users` 表中找不到（因为系统关闭了自助注册），后台预览界面会高亮标红「未注册学号」，管理员可选择：
   - 先在后台创建该学号对应的账号（或修正拼写错误的 `student_id`）；
   - 或勾选「忽略该条记录」（例如外校客串人员）。
3. **并列排名统一化**：
   - 当两名 `is_rated = true` 的选手 `solved` 和 `penalty` 完全相同时，即使源文件给了连续名次（如按字母序排了第 2、第 3），标准入库或算分前也应核查并统一为并列区间 `[lo, hi]`，确保完全公平。
   - **关于 0 题选手**：建议统一约定——只交过提交但 0 题的选手算参赛还是完全未提交的缺考人员踢出榜单？**推荐规则**：从 DOMjudge/Excel 导出时，**未产生任何提交（或标为缺考）的账号直接不纳入 `standings`**，避免没来打比赛的新生平白掉分。

---

## 3. 场景一：从 DOMjudge 导出并转换为标准格式

DOMjudge 遵循 ICPC Contest API v4 规范，提供两种常用导出路径。**强烈推荐方式 A（API JSON）**，结构最规范、不易出错。

### 3.1 方式 A：通过 DOMjudge REST API v4 导出（最推荐）

假设你们校内 DOMjudge 地址为 `https://oj.example.edu`，比赛的 Contest ID（可在 Jury 后台 `Contests` 列表看到，例如 `3` 或 `freshman1`）为 `{cid}`。

#### 第 1 步：导出两份 JSON 文件

在终端执行（需使用 Jury/Admin 账号密码，这样能拿到完整的解封终榜和队伍信息）：

```bash
# 设置变量（按实际修改）
DJ_URL="https://oj.example.edu"
CID="3"
DJ_USER="admin"
DJ_PASS="your_jury_password"

# 1. 导出终榜（public=false 表示以裁判视角获取完整解封后的终榜）
curl -fsS -u "${DJ_USER}:${DJ_PASS}" \
  "${DJ_URL}/api/v4/contests/${CID}/scoreboard?public=false" \
  -o scoreboard.json

# 2. 导出队伍元数据（包含 team_id -> 队名 / 学号 / 分组 group_ids）
curl -fsS -u "${DJ_USER}:${DJ_PASS}" \
  "${DJ_URL}/api/v4/contests/${CID}/teams" \
  -o teams.json

# 3. （可选）导出队伍分类（用于自动识别并排除 Observer/Jury/打星组）
curl -fsS -u "${DJ_USER}:${DJ_PASS}" \
  "${DJ_URL}/api/v4/contests/${CID}/groups" \
  -o groups.json
```

> **提示**：如果不方便用命令行，也可以登录 DOMjudge Jury 后台，在顶部打开 `/api/doc`（Swagger 文档页），直接点 `GET /contests/{cid}/scoreboard` 和 `GET /contests/{cid}/teams` 的 **Try it out → Download** 下载这两个 JSON 文件。

#### 第 2 步：了解 DOMjudge JSON 字段映射关系

DOMjudge `scoreboard.json` 结构示例：
```json
{
  "rows": [
    {
      "rank": 1,
      "team_id": "42",
      "score": {
        "num_solved": 6,
        "total_time": 412
      },
      "problems": [
        { "problem_id": "1", "num_judged": 1, "solved": true, "time": 15 }
      ]
    }
  ]
}
```

DOMjudge `teams.json` 结构示例：
```json
[
  {
    "id": "42",
    "icpc_id": "202601001",
    "name": "202601001_张三",
    "display_name": "张三",
    "group_ids": ["3"],
    "members": "202601001"
  }
]
```

**字段映射规范（学习自 `usts-rating` 的 `parse_domjudge` 并针对个人新生赛增强）**：

| 目标字段 | DOMjudge 来源字段与处理逻辑 |
| :--- | :--- |
| `student_id` | 按优先级提取：`icpc_id` → `members` → 从 `name` 正则提取学号（强烈建议在 DOMjudge 创建新生队伍时，直接把 **学号填进 `icpc_id` 或队名前缀**，一劳永逸！） |
| `name` | 优先 `display_name`，否则 `name` |
| `solved` | `row.score.num_solved`（整数） |
| `penalty` | `row.score.total_time`；注意部分 DOMjudge 版本/配置可能输出秒数，若 `total_time > 100000` 自动做 `total_time // 60` 转分钟 |
| `rank` | `row.rank`（过滤掉非正式队伍/零提交队伍后，建议重排并列 rank） |
| `is_rated` | 若该队伍所属 `group_ids` 在「打星/Observer/隐藏」分组，或 `name` 以 `*` 开头，置为 `false` |
| **过滤缺考** | 检查 `row.problems` 中所有题目的 `num_judged + num_pending` 之和；若为 `0`（全程零提交），默认剔除不进入 `standings` |

### 3.2 方式 B：从 DOMjudge Jury 后台导出 `results.tsv`

在 DOMjudge Jury 后台进入 **Import / Export → Export results**，可下载标准的 ICPC `results.tsv`（以制表符 `\t` 分隔，第一行为 `results\t1` 版本头）：

```tsv
results	1
42	1	gold	6	412	285
45	2	silver	5	380	240
```

列顺序依次为：`team_id`、`rank`、`award`、`num_solved`、`total_time`、`last_ac_time`。
由于 `results.tsv` 里只有 `team_id` 没有姓名/学号，需要配合同时导出的 `teams.tsv`（或 `teams.json`）按 `team_id` 关联出 `identifier`。因此**日常仍推荐方式 A 的 JSON 导出**。

---

## 4. 场景二：从 Excel（`.xlsx` / `.csv`）整理并转换为标准格式

如果成绩来自校内自建 OJ、牛客、VJudge、PTA 或人工汇总的签到/成绩表，最常见的是 Excel 表格。

### 4.1 推荐标准 Excel 表头模板

只需保留一张 Sheet（默认读取第一个 Sheet），第一行为表头。转换器支持以下**中英文别名自动识别**（不区分大小写，自动去除首尾空格）：

| 逻辑字段 | 必填 | 支持的表头别名（任选其一即可） | 示例值 |
| :--- | :---: | :--- | :--- |
| **学号（唯一ID）** | **是** | `student_id`、`identifier`、`username`、`学号`、`账号`、`用户名` | `202601001` |
| **姓名** | 否 | `name`、`display_name`、`姓名`、`昵称`、`选手` | `张三` |
| **过题数** | **是** | `solved`、`ac`、`score`、`过题数`、`解题数`、`题数`、`得分` | `5` |
| **罚时** | **是** | `penalty`、`time`、`total_time`、`罚时`、`总罚时`、`总用时` | `380` |
| **排名** | 否 | `rank`、`ranking`、`排名`、`名次`（留空则自动按题数降序+罚时升序算并列排名） | `2` |
| **是否计分** | 否 | `is_rated`、`rated`、`计分`、`是否计分`（或反向列 `打星` / `is_star`） | `true` / `是` / `1` |

示例 Excel 表格：

| 学号 | 姓名 | 过题数 | 罚时 | 是否计分 |
| :--- | :--- | :---: | :---: | :---: |
| 202601001 | 张三 | 6 | 412 | 是 |
| 202601002 | 李四 | 5 | 380 | 是 |
| 202601003 | 王五 | 5 | 380 | 是 |
| 202601099 | *学长 | 7 | 290 | 否 |

> **极简兼容模式**：如果某些历史手工表格**只有排名、没有过题数和罚时**，可将 `solved` 和 `penalty` 留空（转换器填入 `0`），并显式填写 `rank` 列（并在导入时指定 `--use-explicit-rank`），Elo-MMR 算分仅依赖名次顺序，依然能准确结算。

### 4.2 Excel 常见踩坑与转换器自动防呆

1. **学号被 Excel 存成数字/浮点数**：例如 `openpyxl` 读取数字格式单元格时 `202601001` 可能变成 `202601001.0` 或科学计数法 `2.02601e+11`。
   - **人工建议**：在 Excel 中将学号列单元格格式设为「文本」。
   - **脚本防呆**：转换脚本读取单元格时，若类型为 `int` 直接 `str(val)`；若为 `float` 且 `val.is_integer()` 则 `str(int(val))`；严禁直接对浮点做 `str()`。
2. **CSV 编码乱码**：Excel 在 Windows 上导出的 CSV 常带 UTF-8 BOM（`utf-8-sig`）或使用 GBK 编码。转换脚本按 `utf-8-sig` → `gb18030` 顺序自动探测解码。
3. **尾部空行与统计行**：自动跳过全空行，以及 `identifier` 为空或为“合计/平均”的汇总行。
4. **时间格式罚时**：部分平台导出的罚时是 `HH:MM:SS`（如 `06:52:00`），转换脚本可自动识别冒号格式并换算为分钟整数（`6 * 60 + 52 = 412`）。

---

## 5. 参考转换脚本设计（CLI + 后端复用）

后续实现系统时，建议把转换逻辑封装成独立模块 `importers/`，既可以作为 **Python CLI 工具**本地运行生成 `.contest.json`，也可以直接被后端 API `POST /api/admin/contests/parse` 调用实现网页拖入即预览：

```bash
# 1. DOMjudge 导出转唯一标准格式
python backend/scripts/convert_contest.py domjudge \
  --scoreboard scoreboard.json \
  --teams teams.json \
  --contest-id 2026-10-18-freshman-r1 \
  --title "2026级新生训练赛 #1" \
  --time "2026-10-18T14:00:00+08:00" \
  --exclude-zero-submissions \
  --exclude-groups "4,5" \
  -o 2026-10-18-freshman-r1.contest.json

# 2. Excel / CSV 转唯一标准格式
python backend/scripts/convert_contest.py excel \
  --input 2026新生赛第一场.xlsx \
  --contest-id 2026-10-18-freshman-r1 \
  --title "2026级新生训练赛 #1" \
  --time "2026-10-18T14:00:00+08:00" \
  -o 2026-10-18-freshman-r1.contest.json
```

### 核心转换伪代码逻辑（DOMjudge & Excel 共用标准化管道）

```python
def normalize_standings(raw_rows: list[dict], use_explicit_rank: bool = False) -> list[dict]:
    """统一排序并计算标准并列排名（1, 2, 2, 4）"""
    # 1. 校验 identifier 非空且唯一
    seen = set()
    for row in raw_rows:
        ident = str(row["identifier"]).strip()
        if not ident:
            raise ValueError(f"存在空 identifier 记录: {row}")
        if ident in seen:
            raise ValueError(f"重复的选手 identifier: {ident}")
        seen.add(ident)

    # 2. 若未强制使用显式 rank，按 (solved DESC, penalty ASC) 重排
    if not use_explicit_rank:
        rated_rows = [r for r in raw_rows if r.get("is_rated", True)]
        rated_rows.sort(key=lambda r: (-r["solved"], r["penalty"]))
        prev_key = None
        current_rank = 0
        for idx, r in enumerate(rated_rows, start=1):
            key = (r["solved"], r["penalty"])
            if key != prev_key:
                current_rank = idx
                prev_key = key
            r["rank"] = current_rank
    return raw_rows
```

---

## 6. 管理员后台导入操作流程（SOP）

1. **赛前规范（DOMjudge）**：创建新生比赛账号时，统一将队员的**系统 `username` / 学号**写入 DOMjudge 队伍的 `icpc_id` 或 `username` 字段。
2. **赛后导出**：按第 3 节（DOMjudge）或第 4 节（Excel）导出并转换成 `.contest.json`（或在后台上传弹窗直接拖入源文件自动转换）。
3. **后台预检**：上传后系统展示预览表：
   - 绿色：成功匹配系统内已有账号；
   - 黄色：已标记 `is_active = false` 或 `is_rated = false` 的账号；
   - 红色：系统内不存在的 `identifier`（阻止提交，直到管理员修正映射或补建账号）。
4. **确认导入与全量重算**：点击确认后，后端入库并自动重放当前赛季全部比赛，排行榜与所有队员的 Rating 曲线立即更新。
