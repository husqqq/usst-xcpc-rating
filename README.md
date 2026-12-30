# USST XCPC Rating System (`usst-xcpc-rating`)

上海理工大学（USST）ICPC / XCPC 集训队内部 Rating 管理系统。

## 核心特性

- **算法引擎（可插拔）**：内置忠实复现自 [EbTech/Elo-MMR](https://github.com/EbTech/Elo-MMR) 的 `SimpleEloMMR`，**初始分 1400、关闭新人平滑过渡**，并采用**非增量全量回放（Event Replay）**——管理员任意增删改历史比赛，系统都在 PostgreSQL 事务内按时间线重放整个赛季。
- **学号唯一 ID + 无自助注册**：取消公开注册，仅唯一超级管理员 `admin` 可单个/批量生成队员账号；每位队员以 **学号 `student_id`** 作为全局唯一 ID、登录账号与榜单匹配键。
- **活跃度控制与赛季重置**：
  - `admin` 可随时将队员标记为「不活跃」（从公开总榜隐藏，但保留历史比赛记录与历史算分贡献）；
  - 支持一键**赛季重置**：开启新赛季后全员起点重回 **1400**，往届赛季的榜单、比赛与曲线完整归档可随时切换查看。
- **多源榜单转换与导入（可插拔）**：定义唯一标准导入格式（Canonical Contest JSON v1），内置 **DOMjudge（API v4 JSON / results.tsv）** 与 **Excel / CSV（`.xlsx` / `.csv`）** 转换器，支持网页后台上传预览校验与独立 CLI 转换脚本。
- **个人主页展示 Codeforces & AtCoder Rating（可插拔）**：队员登录后可绑定自己的 CF / AtCoder 账号，后端缓存 + 定时批量同步 + 带冷却手动刷新，主页以官方配色卡片与 ECharts 折线图展示。
- **PostgreSQL 16 + 高扩展架构**：全表使用 Alembic 管理迁移并预留 `JSONB` 扩展字段；算分引擎、榜单导入器、外部 OJ 适配器均采用 Registry 插件模式。

---

## 文档目录

- [平台用户使用帮助手册（Rating 系统 + 博客园）](docs/user-guide.md)
- [系统整体设计与技术规格（PostgreSQL + Elo-MMR + 扩展架构）](docs/system-design.md)
- [统一榜单导入格式规范与转换指南（DOMjudge & Excel）](docs/import-format-guide.md)
- [个人主页绑定与同步 Codeforces / AtCoder Rating 实现文档](docs/cf-atcoder-sync-guide.md)
- [管理员 MCP Server 使用与接入指南（`mcp/`）](mcp/README.md)

---

## 快速部署（Docker Compose 一键上线）

```bash
git clone https://github.com/husqqq/usst-xcpc-rating.git
cd usst-xcpc-rating
cp .env.example .env
# 编辑 .env，务必修改 JWT_SECRET_KEY 与 ADMIN_PASSWORD
docker compose up -d --build
```

部署完成后访问 `http://<你的服务器IP>:8080`（可通过 `.env` 的 `WEB_PORT` 修改端口），使用 `admin` 和你配置的密码登录管理后台。

---

## 本地开发运行

### 1. 后端（FastAPI + PostgreSQL）

```bash
createdb usst_xcpc_rating
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
export DATABASE_URL="postgresql+psycopg://<pg_user>@localhost:5432/usst_xcpc_rating"
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

### 2. 前端（React + Vite + Tailwind + ECharts）

```bash
cd frontend
npm install
npm run dev
```

打开 `http://localhost:5173`（Vite 会自动将 `/api/*` 代理到本地 `8000` 端口）。

### 3. 命令行榜单转换工具（DOMjudge / Excel → 唯一标准 JSON）

```bash
# DOMjudge 导出转换
python backend/scripts/convert_contest.py domjudge \
  --scoreboard scoreboard.json --teams teams.json \
  --contest-id 2026-10-18-r1 --title "2026级新生训练赛 #1" \
  --time "2026-10-18T14:00:00+08:00" -o r1.contest.json

# Excel / CSV 转换
python backend/scripts/convert_contest.py excel \
  --input 2026新生赛第一场.xlsx \
  --contest-id 2026-10-18-r1 --title "2026级新生训练赛 #1" \
  --time "2026-10-18T14:00:00+08:00" -o r1.contest.json
```

---

## 运行测试

```bash
cd backend
.venv/bin/pytest -v
```
