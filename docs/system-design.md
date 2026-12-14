# USST XCPC 集训队 Rating 系统 (`usst-xcpc-rating`) — 整体设计与技术规格文档

本文档结合对以下三个 GitHub 开源项目的源码调研结果与集训队实际管理需求编写：

- **业务与后台交互参考**：[hind-sagar-biswas/PSTU-Contest-Rating-System](https://github.com/hind-sagar-biswas/PSTU-Contest-Rating-System)（初始分 1400、公开榜 + 个人主页 + 管理员录入后台模型）
- **榜单转换与校内赛工程参考**：[greenthree/usts-rating](https://github.com/greenthree/usts-rating)（多格式导入转换与前置校验思想）
- **核心算分引擎**：[EbTech/Elo-MMR](https://github.com/EbTech/Elo-MMR)（论文 *Elo-MMR: A Rating System for Massive Multiplayer Competitions*, arXiv:2101.00400）

---

## 1. 核心需求与设计决策总览

| 模块 | 设计决策 | 与参考项目的差异 |
| :--- | :--- | :--- |
| **账号与注册** | **关闭公开注册**；仅由唯一超级管理员 `admin` 单个或批量生成账号并下发初始密码 | 避免校外人员/重复小号污染榜单 |
| **活跃度控制** | `admin` 可随时将账号标记为「不活跃（Inactive）」；不活跃账号**不在公开 Rating 总榜展示**，但历史比赛记录、个人主页以及其对历史场次其他选手的算分贡献完整保留 | 严禁物理删除有比赛记录的账号，防止历史回放算分漂移 |
| **赛季重置** | 支持多赛季（Season）；`admin` 执行赛季重置（开启新赛季）时，所有人新赛季起点**重回 1400**，旧赛季总榜、比赛明细与个人曲线完整归档可切换查看 | 适配高校每年一届新生/每学期选拔周期 |
| **算分写入方式** | **非增量写入（全量事件回放 Event Replay）**：数据库以「原始比赛榜单」为唯一事实源，每次增删改比赛或调整账号归属后，按时间顺序重放当前赛季全部比赛 | 解决 `PSTU` 增量写入无法撤回/修正历史录错数据的问题 |
| **Rating 算法** | 采用 **Elo-MMR**，初始分 **1400**，**关闭新人平滑过渡**（展示分直接取均值 $\text{round}(\mu)$，不做保守减标准差或前 6 场偏移） | 兼顾“初始 1400 直出”的直观性与 Elo-MMR 在小规模新生赛（20~100人）下的抗极端波动能力 |
| **数据导入** | 后台接收**唯一标准导入格式（Canonical JSON）**，同时提供 **DOMjudge 导出** 与 **Excel/CSV** 转换为标准格式的文档与内置转换器 | 详见 [`import-format-guide.md`](./import-format-guide.md) |
| **外部平台绑定** | 队员登录后可在个人设置中绑定自己的 **Codeforces** 与 **AtCoder** 账号，个人主页展示对应 Rating、最高分、段位配色与链接 | 详见 [`cf-atcoder-sync-guide.md`](./cf-atcoder-sync-guide.md) |
| **唯一身份标识** | **以学号 `student_id` 作为每位队员的全局唯一 ID**：登录账号、个人主页 URL（`/u/{student_id}`）、榜单导入匹配全部统一基于 `student_id` | 彻底杜绝重名、换昵称导致的错配与重复建号 |
| **数据库与扩展性** | 直接使用 **PostgreSQL 16 + Alembic 迁移 + JSONB 扩展字段**，并抽象「算分引擎 / 榜单导入器 / 外部平台适配器」三大可插拔接口 | 后续扩展三人组队赛、新 OJ 平台（牛客/洛谷/QOJ）、新导入源（VJudge/PTA）无需重构核心表 |

---

## 2. 权限与账号生命周期设计

### 2.1 角色模型

系统仅保留两种角色，无公开注册入口：

1. **超级管理员（唯一 `admin`）**
   - 由系统首次初始化（环境变量 `ADMIN_USERNAME` / `ADMIN_PASSWORD`）创建，系统内仅允许存在一个超管账号，不可被禁用或删除。
   - 权限范围：
     - 单个创建 / 批量导入（CSV/Excel）生成队员账号，自动生成初始密码并一次性导出分发；
     - 重置队员密码，修改队员姓名和年级。学号在建号后固定。
     - 切换队员活跃状态（`is_active: true / false`）；
     - 赛季管理：创建新赛季（执行赛季重置）、切换当前活跃赛季、归档历史赛季；
     - 比赛管理：导入标准榜单、预览与人工修正匹配结果、编辑/删除历史比赛、手动触发赛季全量重算；
     - 手动触发全队 CF/AtCoder Rating 同步。
2. **普通队员（`member`）**
   - 仅能通过 `admin` 下发的账号密码登录。
   - 权限范围：
     - 修改自己的登录密码；
     - 绑定/解绑自己的 **Codeforces Handle** 与 **AtCoder Handle**；
     - 手动触发本人外部平台 Rating 刷新（带冷却时间，如 10 分钟）。
3. **未登录访客（Public）**
   - 无需登录即可浏览：公开 Rating 总榜（可切换赛季）、所有比赛列表与单场 Δ 明细、任意队员个人主页（含校内 Rating 曲线 + 绑定的 CF/AtCoder 卡片）。

### 2.2 「不活跃（Inactive）」的精确语义

当 `admin` 将某选手标记为 `is_active = false`（例如老队员退役、新生退出集训队、仅临时客串参赛）：

- **公开 Rating 总榜**：默认过滤掉 `is_active = false` 的成员，不占排名序号（排名 1, 2, 3... 连续重排）。
- **历史比赛算分与回放**：**不受影响**。该成员已经参加过的历史比赛仍然作为对手参与当场 Elo-MMR 结算（确保其他人在那场比赛中“击败了谁”的历史事实不变）。
- **历史比赛单场榜单**：仍保留其参赛记录（可加灰色小标签 `Inactive`）。
- **个人主页**：通过直链仍可查看（展示 `非活跃` 标记），且该账号随时可被 `admin` 重新激活。

**纠正误建账号**

新建账号只接受 10 位数字学号。批量建号时跳过无效或重复的学号，已有账号的资料和密码保持不变。历史账号继续使用原学号。

管理员可在「队员账号」中按入学年级、活跃状态和参赛情况筛选，用学号、姓名、CF 或 AtCoder 账号搜索。选择「未参赛（可删除）」后，核对姓名和学号再确认永久删除。删除会清除账号和本地外部平台缓存，释放学号。系统按所有赛季的 `contest_entries` 判断参赛情况，打星和不计分记录同样阻止删除。退队成员可设为不活跃。

### 2.3 赛季重置（Season Reset）机制

不要通过“清空数据库”来做赛季重置，而应采用**多赛季隔离**模型：

1. 数据库中维护 `seasons` 表，每场比赛 `contests` 强绑定一个 `season_id`。
2. `admin` 点击「开启新赛季 / 赛季重置」时：
   - 将当前赛季标记为归档（`is_current = false`），历史数据（排行榜、比赛、个人曲线）原封不动保留；
   - 创建新赛季（如 `2026-Fall`，`is_current = true`，默认初始分 `initial_rating = 1400`）；
   - 新赛季尚无比比赛时，所有活跃队员在新赛季的默认起点均为 **1400**（或“未参赛 / 初始 1400”，首场比赛按 1400 起算）。
3. 前台排行榜顶部与个人主页均提供**赛季下拉切换器**，默认展示当前赛季，也可随时回看往届赛季归档。

---

## 3. Rating 核心算法与全量回放设计

### 3.1 为什么选择 `EbTech/Elo-MMR`（并关闭新人平滑）

在高校新生训练赛场景中，每场参赛人数通常在 **20 ~ 120 人**，且常出现：
- 某位强手某场突发状况/看错题掉到后半段；
- 多人题数和罚时完全一致（例如 0 题并列，或 1 题并列）；
- 新生水平分化极快，前 3~5 场需要快速拉开梯度。

相比 `PSTU` 原版 CF 算法，`EbTech/Elo-MMR`（`SimpleEloMMR` 逻辑斯蒂模型）具有三个显著优势：
1. **严格激励相容（Incentive-Compatible）**：单场内排名更高的选手，结算后的 Rating 增长严格不低于排名更低的同起点选手。
2. **抗单场异常（Robust Response）**：基于 Logistic（$\tanh$）厚尾似然，而非纯高斯更新，一次意外爆冷不会把高手分数砸穿，也能合理收敛。
3. **天然支持小样本与并列排名**：通过区间 `[lo, hi]` 精确处理任意数量的并列（Tie），无需硬凑 Top 10% 通胀补丁。

### 3.2 精确数学规格（直接对齐 `EbTech/Elo-MMR` 源码）

#### 核心常量与超参数（推荐配置）

| 参数 | 推荐值 | 含义说明 |
| :--- | :---: | :--- |
| `mu_0` | **1400.0** | 每位选手在每个新赛季开始时的初始均值（对齐你的 1400 要求） |
| `sig_0` | **350.0** | 初始不确定度 $\sigma_0$（与 Elo-MMR 的 Codeforces 实验配置一致，前几场收敛快） |
| `weight_limit` | **0.2** | 每场比赛的稳态权重上限 $w_{\lim}$（越大则近期比赛占比越高） |
| `sig_limit` | **80.0** | 稳态不确定度下限 $\sigma_{\lim}$（打很多场后波动趋稳） |
| `drift_per_day` | **0.0** | 连续时间漂移（新生赛周期短且按赛季重置，设为 `0` 即可，避免未参赛天数引入复杂性） |
| `split_ties` | **true** | 并列排名按“半胜半负”处理（推荐新生赛设为 `true`，多人 0 题并列时更平滑） |
| `noob_delay` | **`[]`** | **不启用新人衰减** |
| `display_mode` | **`round(mu)`** | **不启用平滑过渡**：直接展示后验均值 $\text{round}(\mu)$（即 Elo-MMR 中保守系数 $c = 0$，不使用 $\mu - 3(\sigma - 80)$） |

> **关键提醒**：`EbTech/Elo-MMR` 源码 `player.rs` 中默认展示函数是 `mu - 3 * (sig - 80)`，这会导致新人初始展示分远低于 1400 并随场次爬坡（本质上是一种平滑过渡）。按你的明确要求「初始 1400、不需要平滑过渡」，本系统**直接使用 `round(mu)` 作为展示 Rating**；$\sigma$ 仅作为内部不确定度参与贝叶斯更新（可在个人页次要信息中以 `±σ` 形式可选展示）。

#### 单场比赛结算步骤（严格对应 `simple_elo_mmr.rs`）

定义常量：
$$C = \frac{\pi}{\sqrt{3}} \approx 1.8137993642342178$$

对于同一赛季内按时间排序的第 $t$ 场比赛，设本场有效参赛（`is_rated = true`）的 $N$ 名选手按名次排序，每位选手 $i$ 的并列排名区间为 $[lo_i, hi_i]$（0-indexed，即名次严格优于 $i$ 的有 $lo_i$ 人，与 $i$ 并列的有 $hi_i - lo_i + 1$ 人，严格劣于 $i$ 的有 $N - 1 - hi_i$ 人）：

1. **若全员并列（$hi_0 + 1 \ge N$ 或 $N < 2$）**：该场跳过算分（$\Delta = 0$）。
2. **赛前扩散与表现不确定度**：
   - 设本场赛事权重为 $w_c$（常规赛默认 `1.0`），有效权重 $w = w_c \cdot w_{\lim}$。
   - 单场表现标准差：
     $$\sigma_{\text{perf}} = \sqrt{\left(1 + \frac{1}{w}\right) \sigma_{\lim}^2}$$
   - 单场技能漂移标准差：
     $$\sigma_{\text{drift}} = \sqrt{w \cdot \sigma_{\lim}^2}$$
   - 对本场每位参赛选手 $i$，先对其历史先验施加技能漂移（在 Elo-MMR 中，将当前后验方差按转移速度注入漂移噪声，使总方差增加 $\sigma_{\text{drift}}^2$）：
     $$\sigma_i' = \sqrt{\sigma_i^2 + \sigma_{\text{drift}}^2}$$
   - 构造每位选手 $j$ 的对手 Logistic 项 `TanhTerm`：
     $$\sigma_{j,\text{tot}} = \sqrt{(\sigma_j')^2 + \sigma_{\text{perf}}^2}, \quad w_{\text{out},j} = \frac{C}{\sigma_{j,\text{tot}}}, \quad w_{\text{arg},j} = \frac{w_{\text{out},j}}{2}$$
3. **求解每位选手 $i$ 的单场表现分 $\mu_{\text{perf}, i}$**：
   令单调递减函数 $f_i(x) = \sum_{j=0}^{N-1} g_{ij}(x)$，其中基础项：
   $$b_j(x) = -w_{\text{out},j} \cdot \tanh\big(w_{\text{arg},j}(x - \mu_j)\big)$$
   按相对名次：
   - 败于 $j$（$j < lo_i$）：$g_{ij}(x) = b_j(x) - w_{\text{out},j}$
   - 与 $j$ 并列（$lo_i \le j \le hi_i$）：$g_{ij}(x) = m \cdot b_j(x)$（当 `split_ties = true` 时 $m = 1$，否则 $m = 2$）
   - 胜于 $j$（$j > hi_i$）：$g_{ij}(x) = b_j(x) + w_{\text{out},j}$

   用牛顿法（带二分保护，搜索区间 $[-6000, 9000]$）求解唯一根 $f_i(\mu_{\text{perf}, i}) = 0$，即得选手 $i$ 本场表现分 $\mu_{\text{perf}, i}$。
4. **厚尾 Logistic 后验更新**：
   - 将 $(\mu_{\text{perf}, i}, \sigma_{\text{perf}})$ 转为 `TanhTerm` 加入选手 $i$ 的本赛季历史表现列表 $H_i$。
   - 结合选手初始高斯先验 $N(\mu_0, \sigma_0^2)$ 与全部历史 Logistic 项，求对数后验的极大值点（即解方程 $\frac{x - \mu_0}{\sigma_0^2} + \sum_{k \in H_i} w_{\text{out},k} \tanh(w_{\text{arg},k}(x - \mu_k)) = 0$），得到新的后验均值 $\mu_i^{\text{new}}$；后验方差取负二阶导数（Hessian）的倒数开根号，得到 $\sigma_i^{\text{new}}$。
5. **落库展示值与变化量**：
   - 展示新分数：`new_rating = round(mu_new)`
   - 赛前分数：`old_rating = round(mu_old)`（本赛季首场为 `1400`）
   - 变化量：`delta = new_rating - old_rating`
   - 表现分：`perf = round(mu_perf)`（可在比赛明细页展示，非常有成就感）

### 3.3 非增量全量回放（Event Replay）流程

每当管理员执行以下任意操作时，系统在**单个数据库事务**内触发当前赛季的全量重算：
- 导入新比赛；
- 编辑某场历史比赛的日期、权重、或某位选手的题数/罚时/是否计分；
- 删除某场误录的比赛；
- 修正某条成绩绑定的选手账号。

```mermaid
flowchart LR
    A["管理员变更比赛数据"] --> B["读取当前赛季全部比赛\n按 (contest_time ASC, id ASC) 排序"]
    B --> C["初始化本赛季所有选手状态\nmu = 1400, sig = 350"]
    C --> D["逐场执行 Elo-MMR 结算"]
    D --> E["清空并重写该赛季\nrating_history 与 season_standings"]
    E --> F["事务提交生效"]
```

- **性能评估**：单赛季按 30 场比赛、每场 100 人估算，Python/NumPy 或 TypeScript/Rust 执行完整赛季重放耗时在 **20ms ~ 150ms** 之间，完全可以同步完成，无需复杂异步队列。

### 3.4 Codeforces 风格段位配色（适配 1400 起点）

| Rating 区间 | 称号（可自定义中文） | 颜色（Hex） |
| :--- | :--- | :--- |
| `< 1200` | Newbie | `#808080`（灰） |
| `1200 ~ 1399` | Pupil | `#008000`（绿） |
| `1400 ~ 1599` | Specialist（初始落点） | `#03A89E`（青） |
| `1600 ~ 1899` | Expert | `#0000FF`（蓝） |
| `1900 ~ 2099` | Candidate Master | `#AA00AA`（紫） |
| `2100 ~ 2399` | Master | `#FF8C00`（橙） |
| `>= 2400` | Grandmaster | `#FF0000`（红） |

---

## 4. 核心数据库表结构设计（PostgreSQL 16+）

所有核心表均预留 `extra JSONB` 字段以支持后续扩展（如队伍信息、年级标签、单题详情、自定义算法超参数等），并通过 Alembic 管理版本化迁移：

```sql
-- 1. 账号表（仅 admin 可创建，无公开注册；队员以学号 student_id 为唯一 ID）
CREATE TABLE users (
    id              BIGSERIAL PRIMARY KEY,
    username        VARCHAR(64) NOT NULL UNIQUE,   -- 登录账号：队员恒等于 student_id，超管为 'admin'
    student_id      VARCHAR(64) UNIQUE,            -- 学号（全局唯一业务主键；member 必填，admin 可空）
    display_name    VARCHAR(128) NOT NULL,         -- 姓名/展示昵称
    grade           VARCHAR(32),                   -- 年级/届别（如 2026级）
    password_hash   VARCHAR(255) NOT NULL,
    role            VARCHAR(16) NOT NULL DEFAULT 'member', -- 'admin' | 'member'
    is_active       BOOLEAN NOT NULL DEFAULT TRUE, -- FALSE 时不在公开 Rating 总榜展示
    cf_handle       VARCHAR(64) UNIQUE,
    atcoder_handle  VARCHAR(64) UNIQUE,
    extra           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_member_student_id CHECK (role = 'admin' OR (student_id IS NOT NULL AND username = student_id))
);

-- 2. 赛季表（支撑赛季重置、独立算法配置与历史归档）
CREATE TABLE seasons (
    id               BIGSERIAL PRIMARY KEY,
    name             VARCHAR(128) NOT NULL UNIQUE,
    is_current       BOOLEAN NOT NULL DEFAULT FALSE,
    initial_rating   INTEGER NOT NULL DEFAULT 1400,
    algorithm        VARCHAR(32) NOT NULL DEFAULT 'elo_mmr',
    algorithm_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. 比赛主表（唯一事实源之一）
CREATE TABLE contests (
    id              BIGSERIAL PRIMARY KEY,
    season_id       BIGINT NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
    slug            VARCHAR(128) NOT NULL UNIQUE,
    title           VARCHAR(256) NOT NULL,
    contest_time    TIMESTAMPTZ NOT NULL,          -- 决定全量回放的先后顺序
    source_type     VARCHAR(32) NOT NULL,          -- 'canonical_json' | 'domjudge' | 'excel'
    weight          DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    is_rated        BOOLEAN NOT NULL DEFAULT TRUE,
    raw_import_json JSONB,                         -- 保存原始标准导入 JSON，便于审计与重导
    extra           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_contests_season_time ON contests (season_id, contest_time, id);

-- 4. 比赛原始成绩表（唯一事实源之二）
CREATE TABLE contest_entries (
    id              BIGSERIAL PRIMARY KEY,
    contest_id      BIGINT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    rank            INTEGER NOT NULL,
    solved          INTEGER NOT NULL DEFAULT 0,
    penalty         INTEGER NOT NULL DEFAULT 0,    -- 单位：分钟
    is_rated        BOOLEAN NOT NULL DEFAULT TRUE, -- 打星/作弊可标为 FALSE
    extra           JSONB NOT NULL DEFAULT '{}'::jsonb,
    UNIQUE (contest_id, user_id)
);

-- 5. 算分派生结果：单场 Rating 变动历史（每次全量回放重写）
CREATE TABLE rating_history (
    id              BIGSERIAL PRIMARY KEY,
    season_id       BIGINT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    contest_id      BIGINT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rank            INTEGER NOT NULL,
    old_rating      INTEGER NOT NULL,
    new_rating      INTEGER NOT NULL,
    delta           INTEGER NOT NULL,
    perf_rating     INTEGER NOT NULL,
    mu_after        DOUBLE PRECISION NOT NULL,
    sig_after       DOUBLE PRECISION NOT NULL,
    UNIQUE (contest_id, user_id)
);
CREATE INDEX idx_rating_history_season_user ON rating_history (season_id, user_id);

-- 6. 算分派生结果：赛季当前总榜快照（每次全量回放重写）
CREATE TABLE season_ratings (
    season_id       BIGINT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    current_rating  INTEGER NOT NULL,
    max_rating      INTEGER NOT NULL,
    contests_count  INTEGER NOT NULL,
    last_contest_id BIGINT REFERENCES contests(id) ON DELETE SET NULL,
    PRIMARY KEY (season_id, user_id)
);

-- 7. 外部平台 Rating 缓存表（CF / AtCoder / 未来可扩展更多 OJ）
CREATE TABLE external_ratings (
    user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform        VARCHAR(32) NOT NULL,          -- 'codeforces' | 'atcoder' | ...
    handle          VARCHAR(64) NOT NULL,
    current_rating  INTEGER,
    max_rating      INTEGER,
    rank_title      VARCHAR(64),
    history_json    JSONB,
    sync_status     VARCHAR(24) NOT NULL DEFAULT 'pending',
    last_error      TEXT,
    synced_at       TIMESTAMPTZ,
    PRIMARY KEY (user_id, platform)
);
```

---

## 5. 可扩展架构与技术栈

系统围绕三个插件化注册中心（Registry Pattern）组织，方便后续持续演进：

1. **算分引擎插件（`app/rating/`）**：抽象 `RatingAlgorithm` 基类，默认注册 `elo_mmr`；每个赛季在 `seasons.algorithm` 与 `algorithm_config` 中可独立指定算法与超参数。
2. **榜单导入器插件（`app/importers/`）**：抽象 `BaseImporter` 基类，内置 `canonical_json`、`domjudge`、`excel_csv`；未来新增 VJudge / 牛客 / PTA 仅需注册一个新解析器类。
3. **外部平台适配器插件（`app/platforms/`）**：抽象 `ExternalPlatformAdapter` 基类，内置 `codeforces`、`atcoder`；数据库 `external_ratings` 按 `(user_id, platform)` 纵向存储，未来新增洛谷 / QOJ / 牛客无需改表结构。

技术栈与部署：
- **后端**：Python 3.12+ / **FastAPI** + **SQLAlchemy 2.0** + **Alembic** + **PostgreSQL 16**
- **前端**：**React 19 + TypeScript + Vite + Tailwind CSS + Apache ECharts**
- **部署**：**Docker Compose**（`postgres` + `backend` + `frontend/nginx` 三容器编排），配置 `.env` 即可一键部署。

---

## 6. 相关专项文档

- **榜单统一导入格式与 DOMjudge / Excel 转换指南**：[`docs/import-format-guide.md`](./import-format-guide.md)
- **Codeforces / AtCoder 账号绑定与 Rating 同步方案**：[`docs/cf-atcoder-sync-guide.md`](./cf-atcoder-sync-guide.md)
