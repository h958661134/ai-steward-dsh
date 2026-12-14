"""AI 管家只读接口。成功及业务错误均输出一行 JSON。"""
import argparse
from collections import Counter
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import memory as m
import layout

VERSION = "2.3"
API = 1


def browse(args):
    root, cfg = m.config(args.root)
    journal = root / m.INBOX / "relocate.json"
    if journal.exists():
        return dict(error="RELOCATING")
    pins = m.st.read_json(root / m.INBOX / "pins.json", {})
    records = m.read_rows(root)
    if journal.exists():
        return dict(error="RELOCATING")
    for r in records:
        task, sub = pins.get(r["id"]) or layout.category(r)
        r.update(task=task, sub=sub)
    info = dict(root=str(root), total=len(records))
    if args.action == "tree":
        counts = Counter((r["project"], r["task"], r["sub"]) for r in records)
        return dict(info, layout=layout.options(cfg)[0], groups=[
            dict(project=p, task=t, sub=s, count=n)
            for (p, t, s), n in sorted(counts.items())])
    if args.action == "detail":
        for r in records:
            if r["id"] == args.id:
                return dict(info, entry=r)
        return dict(error="NOT_FOUND")
    words = args.text.casefold().split()
    items = []
    for r in records:
        if any(value is not None and r[k] != value for k, value in (
                ("project", args.project), ("task", args.task), ("sub", args.sub))):
            continue
        if words:
            text = " ".join(str(v) for v in r.values()).casefold()
            if not all(word in text for word in words):
                continue
        items.append({k: r[k] for k in ("id", "project", "task", "sub", "type",
                                         "title", "date", "status")})
    items.sort(key=lambda r: (r["date"], r["id"]), reverse=True)
    return dict(info, items=items)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--root")
    cli.add_argument("--json", action="store_true", help="默认格式")
    commands = cli.add_subparsers(dest="action", required=True)
    commands.add_parser("tree")
    search = commands.add_parser("search")
    search.add_argument("--text", default="")
    for field in ("project", "task", "sub"):
        search.add_argument("--" + field)
    commands.add_parser("detail").add_argument("--id", required=True)
    args = cli.parse_args()
    try:
        result = browse(args)
    except PermissionError:
        result = dict(error="ACCESS_DENIED")
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        result = dict(error="INVALID_LIBRARY")
    ok = "error" not in result
    print(m.dump(dict(result, version=VERSION, api=API, ok=ok)))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
