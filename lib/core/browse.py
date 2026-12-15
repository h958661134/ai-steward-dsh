"""AI 管家只读接口。成功及业务错误均输出一行 JSON。"""
import argparse
from collections import Counter
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import memory as m
import layout

VERSION = "2.5.0"
API = 2


SECTIONS = ("trigger","cause","steps","verify","pitfall","scope")


def handbook(root,args):
    # 按发布快照读取，既不触发整理也不把全库正文传给界面。
    cache = root/m.INBOX/"handbook-pages.json"
    m.require(cache.resolve()==cache,"手册索引路径异常")
    pages = m.st.read_json(cache,[])
    info = dict(root=str(root),total=len(pages),ready=cache.is_file())
    if args.action=="book-tree":
        counts = Counter((p["repo"],p["task"],p["topic"]) for p in pages)
        return dict(info,layout="repo-first",groups=[
            dict(project=repo,task=task,sub=topic,count=n)
            for (repo,task,topic),n in sorted(counts.items())])
    items = []
    for p in pages:
        item = dict(id=p.get("id","KB-"+m.key(sorted(p["ids"]))),project=p["repo"],task=p["task"],
                    sub=p["topic"],date=p["date"],title=p["title"],summary=p["summary"],count=p["count"])
        if args.action=="book-search":
            if any(getattr(args,k) not in (None,item[k]) for k in ("project","task","sub")):
                continue
            text = " ".join(str(value) for value in [*item.values(),*(p[k] for k in SECTIONS)]).casefold()
            if all(w in text for w in args.text.casefold().split()):
                items.append(item)
            continue
        if args.id!=item["id"]:
            continue
        ids = p.get("sourceIds",p["ids"])
        if args.action=="book-source" and args.record not in ids:
            return dict(error="NOT_FOUND")
        records = {r["id"]:r for r in m.read_rows(root) if r["id"] in ids}
        if any(i not in records or m.excluded(root,records[i]["source"].rsplit("#",1)[0]) for i in ids):
            return dict(error="STALE")
        if args.action=="book-source":
            original = records[args.record]
            return dict(info,entry={k:original[k] for k in ("id","title","date","source","body","evidence")})
        item.update({k:p[k] for k in SECTIONS})
        item["sources"] = [{k:records[i][k] for k in ("id","title","date","source")} for i in ids]
        return dict(info,entry=item)
    if args.action!="book-search":
        return dict(error="NOT_FOUND")
    items.sort(key=lambda x:(x["count"],x["date"],x["id"]),reverse=True)
    return dict(info,items=items)


def browse(args):
    root, cfg = m.config(args.root)
    journal = root / m.INBOX / "relocate.json"
    if journal.exists():
        return dict(error="RELOCATING")
    if args.action.startswith("book-"):
        result = handbook(root,args)
        return dict(error="RELOCATING") if journal.exists() else result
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
    for prefix in ("","book-"):
        commands.add_parser(prefix+"tree")
        search = commands.add_parser(prefix+"search")
        search.add_argument("--text", default="")
        for field in ("project", "task", "sub"):
            search.add_argument("--" + field)
        commands.add_parser(prefix+"detail").add_argument("--id", required=True)
    source = commands.add_parser("book-source")
    source.add_argument("--id",required=True)
    source.add_argument("--record",required=True)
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
