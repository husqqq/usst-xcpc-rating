# USST XCPC Rating 系统升级设计与实施文档（HydroOJ 联动 + 学习路线/题单 + 全平台单题难度训练分）

> **版本**：v2.0 升级规格（规划基线对应当前迁移 `0015_user_token_version`）  
> **范围**：HydroOJ 校内部署与 Apple 风格皮肤定制、四大平台过题统一结构化、0.1 分步长单题难度训练分（与线上赛严格互斥）、学习路线与混合题单系统。  
> **显式暂不包含**：洛谷（Luogu）、QOJ（架构保留平台扩展口，后续可按需插拔）、跨站免密单点登录（SSO）。

---

## 1. 升级目标与核心设计决策

| 模块 | 设计决策 | 关键理由 |
| :--- | :--- | :--- |
| **校内 OJ 选型** | **HydroOJ (`hydro-dev/Hydro`)** | 原生支持传统题 / SPJ / Subtask / 交互题，支持 FPS/Hydro/Polygon 题包导入，MongoDB 数据结构清晰 |
| **Hydro 前端风格与升级** | 编写**独立本地 Addon 皮肤插件（纯 CSS + 极少量 JS）**，复用 `usst-xcpc-rating` 的 Apple 视觉 Token | **不改、不 Fork `@hydrooj/ui-default` 核心源码与业务模板**，上游版本升级零冲突 |
| **登录与跳转策略** | **不做免密 SSO**；两套系统认证完全物理隔离，Rating 站点击校内题外链直跳 Hydro | 消除自研 SSO 签名/重放/Open Redirect 安全风险；通过 Hydro `session.saved_expire_seconds`（30~180 天长效“记住我”）保证丝滑体验 |
| **Hydro 数据对接** | Rating 后端通过 **MongoDB 只读账号**读取 Hydro 的 `record` / `document` / `user` 集合 | 零侵入、毫秒级同步、不依赖前端页面结构、无接口限流问题 |
| **支持平台范围** | **HydroOJ + Codeforces + AtCoder + 牛客 (NowCoder)** | 稳定性高、均具备精确到秒的 AC 时间戳与明确题目标识；洛谷暂不支持 |
| **题单定位** | **题单仅作为学习路线、题目组织与进度追踪工具**，不单独设立“每过 X 题 +Y 分”的独立计分规则 | 彻底消除“题单分 vs 难度分”反激励冲突，以及“建多个重复题单刷分”的漏洞 |
| **统一难度与覆写** | 全站建立单一题目元数据表 `problems`；无官方难度（如校内 Hydro 题、部分牛客题、特殊赛题）支持**管理员手动设置/覆盖难度** | 管理员在题单或题目管理里设一次难度，全站题单展示与所有队员训练分统一生效 |
| **训练分精度与互斥** | 最小步长升级为 **`0.1` 分**（底层定点数 `×10` 存储）；**线上赛里程碑分** 与 **单题难度刷题分** 严格按 `(platform, problem_key)` 互斥 | 绝不“一题吃两份”；继续保持仅展示层与 Elo 相加为 `total_rating`，不污染 Elo-MMR 全量回放 |
| **首次 AC 赛季硬约束** | 单题训练分严格要求 `season.start_at <= first_ac_at <= season.end_at`（跨同平台多账号取最早 AC） | 历史老题重交或绑定老小号均不会重复拿分 |

---

## 2. 总体系统架构

```mermaid
flowchart TB
    subgraph Client["前端（统一 Apple 设计语言）"]
        RatingFE["usst-xcpc-rating (React)<br/>排行榜 / 线上赛 / 学习路线与题单 / 个人刷题档案 / 管理后台"]
        HydroFE["HydroOJ + hydro-apple-theme 插件<br/>校内题面 / 在线提交 / 沙箱判题 / 校内赛"]
    end

    subgraph Backend["usst-xcpc-rating 后端 (FastAPI)"]
        Sync["四平台同步服务<br/>CF / AtCoder / NowCoder / HydroAdapter"]
        SheetSvc["学习路线 & 题单服务<br/>智能链接解析导入 / 管理员难度覆写"]
        PracticeSvc["统一训练分引擎 (0.1 分步长)<br/>线上赛里程碑 互斥 单题难度分"]
    end

    subgraph Storage["数据层"]
        PG["PostgreSQL 16 (主库)<br/>problems / user_problem_solves<br/>learning_tracks / problem_sheets / season_practice_ratings"]
        HydroMongo["HydroOJ MongoDB (内网只读)<br/>record / document / user"]
    end

    RatingFE -- "校内题直跳（长效记住我）" --> HydroFE
    RatingFE <--> SheetSvc & PracticeSvc
    Sync -- "只读直连 (pymongo)" --> HydroMongo
    Sync --> PG
    SheetSvc & PracticeSvc <--> PG
```

---

## 3. 核心训练分规则规范（0.1 分步长 + 严格互斥）

### 3.1 数值精度升级（`0.5` → `0.1`）

- 现有 [practice_rating_service.py](../backend/app/practice_rating_service.py) 与 `season_practice_ratings` 表使用“半分（`×2`）”整数存储（`*_half_points`）。
- 升级后改为**“十分之一分（`×10`，`deci_points`）”整数定点数**存储：
  - `practice_deci_points`、`raw_deci_points`、`today_deci_points`、`week_deci_points`（原历史数据迁移公式：`deci = half * 5`，无损兼容）。
  - 后端 Schema 引入 `DeciPoint` 校验（允许任意 `0.1` 的整数倍，如 `0.1`、`0.3`、`0.4`、`0.5`、`1.0`、`1.5`）。
  - 线上赛原有 `0.5` 步长阶梯分完全向下兼容（例如 `+1.5` = `15` deci-points）。
  - 前端统一格式化展示：整数显示整数（或统一 1 位小数，如 `12.4` / `12`），消除浮点精度尾巴。

### 3.2 单题难度训练分默认映射表（后台可热配置）

所有题目在算分前先计算**生效标尺**：
- 若管理员在 `problems` 表中设置了 **`manual_difficulty`**（统一采用 CF 难度标尺，如 `1600`、`1800`、`2000`、`2400`），则**无论哪个平台，一律优先按 `manual_difficulty` 套用统一 CF 标尺表算分**。
- 否则按各平台官方规则：

#### A. Codeforces / 牛客 (NowCoder) / HydroOJ（统一 CF 标尺）

> 采用**左闭右开 `[min, max)`** 区间划分，彻底消除边界歧义（如 `1800`、`2000`、`2400` 唯一归属更高一档）。

| 难度区间（统一标尺） | 覆盖典型题目（以 CF 为例） | 单题训练分 | 内部定点数 (`×10`) |
| :--- | :--- | :---: | :---: |
| `< 1600` 或 `NULL` | 800 ~ 1500（水题 / 语法热身 / 未定级题） | **`0.0`** | `0` |
| **`[1600, 1800)`** | 1600, 1700 | **`+0.1`** | `1` |
| **`[1800, 2000)`** | 1800, 1900 | **`+0.3`** | `3` |
| **`[2000, 2400)`** | 2000, 2100, 2200, 2300 | **`+0.4`** | `4` |
| **`>= 2400`** | 2400+ | **`+0.5`** | `5` |

- **牛客说明**：牛客题库官方难度分与 CF 标尺基本同量级（约 800 ~ 3500，非整百），直接套用上表；约 20% 暂无官方难度的题目默认 `0.0`，管理员可在题单或题目管理里补填 `manual_difficulty`。
- **HydroOJ 说明**：校内题在 Hydro 里若按 CF 标尺填了数字难度（如 `1600`），同步器可直接读取为 `official_difficulty`；若未填或校内使用 1~10 级制，可在 Rating 站后台直接通过 `manual_difficulty` 指定对应 CF 标尺难度（例如校内新生语法题不填或 `< 1600` 不给分，区域赛复现题填 `1800` / `2000` / `2400` 正常给分）。

#### B. AtCoder（按比赛官方 `score` 分值结算，不依赖 Kenkoooo 预测难度）

> **强制过滤**：必须跳过所有 **AHC（Heuristic Contest，前缀 `ahc*`）** 题目（AHC 分值动辄数千万，不属于算法题）。

AtCoder 常规算法赛（ABC / ARC / AGC 等）官方题目分值分布在 `100 ~ 2000+`（近年 ABC 含 25 分细档：`425 / 450 / 475 / 500 / 525 / 550 / 575 / 600 / 625 / 650 / 675 / 700`）。对标上述 CF 难度梯度，推荐默认分档如下：

| AtCoder 官方 `score` 区间 | 典型对应题位与含金量参考 | 单题训练分 | 内部定点数 (`×10`) |
| :--- | :--- | :---: | :---: |
| `< 450` 或 `NULL` | ABC 100~425（A~D 常规水题）、ARC 300~400 | **`0.0`** | `0` |
| **`[450, 550)`** | ABC 450 / 475 / 500 / 525（E 题）、ARC 500 | **`+0.1`** | `1` |
| **`[550, 625)`** | ABC 550 / 575 / 600（F 题）、ARC 600、AGC 500~600 | **`+0.3`** | `3` |
| **`[625, 750)`** | ABC 625 / 650 / 675 / 700（G/Ex 题）、ARC 700、AGC 700 | **`+0.4`** | `4` |
| **`>= 750`** | ARC 800+、AGC 800~2000+（高难压轴题） | **`+0.5`** | `5` |

- **特殊 AtCoder 题目兜底**：如 Typical 90（分值为 `2~7`）、EDPC（分值 `100`）等非标准计分场，按官方 `score` 默认落入 `< 450`（0 分）；若教练将其收入题单并希望计分，只需为其中高难题设置 `manual_difficulty`（如 `1800` / `2000`），系统自动优先按 `manual_difficulty` 给分。
- **可选细化能力**：配置模型预留按赛种（`abc` / `arc` / `agc` / `default`）覆盖分档的扩展结构，初期默认全局统一按 `score` 分档即可。
- **官方 `score` 数据来源**：
  1. 队员提交同步时：Kenkoooo `/atcoder-api/v3/user/submissions` 每条 `result == "AC"` 记录自带 `point` 字段（直接提取，零额外请求）。
  2. 全量题目/题单导入时：缓存 Kenkoooo `resources/merged-problems.json` 的 `point` 字段（缺失时以 `contest-problem.json` 或题目页兜底）。

### 3.3 「首次 AC 必须在赛季内」与「精确互斥」规则

1. **多账号全局合并最早 AC**：
   - 同一队员在同一平台最多绑定 5 个账号；对任意 `(user_id, platform, problem_key)`，先跨全部已绑定账号取最早 AC 时间：
     $$\text{first\_ac\_at} = \min_{\text{all bound accounts}} (\text{ac\_time})$$
   - 仅当 `season.start_at <= first_ac_at` 且（若赛季已设结束时间）`first_ac_at <= season.end_at` 时，该题才具备本赛季单题训练分资格。
   - **防小号刷分**：若队员后续绑定历史老号，老号在赛季前就 AC 过某题，全量同步会将 `first_ac_at` 前移到赛季前，重算训练分时自动扣回，杜绝用新号重刷旧题。
2. **线上赛里程碑 vs 单题难度分 严格互斥**：
   - 从当前赛季所有满足 `is_practice_eligible = True` 的 `ExternalContest` 中，提取全部 `problems_json` 的 `(platform, problem_id)` 构成排除集 **`excluded_keys`**。
     - 注：已核查 [online_standings.py](../backend/app/platforms/online_standings.py)，CF（`1900C`）、AtCoder（`abc350_d`）、牛客（`274123`）在 `ExternalContest.problems_json` 中的 `problem_id` 已与过题记录的 `problem_key` 一一对齐；CF 同场 Div.1 / Div.2 两个 `contestId` 的全部题号均在 `excluded_keys` 内。
   - 凡命中 `(platform, problem_key) in excluded_keys` 的题目，**只参与线上赛里程碑结算，绝不重复进入单题难度分结算**。
   - 往年旧场次或未启用线上赛训练分的场次（如 AGC、牛客多校、往期 CF/ABC）不在 `excluded_keys` 中，队员在本赛季内首次补题 AC 时，自然按单题难度分结算。
3. **上限与账本汇总**：
   - 线上赛事件（`source = "contest"`）与单题难度事件（`source = "problem"`）按 AC 日期（`Asia/Shanghai`）共同汇入 `practice_rating_service._ledger()`：
     - 共享 `daily_cap`、`weekly_cap`、`season_cap`（同时预留可选的 `problem_daily_cap` 单题日常刷题日上限，防止单日集中突击）。
     - `SeasonPracticeRating.details_json.contributions` 增加 `source` 字段，支持前端明细抽屉按「全部 / 线上赛 / 单题刷题」筛选。

---

## 4. 数据库 Schema 增量设计（PostgreSQL + Alembic）

基于当前最新迁移 `0015_user_token_version`，规划以下增量表与字段变更（按 Phase 拆分为独立可回滚的迁移）：

### 4.1 `users` 与 `external_ratings` 扩展（支持 Hydro）
- `users` 表新增列：`hydro_handle VARCHAR(64) UNIQUE NULL`（对齐现有 `cf_handle` / `atcoder_handle` / `nowcoder_handle` 模式）。
- `season_leaderboard_snapshots` 视需要保持现有展示列不变（Hydro 为校内判题平台，无外部天梯 Rating，不强占榜单列）。
- `external_ratings` 复用现有表结构，`platform` 新增 `'hydro'`（支持在设置页与后台管理中统一绑定、查看同步状态与错误提示）。

### 4.2 全平台统一题目表 `problems`
```sql
CREATE TABLE problems (
    id BIGSERIAL PRIMARY KEY,
    platform VARCHAR(32) NOT NULL,                 -- 'hydro' | 'codeforces' | 'atcoder' | 'nowcoder'
    problem_key VARCHAR(128) NOT NULL,             -- 'system:P1001' | '1900C' | 'abc350_d' | '274123'
    title VARCHAR(512) NOT NULL DEFAULT '',
    url VARCHAR(512) NOT NULL DEFAULT '',
    contest_external_id VARCHAR(128) NULL,         -- 如 '1900' / 'abc350' / Hydro domainId
    official_difficulty INTEGER NULL,              -- CF/牛客/Hydro 官方难度分（AtCoder 可留空或仅参考）
    official_score INTEGER NULL,                   -- AtCoder 比赛官方 score（100~2000+）
    manual_difficulty INTEGER NULL,                -- 管理员手动设置/覆盖的统一标尺难度分（最高优先级）
    manual_difficulty_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
    manual_difficulty_at TIMESTAMPTZ NULL,
    tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    extra JSONB NOT NULL DEFAULT '{}'::jsonb,
    meta_synced_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_problems_platform_key UNIQUE (platform, problem_key)
);
CREATE INDEX idx_problems_platform_diff ON problems (platform, manual_difficulty, official_difficulty);
```

### 4.3 结构化用户过题表 `user_problem_solves`
```sql
CREATE TABLE user_problem_solves (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform VARCHAR(32) NOT NULL,
    problem_key VARCHAR(128) NOT NULL,
    first_ac_at TIMESTAMPTZ NOT NULL,              -- 跨多账号合并后的最早 AC 时间
    source_handle VARCHAR(64) NULL,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, platform, problem_key)
);
CREATE INDEX idx_ups_platform_key ON user_problem_solves (platform, problem_key);
CREATE INDEX idx_ups_user_first_ac ON user_problem_solves (user_id, first_ac_at);
```
> **说明**：每次同步某用户某平台（含绑定/解绑账号）时，按该用户该平台下所有现存 `ExternalRating` 账号的过题并集重算该用户在该平台的 `user_problem_solves` 记录，确保解绑/增绑账号时 `first_ac_at` 始终准确。

### 4.4 学习路线与题单表 `learning_tracks` / `problem_sheets` / `problem_sheet_items`
```sql
CREATE TABLE learning_tracks (
    id BIGSERIAL PRIMARY KEY,
    slug VARCHAR(128) NOT NULL UNIQUE,
    title VARCHAR(256) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_published BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE problem_sheets (
    id BIGSERIAL PRIMARY KEY,
    track_id BIGINT NULL REFERENCES learning_tracks(id) ON DELETE SET NULL,
    slug VARCHAR(128) NOT NULL UNIQUE,
    title VARCHAR(256) NOT NULL,
    summary VARCHAR(512) NOT NULL DEFAULT '',
    description_md TEXT NOT NULL DEFAULT '',
    tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_published BOOLEAN NOT NULL DEFAULT TRUE,
    created_by BIGINT NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE problem_sheet_items (
    id BIGSERIAL PRIMARY KEY,
    sheet_id BIGINT NOT NULL REFERENCES problem_sheets(id) ON DELETE CASCADE,
    problem_id BIGINT NOT NULL REFERENCES problems(id) ON DELETE RESTRICT,
    section_name VARCHAR(128) NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    note VARCHAR(512) NOT NULL DEFAULT '',
    CONSTRAINT uq_sheet_problem UNIQUE (sheet_id, problem_id)
);
CREATE INDEX idx_sheet_items_sheet_order ON problem_sheet_items (sheet_id, sort_order, id);
```

### 4.5 `season_practice_ratings` 精度迁移
- 将 `practice_half_points` / `raw_half_points` / `today_half_points` / `week_half_points` 升级为 `*_deci_points`（原值 `× 5`），同时新增 `problems_scored_count INTEGER NOT NULL DEFAULT 0` 记录本赛季产生单题难度分的题目数。

---

## 5. Phase 1 详尽实施手册：HydroOJ 部署、Apple 皮肤与只读对接

由于计划**优先完成 HydroOJ 部署与对接**，以下给出可直接落地的详细方案。

### 5.1 学校服务器部署与安全架构

推荐在学校 Linux 服务器（Ubuntu 22.04 / 24.04，建议 ≥ 4C8G，磁盘视题库测试数据预留 50GB+）上与 `usst-xcpc-rating` 同机或内网部署：

1. **部署方式（同机原生非 Docker 部署）**：
   - 采用 Hydro 官方 Linux 原生安装脚本部署（pm2 / systemd 托管，**不使用 Docker**），与 `usst-xcpc-rating` 部署在**同一台学校 Linux 服务器**上，评测机 `hydrojudge` 原生运行沙箱隔离。
   - 反代层（Nginx / Caddy）通过不同域名、端口或子路径分别转发：
     - Rating 站 → `usst-xcpc-rating`
     - 校内 OJ → `HydroOJ`
2. **Hydro 后台关键配置（控制面板 → 系统设置）**：
   - **长效登录态**：
     - `session.saved_expire_seconds` 调大至 `7776000`（90 天）或 `15552000`（180 天）；队员勾选一次“记住我”，长期内从 Rating 站直跳做题无需重复登录。
   - **注册策略**：
     - **保持 Hydro 公开注册开启**（不关闭公开注册）；队员在 Hydro 自主注册账号后，在 `usst-xcpc-rating` 个人设置页绑定自己的 Hydro 用户名（`uname`）即可关联同步过题记录。
   - **默认域**：统一使用主域（如 `system`），配置在 Rating 站环境变量 `HYDRO_DEFAULT_DOMAIN` 中。
3. **MongoDB 只读隔离（本机安全要求）**：
   - Hydro 的 MongoDB 仅监听本机 `127.0.0.1:27017`（**严禁暴露到公网**）。
   - 在 MongoDB 中专门创建只读用户给同机的 `usst-xcpc-rating` 后端：
     ```javascript
     use hydro;
     db.createUser({
       user: "usst_rating_ro",
       pwd: "<强随机密码>",
       roles: [{ role: "read", db: "hydro" }]
     });
     ```
   - `usst-xcpc-rating` 后端 `.env` 新增配置（见 [config.py](../backend/app/config.py)）：
     - `HYDRO_ENABLED=true`
     - `HYDRO_BASE_URL=https://oj.xxx.edu.cn`
     - `HYDRO_MONGO_URI=mongodb://usst_rating_ro:<pwd>@127.0.0.1:27017/hydro?authSource=hydro`
     - `HYDRO_DEFAULT_DOMAIN=system`

### 5.2 HydroOJ 独立 Apple 风格皮肤插件（`hydro-apple-theme`）

为保证后续 Hydro 上游升级零冲突，**禁止修改 `@hydrooj/ui-default` 或覆盖业务 HTML 模板**，而是将皮肤作为独立本地插件管理（建议源码直接存放在本仓库 `hydro-apple-theme/` 目录，通过 Git 版本控制）：

```text
hydro-apple-theme/
├── package.json              # name: "hydro-apple-theme", version, main: "index.ts"
├── index.ts                  # 空壳插件导出 apply(ctx) {}（不改核心逻辑）
└── frontend/
    ├── apple-theme.page.ts   # import './apple.css'; + 可选顶栏注入“返回 Rating 站”外链
    └── apple.css             # 严格对齐 usst-xcpc-rating/frontend/src/index.css 视觉规范
```

**视觉统一规范（对齐 [index.css](../frontend/src/index.css)）**：
- **底色与字体**：`body` 背景 `#F5F5F7`，主文本 `#1D1D1F`，次文本 `#6E6E73`，字体栈 `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", sans-serif`。
- **毛玻璃顶栏**：覆写 Hydro 顶部 `.nav` 为 `rgba(255, 255, 255, 0.78)` + `backdrop-filter: saturate(180%) blur(20px)` + `1px solid rgba(0, 0, 0, 0.06)` 底边线。
- **卡片化容器**：将 `.section` 覆写为纯白底、`border-radius: 20px`、`1px solid rgba(0, 0, 0, 0.06)`、`box-shadow: 0 4px 24px rgba(0, 0, 0, 0.04)`。
- **按钮与交互**：主按钮采用 Apple Blue `#0071E3`、胶囊/大圆角、`0.2s` 柔和过渡；表格去掉硬边框改为轻量分割线与悬停底色。
- **挂载与升级 SOP**：
  ```bash
  # 初次挂载
  hydrooj addon add /opt/hydro-apple-theme
  pm2 restart hydrooj   # 或重启 Hydro 容器
  ```
  - 上游发版升级时：锁定稳定版本标签，先在测试实例或维护窗口升级核心包后检查题库 / 题面 / 提交 / 比赛 4 个核心页面；因插件完全独立，通常无需修改或仅需调整个别变更的 CSS 选择器。

### 5.3 Rating 后端 `HydroAdapter` 对接规范

在 `backend/app/platforms/hydro.py` 实现并注册 `HydroAdapter`（`platform_name = "hydro"`）：

1. **账号校验 (`verify`)**：查 MongoDB `user` 集合 `{ uname: handle }`（或忽略大小写匹配），取整数 `_id` 作为 `hydro_uid`，返回规范化 `uname`。
2. **AC 记录同步**：
   - 查询 `record` 集合：
     ```python
     # STATUS.STATUS_ACCEPTED == 1
     pipeline = [
         {"$match": {"uid": hydro_uid, "status": 1, "domainId": {"$in": allowed_domains}}},
         {"$group": {
             "_id": {"domainId": "$domainId", "pid": "$pid"},
             "first_oid": {"$min": "$_id"},
             "ac_count": {"$sum": 1},
         }},
     ]
     ```
   - MongoDB `ObjectId`（`first_oid`）的 `.generation_time` 原生提供**精确到秒的 UTC 提交时间**，作为 `first_ac_at`。
   - 同时可按最近 375 天统计 `daily_sub` / `daily_ac_problems`，无缝融入个人主页现有 365 天刷题热力图（`TrainingOverviewModule`）。
3. **校内题目元数据同步**：
   - 查询 `document` 集合 `{ docType: 10, domainId: ... }`（Hydro 中题目文档类型为 `TYPE_PROBLEM = 10`），同步 `pid`（`docId` / 自定义题号）、`title`、`tag`、以及可选的 `difficulty`，写入 PostgreSQL `problems` 表；原题跳转链接按 `{HYDRO_BASE_URL}/d/{domainId}/p/{pid}`（默认域可简写 `{HYDRO_BASE_URL}/p/{pid}`）生成。
4. **队员绑定方式**：
   - 设置页 & 管理员编辑页增加「HydroOJ 账号」绑定栏（复用现有 `ExternalRating` 机制，支持多账号去重与绑定校验）。
   - 因 Hydro 保持公开注册，队员自行注册后填写自己的 Hydro 用户名（`uname`）即可完成绑定与自动同步。

---

## 6. 其余模块实施细节（Phase 2 ~ Phase 4）

### 6.1 Phase 2：统一题库缓存 + 四平台结构化过题 + 牛客升级

1. **牛客 `NowCoderAdapter` 升级（[nowcoder.py](../backend/app/platforms/nowcoder.py)）**：
   - 将 `_practice(uid)` 从固定抓前 3 页改造为**增量翻页**：
     - 解析每个 `<tr>` 提取：提交 ID、题目链接 `/acm/problem/{pid}`、题目标题、状态（`答案正确` / `Accepted`）、提交时间（`YYYY-MM-DD HH:MM:SS`，按 `Asia/Shanghai` 转 UTC）。
     - 对比该账号上次同步的断点时间戳/提交 ID，到达已同步区域即提前终止；首次绑定设最大翻页上限保护（如 30~50 页）并做好限速（≥ 0.5s/req）。
   - **比赛补题合并**：将 `ExternalContestResult` 中牛客已同步的 AC/补题 `(problem_id, ac_time)` 一并合并入 `user_problem_solves`，防止仅在比赛页提交未进练习列表的漏同步。
   - **牛客难度缓存**：对 `problems` 表中新入库且 `meta_synced_at IS NULL` 的牛客 `pid`，后台低频抓取一次题目详情页/接口缓存官方难度与标题（无官方难度的标记 `meta_synced_at` 避免重复抓，留给管理员需要时手动补填）。
2. **Codeforces & AtCoder 落表**：
   - CF 同步时同步写入 `user_problem_solves` 与 `problems`（含 `official_difficulty = rating`、`tags_json`），并支持定时同步一次 `problemset.problems` 以支撑题单导入自动识别。
   - AtCoder 同步时从 Kenkoooo 提交的 `point` 字段 + `merged-problems.json` 写入 `official_score`（过滤 `ahc*`），同步写入 `user_problem_solves` 与 `problems`。
3. **热力图与个人训练概览升级**：
   - [sync_service.py](../backend/app/platforms/sync_service.py) 的 `aggregate_training_summary` 纳入 `hydro` 过题数与牛客去重单题数，个人主页展示四平台完整刷题统计。

### 6.2 Phase 3：0.1 分单题难度训练分与精确互斥引擎

1. **配置模型扩展（[schemas.py](../backend/app/schemas.py) `PracticeRatingConfig`）**：
   ```json
   {
     "enabled": true,
     "daily_cap": 6.0,
     "weekly_cap": 18.0,
     "season_cap": 200.0,
     "problem_practice_enabled": true,
     "problem_daily_cap": null,
     "rating_difficulty_steps": [
       { "min": 1600, "max": 1800, "points": 0.1 },
       { "min": 1800, "max": 2000, "points": 0.3 },
       { "min": 2000, "max": 2400, "points": 0.4 },
       { "min": 2400, "max": null, "points": 0.5 }
     ],
     "atcoder_score_steps": [
       { "min": 450, "max": 550, "points": 0.1 },
       { "min": 550, "max": 625, "points": 0.3 },
       { "min": 625, "max": 750, "points": 0.4 },
       { "min": 750, "max": null, "points": 0.5 }
     ]
   }
   ```
2. **核心重算流程（[practice_rating_service.py](../backend/app/practice_rating_service.py)）**：
   - 计算当前赛季全部 `is_practice_eligible` 线上赛事件 → 同步汇总 `excluded_keys`。
   - 一次性查询本赛季时间窗内所有活跃/有记录成员的 `user_problem_solves JOIN problems`，跳过 `excluded_keys` 与 `ahc*`，按优先级 `manual_difficulty > (AtCoder score / 其他平台 official_difficulty)` 匹配分档，生成 `source = "problem"` 事件。
   - 合并事件按 `ac_date` 进 `_ledger()`，采用 `deci_points`（`×10`）精确汇总日/周/赛季上限并落库。
   - 触发重算的时机：赛季配置保存、外部/Hydro 同步完成、线上赛榜单同步完成、管理员修改题目 `manual_difficulty`。
3. **前端规则与明细展示**：
   - 更新 `PracticeRulesSection` 与 `AdminPracticePanel`：展示并支持编辑 0.1 步长的「单题难度给分表（CF/牛客/Hydro 标尺 & AtCoder Score 标尺）」与互斥规则说明。
   - 更新 `PracticeRatingCard` 明细账本：清晰区分「线上赛贡献」与「单题刷题贡献」（展示题号、平台、生效难度/分值、首次 AC 时间与得分）。

### 6.3 Phase 4：学习路线与混合题单系统

1. **后端 API 规划**：
   - 公开 / 队员接口：
     - `GET /api/tracks`：获取学习路线与下属题单列表（登录态自动附带当前用户的 `solved_count / total_count`）。
     - `GET /api/sheets/{slug}`：获取题单详情（Markdown 简介、章节分组题目列表、每题的 `effective_difficulty` / `official_score` / 全队通过人数 / 本人 `ac_status` 与 `first_ac_at`）。
   - 管理员接口：
     - `POST/PATCH/DELETE /api/admin/tracks`、`POST/PATCH/DELETE /api/admin/sheets`
     - `POST /api/admin/sheets/parse-import`：**智能粘贴解析预览**（支持 `## 章节名` + 混合粘贴 CF / AtCoder / 牛客 / Hydro URL 或简写题号，自动查 `problems` 缓存或即时抓取题名与官方难度，高亮标出“暂无难度”的题目）。
     - `POST /api/admin/sheets/{id}/items/batch`：批量写入题单明细，同时一并保存预览表里填写的 `manual_difficulty`。
     - `PATCH /api/admin/problems/{id}/difficulty`：行内修改/清空某道题的 `manual_difficulty`，支持勾选「立即重算当前赛季训练分」。
     - *(可选增强)* `POST /api/admin/hydro/import-contest`：直接读取 Hydro 某场校内赛榜单转换为 Canonical JSON 导入校内 Elo 赛。
2. **前端 Apple 风格页面**：
   - 顶部导航栏新增「题单」（`/sheets`），列表页按学习路线阶段分组展示进度卡片。
   - 题单详情页（`/sheets/:slug`）：支持按章节折叠、状态筛选（全部 / 未过 / 已过）、平台筛选、原题外链直跳；管理员登录态在每道题难度标签旁显示行内编辑按钮，无难度题以柔和浅橙/灰提示「未定级 · 点击设难度」。

---

## 7. 推荐落地顺序与验证清单

| 阶段 | 顺序与重点 | 验收标准 |
| :--- | :--- | :--- |
| **Phase 1（优先）** | HydroOJ 服务器部署 + `hydro-apple-theme` 插件 + 只读 MongoDB 接入与 `HydroAdapter` | 1. HydroOJ 在校内服务器稳定判题，前端视觉与 Rating 站统一；<br>2. 勾选“记住我”后从 Rating 站直跳做题免重复登录；<br>3. Rating 站可绑定 Hydro 账号并毫秒级同步校内 AC 记录 |
| **Phase 2** | `problems` + `user_problem_solves` 建表与迁移；四平台过题结构化落库；牛客增量抓题号与难度缓存 | 1. 四平台过题均落入 `user_problem_solves`（多账号自动取最早 AC）；<br>2. AtCoder 正确缓存官方 `score` 并过滤 `ahc*`；<br>3. 牛客个人过题可精确到题号与时间戳 |
| **Phase 3** | `0.1` 步长精度迁移 + 统一单题难度分引擎 + 线上赛精确互斥 + 管理端配置面板 | 1. CF/牛客/Hydro 按 `1600/1800/2000/2400` 分档给 `0.1/0.3/0.4/0.5` 分；<br>2. AtCoder 按官方 `score` 分档给分；<br>3. 赛季前已 AC 题目不给分，本赛季启用线上赛题目严格互斥不重算；<br>4. 单元测试全覆盖边界区间、跨账号最早 AC、互斥扣重与上限截断 |
| **Phase 4** | 学习路线 + 混合题单前后端 + 智能粘贴导入 + 管理员行内补填难度联动重算 | 1. 教练可粘贴四平台链接批量建题单并当场给无难度题标难度；<br>2. 队员可在题单页查看章节进度、全队通过数、直跳做题；<br>3. 管理员修改单题难度后，训练分自动准确重算 |

---

## 8. 附：已确认的部署前置决策

1. **部署形态**：HydroOJ 与 `usst-xcpc-rating` 部署在**同一台学校 Linux 服务器**，采用**原生非 Docker 方式**部署 HydroOJ。
2. **MongoDB 联通**：同机本机回环 `127.0.0.1:27017` 只读账号直连（不暴露公网）。
3. **注册策略**：**保持 HydroOJ 公开注册开启**，队员自主注册后在 Rating 站绑定 Hydro 用户名（`uname`）。
