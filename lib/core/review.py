"""只列出已有计划。写入复用原有整批操作与锁。"""
import argparse
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from browse import VERSION
import curate
import layout
import memory as m

API = 1


def batches(root, cfg):
    inbox = root / m.INBOX
    plans = m.st.read_json(inbox / "merge.json", [])
    moves = m.st.read_json(inbox / "layout-plan.json", {})
    if not plans and not moves:
        return []
    rows = m.read_rows(root)
    current = {r["id"]: r for r in rows}
    result = []
    if plans:
        groups = []
        stale = False
        for p in plans:
            refs = [current.get(i) for i in p["ids"]]
            stale |= not all(refs) or m.key(refs) != p["key"]
            groups.append(dict(title=p["title"], body=p["body"], originals=refs))
        result.append(dict(kind="merge", batch=m.key(plans), stale=stale, groups=groups))
    if moves:
        pins = m.st.read_json(inbox / "pins.json", {})
        stale = moves["snapshot"] != m.key([rows, layout.options(cfg), pins])
        result.append(dict(kind="layout", batch=m.key(moves), stale=stale,
                           moves=moves["moves"], changes=moves["changes"]))
    return result


def run(args):
    root, cfg = m.config()
    inbox = root / m.INBOX
    if inbox.resolve() != inbox or (inbox / "relocate.json").exists():
        return dict(error="RELOCATING")
    library = m.key(str(root))
    if args.action == "pending":
        return dict(library=library, root=str(root), batches=batches(root, cfg))
    if args.library != library:
        return dict(error="STALE")
    try:
        if args.action == "apply":
            count = layout.apply(root, cfg, args.batch)
        else:
            count = curate.apply(root, cfg, args.action, args.batch)
    except (KeyError, ValueError):
        return dict(error="STALE")
    return dict(batch=args.batch, action=args.action, count=count)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="action", required=True)
    commands.add_parser("pending")
    for action in ("accept", "reject", "apply"):
        parser = commands.add_parser(action)
        parser.add_argument("--batch", required=True)
        parser.add_argument("--library", required=True)
    args = cli.parse_args()
    try:
        result = run(args)
    except PermissionError:
        result = dict(error="ACCESS_DENIED")
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        result = dict(error="INVALID_LIBRARY")
    ok = "error" not in result
    print(m.dump(dict(result, api=API, version=VERSION, ok=ok)))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
