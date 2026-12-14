# USST XCPC Rating Admin MCP Server

基于官方 Python MCP SDK（`mcp`）构建的 **USST XCPC Rating 管理员 MCP 服务**。

通过标准 REST API + 环境变量凭据连接任意运行中的 USST XCPC Rating 实例（本地开发或线上服务器），**无需数据库直连、不包含任何硬编码密钥或真实队员数据**。

## 提供的能力（32 个工具 + 2 份内置规范文档）

| 分类 | 工具 |
| --- | --- |
| **系统与只读查询** | `health_check`、`list_seasons`、`get_leaderboard`、`list_contests`、`get_contest_detail`、`get_member_profile` |
| **队员管理** | `list_members`、`create_member`、`batch_create_members`、`update_member`、`reset_member_password`、`delete_member` |
| **比赛导入与补录** | `preview_contest_import`（支持本地文件或文本、无学号按姓名匹配、Unrated）、`commit_contest_import`（支持 `row_bindings` 处理重名/排除不活跃）、`update_contest`、`delete_contest`、`get_contest_roster`、`update_contest_roster`、`get_season_pending_backfills`、`backfill_season_members` |
| **赛季与算分回放** | `reset_season`、`activate_season`、`freeze_season`、`recalculate_season`、`get_replay_status` |
| **集训队荣誉墙** | `list_honors`、`create_honor_award`（支持 XCPC 独立冠亚季军）、`preview_honors_csv`、`commit_honors_import`、`update_honor_contest`、`delete_honor_award` |
| **外站同步** | `sync_external_ratings`（Codeforces & AtCoder 全队同步） |
| **内置资源指南** | `usst://guides/import-format`、`usst://guides/honors-format` |

---

## 环境变量配置

| 变量名 | 必填 | 说明 |
| --- | :---: | --- |
| `USST_RATING_BASE_URL` | 是 | 服务根地址，例如本地 `http://127.0.0.1:8000` 或线上 `https://<你的域名>/rating` |
| `USST_RATING_ADMIN_USERNAME` | 否 | 管理员账号，默认 `admin` |
| `USST_RATING_ADMIN_PASSWORD` | 是* | 管理员密码（启动后按需自动登录并缓存 JWT，过期自动续签） |
| `USST_RATING_TOKEN` | 否* | 可选，直接传入已签发的管理员 Bearer JWT（与密码二选一） |
| `USST_RATING_TIMEOUT` | 否 | HTTP 超时秒数，默认 `60` |

> 请勿将真实密码写入代码仓库或提交到 Git。

---

## 客户端接入示例

### 使用 `uv` 直接启动（推荐，跨平台零配置）

```json
{
  "mcpServers": {
    "usst-xcpc-rating": {
      "command": "uv",
      "args": ["run", "--directory", "/path/to/usst-xcpc-rating/mcp", "usst-rating-mcp"],
      "env": {
        "USST_RATING_BASE_URL": "http://127.0.0.1:8000",
        "USST_RATING_ADMIN_USERNAME": "admin",
        "USST_RATING_ADMIN_PASSWORD": "<你的管理员密码>"
      }
    }
  }
}
```

> 连接线上子路径部署时，将 `USST_RATING_BASE_URL` 改为 `https://<你的服务器域名或IP>/rating`（不要带末尾 `/api`）。

---

## 本地运行测试

```bash
cd mcp
uv venv .venv
uv pip install --python .venv/bin/python -e ".[dev]"   # Windows: .venv\Scripts\python.exe
.venv/bin/pytest -v                                   # Windows: .venv\Scripts\pytest.exe -v
```
