"""按仓库、任务、子类维护目录。移动需先 plan 后按批次 apply。"""
import argparse
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from itertools import combinations
import os
from pathlib import Path
import re
import sys
from urllib.parse import quote, unquote

sys.dont_write_bytecode = True
import memory as m
from memory import require, st

TASKS = {
    "排障": "闪退 崩溃 白屏 黑屏 卡顿 卡死 异常 报错 故障 返工 排障 bug",
    "验证": "回归 自验证 验收 真机 测试",
    "设计": "架构 方案 设计",
    "研发": "实现 重构 开发 构建 提交",
    "协作": "会议 沟通 待办 交接",
    "复盘": "复盘 总结 白盒",
}
LINK = re.compile(r"(\]\()([^)\r\n]+)(\))")


def options(cfg):
    mode, limit = cfg.get("layout","repo-first"), cfg.get("min_items",2)
    require(mode in ("repo-first","task-first") and type(limit) is int and limit>=1,
            "layout 须为 repo-first 或 task-first，min_items 须为正整数")
    return mode,limit


def category(r):
    text = " ".join([r["title"]]+r["tags"]).lower()
    task,sub = r["type"],""
    for group,words in TASKS.items():
        match = next((x for x in words.split() if x in text),None)
        if match:
            task,sub = group,match
            break
    for tag in r["tags"]:
        if tag.startswith("任务="):
            task = m.name(tag[3:])
        elif tag.startswith("子类="):
            sub = m.name(tag[3:])
    return [task,sub if sub!=task else ""]


def choices(root,cfg,records,pins):
    mode,limit = options(cfg)
    groups,counts = {},Counter()
    for r in records:
        rid,p = r["id"],r["project"]
        task,sub = pins.get(rid) or category(r)
        if p=="_global":
            base = ["_global",task]
        elif mode=="repo-first":
            base = ["projects",p,task]
        else:
            base = ["projects",task,p]
        if sub:
            base.append(sub)
        floor = len(base) - bool(sub)
        if mode=="repo-first" or p=="_global":
            floor -= 1
        if r["type"]=="上下文卡" and rid not in pins:
            base = ["_global"] if p=="_global" else (
                ["projects",p] if mode=="repo-first" else ["projects","上下文卡",p])
            floor = len(base)
        groups[rid] = (base,floor)
        for i in range(floor,len(base)+1):
            counts[tuple(base[:i])] += 1
    paths,used = {},set()
    for r in records:
        rid = r["id"]
        parts,floor = groups[rid]
        if rid not in pins:
            while len(parts)>floor and counts[tuple(parts)]<limit:
                parts.pop()
        filename = Path(r["path"]).name
        dest = root.joinpath(m.RAW,*parts,filename)
        if dest in used and filename=="上下文卡.md":
            dest = dest.with_name(rid+".md")
        require(dest.resolve()==dest and dest not in used,"目标路径冲突或经过链接")
        used.add(dest)
        paths[rid] = dest.relative_to(root).as_posix()
    return paths


def rel(src,dst):
    return quote(Path(os.path.relpath(dst,src.parent)).as_posix())


def recover(root):
    """在写锁内接续被中断的移动。只改仍匹配移动前指纹的库内文档。"""
    journal = root/m.INBOX/"relocate.json"
    if not journal.exists():
        return
    state = st.read_json(journal)
    def local(name):
        p = root/name
        require(p.resolve()==p and root in p.parents and p.suffix==".md"
                and p.name!="INDEX.md" and m.INBOX not in p.relative_to(root).parts,
                "异常移动路径")
        return p
    for old,new,rid in state["moves"]:
        src,dst = local(old),local(new)
        require(src.is_file()!=dst.is_file(),"恢复时找不到唯一原件")
        require(m.parse(src if src.exists() else dst)["id"]==rid,"移动源 ID 已变化")
        if src.exists():
            dst.parent.mkdir(exist_ok=True,parents=True)
            src.rename(dst)
    for name,stamp,text in state["edits"]:
        dst = local(name)
        current = dst.read_text(encoding="utf-8")
        if text!=current:
            require(m.key(current)==stamp,"中断后引用文件有改动，保留现场")
            m.write(dst,text)
    journal.unlink()


def relocate(root,records,paths):
    """只移动已解析条目。同步库内相对 Markdown 链接，原始出处字段不变。"""
    moves = {root/r["path"]:root/paths[r["id"]] for r in records if r["path"]!=paths[r["id"]]}
    if not moves:
        return
    require(not any(x.exists() for x in moves.values()),"目标已存在，拒绝覆盖")
    # 旧路径通过稳定 ID 追到最新位置。先落盘，移动中断后 recover 可接续。
    aliases = root/m.INBOX/"legacy-paths.json"
    old_paths = st.read_json(aliases,{})
    old_paths.update({r["path"]:r["id"] for r in records if root/r["path"] in moves and Path(r["path"]).parts[0]!=m.RAW})
    m.save(aliases,old_paths)
    edits = {}
    for src in root.rglob("*.md"):
        if src.name=="INDEX.md" or m.INBOX in src.relative_to(root).parts:
            continue
        require(src.resolve()==src,"引用文件不允许链接")
        dst = moves.get(src,src)
        def fix(match):
            url,mark,frag = match[2].partition("#")
            if not url or url.startswith(("/","\\")) or ":" in url:
                return match[0]
            target = (src.parent/unquote(url)).resolve()
            if root in target.parents and target.relative_to(root).parts[0] in ("projects","_global") and (
                    target.is_dir() or target.name=="INDEX.md"):
                target = root/m.RAW/target.relative_to(root)
                return "]("+rel(dst,target)+mark+frag+")"
            if root not in target.parents or (target not in moves and src==dst):
                return match[0]
            return "]("+rel(dst,moves.get(target,target))+mark+frag+")"
        old = src.read_text(encoding="utf-8")
        pieces = re.split(r"(?m)^---[ \t]*\n",old,maxsplit=2)
        start = len(old)-len(pieces[2]) if len(pieces)==3 and not pieces[0] else 0
        new = old[:start]+LINK.sub(fix,old[start:])
        if new!=old:
            edits[dst] = old,new
    journal = root/m.INBOX/"relocate.json"
    m.save(journal,dict(moves=[[r["path"],paths[r["id"]],r["id"]] for r in records
                               if r["path"]!=paths[r["id"]]],
                        edits=[[p.relative_to(root).as_posix(),m.key(old),text]
                               for p,(old,text) in edits.items()]))
    done = []
    try:
        for src,dst in moves.items():
            dst.parent.mkdir(exist_ok=True,parents=True)
            src.rename(dst)
            done.append((src,dst))
        for dst,(_,text) in edits.items():
            m.write(dst,text)
    except Exception:
        for dst,(old,_) in edits.items():
            if dst.exists():
                m.write(dst,old)
        for src,dst in reversed(done):
            dst.rename(src)
        journal.unlink()
        raise
    journal.unlink()
    for r in records:
        r["path"] = paths[r["id"]]
        if root/r["path"] in edits:
            r["body"] = m.parse(root/r["path"])["body"]
    for src in moves:
        if root/m.RAW not in src.parents:
            continue
        d = src.parent
        while d not in (root,root/m.RAW) and d.exists():
            if any(x.name!="INDEX.md" for x in d.iterdir()):
                break
            (d/"INDEX.md").unlink(missing_ok=True)
            d.rmdir()
            d = d.parent


def front(root):
    index = root/"INDEX.md"
    lines = ["# 个人经验库",""]
    if (root/"总览.md").is_file():
        lines.append("- [总览](总览.md)")
    if (root/"手册/INDEX.md").is_file():
        lines.append("- [手册](手册/INDEX.md)")
    lines.extend(["","## 归档","",f"- [原始记录]({m.RAW}/INDEX.md)"])
    if (root/m.RAW/"旧路径.md").is_file():
        lines.append(f"- [旧路径查询]({m.RAW}/旧路径.md)")
    m.write(index,"\n".join(lines)+"\n")


def sync(root,records):
    cfg = st.read_json(root/"_config.json")
    pins = st.read_json(root/m.INBOX/"pins.json",{})
    paths = choices(root,cfg,records,pins)
    relocate(root,records,paths)
    # 中断恢复及空库可能还留有旧版自动生成的索引。保留任何额外资料。
    for name in ("projects","_global"):
        old = root/name
        if old.exists():
            require(old.resolve()==old,"旧目录不能为链接")
            for d in [*sorted((p for p in old.rglob("*") if p.is_dir()),reverse=True),old]:
                index = d/"INDEX.md"
                require(index.resolve()==index,"旧索引路径经过链接")
                if index.is_file() and index.read_text(encoding="utf8").startswith("# "+d.name+"\n") and not any(
                        child!=index for child in d.iterdir()):
                    index.unlink()
                if not any(d.iterdir()):
                    d.rmdir()
    raw = root/m.RAW
    require(raw.resolve()==raw,"原始记录目录不能是链接")
    nodes = defaultdict(list)
    children = defaultdict(set)
    for base in (raw/"projects", raw/"_global"):
        nodes[base]
        children[raw].add(base)
        for d in base.rglob("*"):
            if d.is_dir():
                require(d.resolve()==d,"不支持链接目录")
                nodes[d]
                children[d.parent].add(d)
    for r in records:
        d = (root/r["path"]).parent
        while d!=raw:
            nodes[d].append(r)
            d = d.parent
    notes = []
    mode,_ = options(cfg)
    for d in sorted([raw,*nodes]):
        index = d/"INDEX.md"
        lines = ["# "+("原始记录" if d==raw else d.name),""]
        subs = sorted(children[d])
        for child in subs:
            lines.append(f"- [{child.name}]({rel(index,child/'INDEX.md')}) · {len(nodes[child])} 条")
        depth = len(d.relative_to(raw).parts)
        # 不建议合并两个代码仓。
        if d!=raw and (raw/"_global"==d or raw/"_global" in d.parents or
                        depth!=(1 if mode=="repo-first" else 2)):
            for a,b in combinations(subs,2):
                if SequenceMatcher(None,a.name,b.name).ratio()>=0.60:
                    notes.append(f'{d.relative_to(root).as_posix()} 下的 {a.name} 和 {b.name}')
        if d==raw:
            lines.extend(["","## 高频模板",""])
            for title,n in Counter(r["title"] for r in records if r["type"]=="模板"
                                   and not r["source"].startswith("merge-")).most_common(10):
                lines.append(f"- {title} × {n}")
        else:
            for r in sorted(nodes[d],key=lambda x:(x["date"],x["id"]),reverse=True):
                if (root/r["path"]).parent==d:
                    lines.append(f'- [{r["id"]}]({rel(index,root/r["path"])}) {r["date"]} '
                                 f'{r["type"]} / {r["status"]} · {r["title"]} · '+ "、".join(r["tags"]))
        m.write(index,"\n".join(lines)+"\n")
    aliases = st.read_json(root/m.INBOX/"legacy-paths.json",{})
    if aliases:
        current = {r["id"]:r for r in records}
        lookup = raw/"旧路径.md"
        lines = ["# 旧路径查询","","按旧相对路径查找当前原始记录。",""]
        for old,rid in sorted(aliases.items()):
            if rid in current:
                lines.append(f'- [{old}]({rel(lookup,root/current[rid]["path"])})')
        m.write(lookup,"\n".join(lines)+"\n")
    front(root)
    m.write(root/"目录合并建议.md","# 同层近似目录，确认前不合并\n\n"+"".join("- "+x+"\n" for x in notes))
    m.save(root/m.INBOX/"layout-alerts.json",[f"有 {len(notes)} 对近似目录，见目录合并建议.md"] if notes else [])


def plan(root,cfg,changes):
    records = m.rows(root)
    current = {r["id"]:r for r in records}
    pins = st.read_json(root/m.INBOX/"pins.json",{})
    require(isinstance(changes,dict) and changes,"按条目编号提供非空移动清单")
    for rid,value in changes.items():
        require(rid in current and isinstance(value,list) and len(value)==2,"未知条目或缺任务与子类")
        task,sub = value
        m.name(task)
        if sub!="":
            m.name(sub)
    updated = dict(pins,**changes)
    paths = choices(root,cfg,records,updated)
    moves = [{"id":r["id"],"title":r["title"],"from":r["path"],"to":paths[r["id"]]}
             for r in records if r["path"]!=paths[r["id"]]]
    return dict(snapshot=m.key([records,options(cfg),pins]),changes=changes,moves=moves)


def apply(root,cfg,token):
    with m.lock(root):
        path = root/m.INBOX/"layout-plan.json"
        preview = st.read_json(path,{})
        require(preview and m.key(preview)==token and
                preview==plan(root,cfg,preview["changes"]),"计划或来源已变化，请重新预览")
        pins = root/m.INBOX/"pins.json"
        old = st.read_json(pins,{})
        m.save(pins,dict(old,**preview["changes"]))
        try:
            m.indexes(root)
        except Exception:
            m.save(pins,old)
            m.indexes(root)
            raise
        path.unlink()
        return len(preview["moves"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root")
    sub = parser.add_subparsers(dest="action",required=True)
    sub.add_parser("plan",help="预览 {编号:[任务,子类]}").add_argument("json",type=Path)
    sub.add_parser("apply",help="仅在已确认时应用").add_argument("batch")
    args = parser.parse_args()
    root,cfg = m.config(args.root)
    if args.action=="apply":
        print("已移动",apply(root,cfg,args.batch),"条，索引已更新")
        return
    with m.lock(root):
        preview = plan(root,cfg,st.read_json(args.json))
        m.save(root/m.INBOX/"layout-plan.json",preview)
        print(m.dump(dict(preview,batch=m.key(preview))))


if __name__=="__main__":
    try:
        main()
    except (OSError,KeyError,ValueError,TypeError) as exc:
        sys.exit("目录整理未完成："+str(exc))
