import argparse
import json
import sys
from pathlib import Path

from .client import BlogClient
from .config import BlogError, load_config, redact, save_config
from .sync import pull, push


class Parser(argparse.ArgumentParser):
    def error(self, message):
        super().error(redact(message))


def parser():
    common = Parser(add_help=False, argument_default=argparse.SUPPRESS, allow_abbrev=False)
    common.add_argument("--url")
    common.add_argument("--token", metavar="PAT", help="推荐改用环境变量或 login 隐藏输入")
    common.add_argument("--timeout")
    common.add_argument("--state-file", type=Path)
    root = Parser(prog="usst-blog", parents=[common], allow_abbrev=False)
    subs = root.add_subparsers(dest="command", required=True)
    for name in (
        "login",
        "whoami",
        "categories",
        "ls",
        "media",
        "pull",
        "upload",
        "push",
        "sync",
        "moment",
    ):
        sub = subs.add_parser(name, parents=[common], allow_abbrev=False)
        if name in ("ls", "media"):
            sub.add_argument("--page", type=int, default=1)
            sub.add_argument("--page-size", type=int, default=20)
        if name == "ls":
            sub.add_argument("--moments", action="store_true")
        if name == "pull":
            sub.add_argument("key")
            sub.add_argument("-o", "--output", type=Path)
            sub.add_argument("--force", action="store_true", help="覆盖本地文件")
        if name == "upload":
            sub.add_argument("images", nargs="+")
            sub.add_argument("--json", action="store_true")
        if name in ("push", "sync"):
            sub.add_argument("path", type=Path)
            for flag in ("force", "adopt", "recreate"):
                sub.add_argument("--" + flag, action="store_true")
            group = sub.add_mutually_exclusive_group()
            group.add_argument("--visibility", choices=["draft", "team", "private", "public"])
            group.add_argument("--public", dest="visibility", action="store_const", const="public")
        if name == "moment":
            sub.add_argument("content")
            sub.add_argument("-i", "--image", action="append", default=[])
            sub.add_argument("--tag", action="append", default=[])
            sub.add_argument("--mood")
            sub.add_argument("--visibility", choices=["team", "private", "public"], default="public")
    return root


def _run(client, args):
    cmd = args.command
    state = getattr(args, "state_file", None)
    if cmd == "whoami":
        return client.whoami()
    if cmd == "categories":
        return client.categories()
    if cmd == "ls":
        return (client.moments if args.moments else client.posts)(args.page, args.page_size)
    if cmd == "media":
        return client.media(args.page, args.page_size)
    if cmd == "upload":
        images = [client.upload(p) for p in args.images]
        if args.json:
            return images
        return "\n".join(i["absolute_url"] for i in images)
    if cmd == "moment":
        return client.create_moment(args.content, args.image, args.visibility, args.tag, args.mood)
    if cmd == "pull":
        return pull(
            client, args.key, args.output or f"{args.key}.md", state_file=state, force=args.force
        )
    if args.recreate:
        print("重建默认保存为草稿，显式可见性仍生效。重建不会恢复原文访问密码。", file=sys.stderr)
    files = [args.path]
    if cmd == "sync" and args.path.is_dir():
        files = sorted(args.path.rglob("*.md"))
    results = [
        push(
            client,
            f,
            state_file=state,
            visibility=args.visibility,
            force=args.force,
            adopt=args.adopt,
            recreate=args.recreate,
        )
        for f in files
    ]
    return results if cmd == "sync" else results[0]


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        config = load_config(
            getattr(args, "url", None),
            getattr(args, "token", None),
            getattr(args, "timeout", None),
            prompt=args.command == "login",
        )
        if args.command == "login":
            save_config(config)
            print("已保存本地配置，可用 whoami 检查读取权限")
            return 0
        with BlogClient(config) as client:
            result = _run(client, args)
        text = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False)
        print(redact(text.replace(config.token, "[已隐藏]")))
        return 0
    except BlogError as exc:
        print(redact(str(exc)), file=sys.stderr)
    except (OSError, EOFError, ValueError, KeyError, TypeError):
        print("文件读取、保存或 API 数据格式错误，请检查路径和输入", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
