# USST XCPC 博客园写作工具

在 `blog-cli` 目录用 Python 3.10+ 安装。两个入口共用配置和同步状态。

```sh
uv tool install .
usst-blog login --url https://example.org/blog/
usst-blog whoami
usst-blog categories
```

在博客园个人设置中创建个人 API 密钥（PAT），按提示隐藏输入。login 仅保存配置，whoami 需要读取权限。配置优先级从高到低为 `--url`、`--token`、`--timeout` 对应的命令行参数，环境变量 `USST_BLOG_URL`、`USST_BLOG_TOKEN`、`USST_BLOG_TIMEOUT`，最后是 `~/.usst-blog/config.json`（POSIX 权限 0600）。默认超时 30 秒。避免在命令历史、聊天或版本库中留下密钥。

基址可以是站点根地址、含 `/blog/` 的部署地址或独立 API 服务前缀。工具会拼接 `/api/blogs`，请勿重复添加。仅使用可信站点，远程连接请使用 HTTPS。

| 操作 | 所需 Scope |
| --- | --- |
| whoami、categories、ls、pull、media | blog:read |
| upload | media:write |
| push、sync、MCP 发文 | blog:read 和 blog:write，有本地配图时另需 media:write |
| moment | blog:write，有本地配图时另需 media:write |

## 写作与同步

```sh
usst-blog ls --page 1 --page-size 20
usst-blog pull my-post -o notes.md
usst-blog push notes.md
usst-blog push notes.md --public
usst-blog sync ./articles
usst-blog media
usst-blog ls --moments
usst-blog moment "今日训练" --visibility team -i a.png --image b.jpg --tag DP
```

push 同步单个文件。sync 也可递归推送目录内的 .md 文件，遇错停止，已完成的文章仍然保留。杂谈默认公开，文章新建默认草稿。可用 `--visibility draft|private|team|public` 覆盖文件中的可见性。新文章没写标题时取文件名，分类默认“算法笔记”，若已停用则取第一项可用分类。

```md
---
title: "比赛复盘: DP"
slug: contest-dp
category: 算法笔记
tags: ["DP", "区间,树形"]
visibility: draft
cover: "./img/封面.png#crop=0,0,1,1"
show_in_plaza: true
author_pinned: false
comments_enabled: true
related_contest_slug: null
---
![示例](<img/图 (1).png> "转移状态")
```

Frontmatter 可省略，支持简单键值和标量列表。封面也可写 cover_url。正文支持 Markdown 图片、Obsidian 嵌入及 HTML img。仅推送可信文件，配图路径相对文章目录解析，图片会上传到个人图床。单图上限 10 MiB，正文重写后最多 200,000 个 Unicode 码点。pull 不导出自动或未确认摘要，显式写入 summary 可设置摘要，写 null 可清空。

- 映射保存在 `~/.usst-blog/sync-state.json`，按站点、账号和文件绝对路径区分。CLI 可用 `--state-file` 指定其他位置。首次创建超时后原路径重试即可。
- 已有同名文章时先 pull 或明确使用 `--adopt` 接管本人文章。版本冲突时先备份本地修改，用 `pull --force` 更新原文件并手工合并。只有确认要覆盖远端时才使用 `push --force`。
- 远端已不存在时可用 `--recreate`。重建不会保留访问密码，文件中显式的 visibility 仍生效。重建加密文章请显式传 `--visibility draft`。

## Typora

在图像上传服务选择自定义命令，填写 `usst-blog upload`。若图形界面找不到命令，请使用可执行文件绝对路径。Typora 会追加图片路径。成功时按顺序每行输出一个完整 URL，失败时仅写入标准错误。手工查看去重等信息可运行 `usst-blog upload --json a.png b.png`。

## 本地 stdio MCP

默认安装可直接使用 MCP 2.x。若环境必须固定在 MCP 1.6.0，请同时约束 `pydantic>=2.10,<2.12`，旧版 SDK 使用了新版 Pydantic 已移除的内部接口。

先完成 login，再在客户端加入以下配置。命令不可见时同样可填写绝对路径。请只向可信客户端开放本地文件读取和发布能力。

```json
{
  "mcpServers": {
    "usst-blog": { "command": "usst-blog-mcp", "args": [] }
  }
}
```

写作指南为 `usst-blog://guide/authoring`。可用 whoami、list_categories、list_my_posts、get_post、list_my_media 查询。upload_local_image 上传图片，publish_markdown_file 同步本地文件，upsert_post 提交已有图片 URL 的正文，create_moment 发布杂谈。更新时向 upsert_post 提供 post_id 和上次读取的 expected_updated_at。

## 测试

在仓库的 blog-cli 目录运行 `uv venv`、`uv pip install -e ".[dev]"` 和 `uv run --no-sync pytest -v`。测试使用本地模拟服务和共享夹具，不需要真实 PAT。夹具顶层 apiBase 和 uploadUrl 分别指定测试基址与模拟上传结果，cases 各项包含 input、frontmatter、body、uploads、rewritten、cover_url 或预期的 error 关键词。
