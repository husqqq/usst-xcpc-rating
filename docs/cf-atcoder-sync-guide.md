# 个人主页绑定与同步 Codeforces / AtCoder Rating 调研与实现文档

在高校 ACM/ICPC 集训队网站中，「队员绑定自己的 Codeforces & AtCoder 账号并在个人主页展示对应 Rating」是非常经典且成熟的功能。本文档结合对 [greenthree/USTSACMLand](https://github.com/greenthree/USTSACMLand)（生产级多平台适配器）、[kenkoooo/AtCoderProblems](https://github.com/kenkoooo/AtCoderProblems)、Codeforces 官方 API 以及 CLIST 生态的调研，给出完整、稳定、防封 IP 的技术实现方案。

---

## 1. 整体架构原则（最重要的一条）

**严禁由浏览器前端直接请求 Codeforces / AtCoder 接口**，原因有三：
1. AtCoder 存在跨域（CORS）限制且受 Cloudflare 保护，浏览器直连会直接失败；
2. Codeforces API 有严格频控（约每 2 秒 1 次），多人同时打开网页会瞬间触发 `429 / Call limit exceeded`；
3. 外部站点偶尔波动或国内网络延迟高，直连会导致个人主页加载极慢甚至白屏。

**标准生产架构：后端缓存 + 定时同步 + 按需冷却刷新**

```mermaid
flowchart LR
    U["队员 / 访客打开个人主页"] --> API["本系统后端 API"]
    API --> DB["本地数据库\nexternal_ratings 缓存表\n(< 5ms 直接返回)"]
    Cron["后台定时任务\n(每 6~12 小时批量同步)"] --> Sync["Platform Sync Service\n(带限速队列与重试)"]
    Btn["队员绑定 / 点击手动刷新\n(10 分钟冷却)"] --> Sync
    Sync --> CF["Codeforces Official API"]
    Sync --> AC["AtCoder history/json"]
    Sync --> DB
```

---

## 2. Codeforces Rating 获取方案

### 2.1 官方公开 API（最稳定、支持批量）

Codeforces 提供了极其友好的官方免鉴权 REST API：

#### 1) 获取当前分 / 最高分 / 段位（支持批量！）
```http
GET https://codeforces.com/api/user.info?handles=tourist;Benq&checkHistoricHandles=false
```

- **批量能力**：`handles` 用分号 `;` 拼接，单次请求可查最多 **100~500 个账号**（注意 URL 长度限制，建议每批 **50 个**）。这意味着一个 100 人的集训队，**只需 2 次 HTTP 请求**就能全量更新完所有人的 Codeforces Rating！
- **关键参数**：务必加上 `checkHistoricHandles=false`，防止已改名的历史 handle 造成归属混乱。
- **典型响应（已定级用户）**：
  ```json
  {
    "status": "OK",
    "result": [
      {
        "handle": "tourist",
        "rating": 3779,
        "maxRating": 4009,
        "rank": "legendary grandmaster",
        "maxRank": "legendary grandmaster",
        "avatar": "https://userpic.codeforces.org/...",
        "lastOnlineTimeSeconds": 1730000000
      }
    ]
  }
  ```
- **典型响应（从未打过 Rated 比赛的新生）**：
  返回的 JSON 对象中**不存在 `rating`、`maxRating`、`rank` 字段**！后端解析时必须将其安全映射为 `current_rating = null`（页面展示 `Unrated`），切勿当作字段缺失报错。

#### 2) （可选）获取完整历史 Rating 曲线
如果个人主页想顺便画出队员的 Codeforces 历史折线图：
```http
GET https://codeforces.com/api/user.rating?handle=tourist
```
返回每场比赛的 `contestId`、`contestName`、`rank`、`oldRating`、`newRating`、`ratingUpdateTimeSeconds`。注意此接口**不支持批量**，只能单人串行拉取，建议仅在用户打开详情/首次绑定或每日低峰期慢慢同步。

### 2.2 Codeforces 避坑指南

| 坑点 | 表现 | 应对方案 |
| :--- | :--- | :--- |
| **频控限制** | 超过约 **1 次 / 2 秒** 返回 `{"status":"FAILED","comment":"Call limit exceeded"}` | 同步队列强制间隔 `>= 2.1s`，遇限流做指数退避重试 |
| **批量“一颗老鼠屎”问题** | 批量查询 50 个 handle 时，只要有 1 个 handle 改名或注销，整批接口直接返回 `400 / handles: User with handle xxx not found` | 1. 绑定前必须单人校验；<br>2. 批量同步若报 `not found`，自动二分或降级为逐个请求，把失效 handle 标为 `not_found` 而不影响其他 49 人 |
| **大小写规范化** | 用户输入 `Tourist` 而官方返回 `tourist` | 绑定校验通过后，以官方 API 返回的规范化 `result[0].handle` 入库 |
| **国内服务器网络波动** | 部分国内机房访问 `codeforces.com` 偶尔超时 | 请求超时设为 `12s`，支持在 `.env` 配置可选 HTTP 代理 `OUTBOUND_PROXY` |

---

## 3. AtCoder Rating 获取方案

AtCoder 没有文档化的正式公开 API，但社区和高校集训队（如 `USTSACMLand`、`AtCoderProblems`）普遍采用以下成熟方案：

### 3.1 首选方案：AtCoder 官方前端历史 JSON 接口

```http
GET https://atcoder.jp/users/{handle}/history/json
```

- **必须携带自定义 `User-Agent`**：如 `ICPC-Team-Rating/1.0 (+https://your-site.edu)`，切忌使用默认的 `python-requests/...` 或 `curl/...`，否则极易被 Cloudflare WAF 拦截。
- **典型响应**：
  ```json
  [
    {
      "IsRated": true,
      "Place": 120,
      "OldRating": 0,
      "NewRating": 412,
      "Performance": 1350,
      "InnerPerformance": 1350,
      "ContestScreenName": "abc350.contest.atcoder.jp",
      "ContestName": "AtCoder Beginner Contest 350",
      "EndTime": "2024-04-20T22:40:00+09:00"
    }
  ]
  ```
- **提取逻辑（与 `USTSACMLand/adapters/atcoder.ts` 一致）**：
  1. 过滤所有 `IsRated === true` 的条目；
  2. 按 `EndTime` 升序排列；
  3. 若有效列表非空：
     - **当前 Rating** = 最后一条的 `NewRating`；
     - **最高 Rating** = 所有条目中的 `max(NewRating)`；
     - **历史曲线** = 直接顺便拿到（无需额外发第二个请求！）。
  4. 若有效列表为空（`[]`）：该用户可能**从未打过 Rated 比赛（Unrated）**，也可能是**用户不存在**（部分情况下不存在的用户对 `/history/json` 返回空数组或 `404`）。
- **如何精确验证账号是否存在（绑定时）**：
  同步对 `GET https://atcoder.jp/users/{handle}` 发起一次检查：
  - 返回 `HTTP 200` → 账号存在（即使 `/history/json` 为 `[]`，说明是真实存在的 Unrated 新手）；
  - 返回 `HTTP 404` → 账号不存在，拒绝绑定。

### 3.2 扩展与兜底方案

1. **如果想顺便展示 AtCoder 刷题数**：
   调用 [kenkoooo/AtCoderProblems](https://github.com/kenkoooo/AtCoderProblems) 的免费公开接口：
   ```http
   GET https://kenkoooo.com/atcoder/atcoder-api/v3/user/ac_rank?user={handle}
   ```
   返回 `{"count": 325, "rank": 12450}`，非常稳定。
2. **Cloudflare 限流防护与兜底**：
   - AtCoder **不支持批量查询**，同步全队时必须**单线程串行 + 每请求间隔 1.5s ~ 2.5s**（100 名队员约 3 分钟跑完，完全在后台异步完成）。
   - 如果未来服务器 IP 遭到 Cloudflare 质询（返回 `403` 或 HTML 挑战页）：
     - 保留数据库里的旧缓存值不覆盖，仅把 `sync_status` 记为 `error` 并在后台展示告警；
     - 可选接入 **CLIST API**（`https://clist.by/api/v4/account/?resource=atcoder.jp&handle={handle}`，免费注册 API Key）作为备用兜底源。

---

## 4. 账号绑定流程与防冒充设计

### 4.1 两种绑定校验强度对比

| 模式 | 实现方式 | 适用场景 |
| :--- | :--- | :--- |
| **模式 A：存在性 + 唯一性校验（推荐默认）** | 队员登录后输入 CF/AtCoder Handle → 后端立即调用平台接口验证存在性 → 检查数据库 `UNIQUE` 约束确保未被其他队员绑定（冲突时仅提示“该账号已被绑定”，不泄露绑定者是谁）→ 保存并拉取首次 Rating | 高校集训队内部实名制（账号全由 `admin` 生成），成本最低、体验最好，管理员后台也可随时查看与强制解绑 |
| **模式 B：所有权强验证（可选增强）** | 绑定前生成一次性随机挑战（例如：让队员在 2 分钟内把 CF 的 `First Name` 临时改成验证码，或向指定入门题提交一次故意编译错误 CE 的代码），后端查 API 验证通过后再正式绑定 | 防止个别学生恶作剧绑定 `tourist` 等大佬账号 |

> **务实建议**：因为你们系统没有公开注册、全是集训队实名学生，**优先采用模式 A**，同时在管理后台给 `admin` 留一个「解绑/修改任意成员外部账号」的入口即可。

### 4.2 同步状态与容错设计

在 `external_ratings` 表中记录 `sync_status` 与 `synced_at`，前后端交互遵循以下规则：

1. **绑定成功即同步**：队员保存 Handle 时，后端同步完成一次拉取并返回最新 Rating（如果外部站点超时，允许先保存 Handle，标为 `pending` 由后台重试）。
2. **定时自动同步**：内置定时任务（例如 APScheduler / Cron），每天固定时间（如 `03:00` 和 `15:00`）批量刷新所有活跃成员的 CF & AtCoder 数据。
3. **手动刷新冷却**：个人主页右上角给本人提供「刷新外部 Rating」按钮，限制 **每 10 分钟最多手动触发 1 次**，防止反复点击把服务器 IP 刷进限流黑名单。
4. **失败不丢数据**：外部接口失败时，**保留上一次成功的 Rating 显示**，仅在旁边用小图标提示上次更新时间（如 `更新于 3 小时前`）。

---

## 5. 前端个人主页展示与官方段位配色参考

个人主页建议在「校内 Elo-MMR 折线图」上方并排展示三张卡片：**校内 Rating（主卡片）**、**Codeforces**、**AtCoder**，点击外部卡片可直接跳转 `https://codeforces.com/profile/{handle}` 和 `https://atcoder.jp/users/{handle}`。

### 5.1 Codeforces 官方段位色表

| Rating 区间 | Rank 称号 | 颜色 |
| :--- | :--- | :--- |
| `Unrated` | Unrated | `#000000` / 灰色标签 |
| `< 1200` | Newbie | `#808080`（灰） |
| `1200 ~ 1399` | Pupil | `#008000`（绿） |
| `1400 ~ 1599` | Specialist | `#03A89E`（青） |
| `1600 ~ 1899` | Expert | `#0000FF`（蓝） |
| `1900 ~ 2099` | Candidate Master | `#AA00AA`（紫） |
| `2100 ~ 2299` | Master | `#FF8C00`（橙） |
| `2300 ~ 2399` | International Master | `#FF8C00`（橙） |
| `2400 ~ 2599` | Grandmaster | `#FF0000`（红） |
| `2600 ~ 2999` | International Grandmaster | `#FF0000`（红） |
| `>= 3000` | Legendary Grandmaster | 首字母黑 + 其余 `#FF0000` |

### 5.2 AtCoder 官方段位色表

| Rating 区间 | 颜色名称 | 颜色（Hex） |
| :--- | :--- | :--- |
| `Unrated` | Unrated | `#808080` |
| `1 ~ 399` | Gray | `#808080`（灰） |
| `400 ~ 799` | Brown | `#804000`（棕） |
| `800 ~ 1199` | Green | `#008000`（绿） |
| `1200 ~ 1599` | Cyan | `#00C0C0`（青） |
| `1600 ~ 1999` | Blue | `#0000FF`（蓝） |
| `2000 ~ 2399` | Yellow | `#C0C000`（黄） |
| `2400 ~ 2799` | Orange | `#FF8000`（橙） |
| `>= 2800` | Red | `#FF0000`（红） |

---

## 6. 参考开源实现索引

- **[greenthree/USTSACMLand](https://github.com/greenthree/USTSACMLand)**：`supabase/functions/_shared/adapters/codeforces.ts` 与 `atcoder.ts` 展示了非常严谨的响应 Schema 校验、失败分类（`not_found` / `rate_limited` / `schema_changed`）和重试策略。
- **[kenkoooo/AtCoderProblems](https://github.com/kenkoooo/AtCoderProblems)**：AtCoder 生态最权威的开源数据聚合与刷题 API 实现。
- **Codeforces Official API Docs**：<https://codeforces.com/apiHelp>
