"""以原库为依据生成中文手册，原条目、审批和旧链接保持不变。"""
import argparse
import html
from collections import defaultdict
from datetime import datetime
from pathlib import Path
import re
import subprocess
import sys

sys.dont_write_bytecode = True
import history
import layout
import memory as m
from memory import require, st

import catalog
import book_model as model
from book_model import DRAFT, CHECK, SECTIONS, ask, edit, validate, label, plain

MARK = "<!-- ai-steward handbook v2.5 -->"
OLD_MARK = "<!-- ai-steward handbook v2.4 -->"


def originals(rows):
    # 已批准的内容合并会将源编号放在末行；逐层追溯，保留历史库的会话链接。
    known = {r["id"]:r for r in rows}
    def walk(row,seen):
        if row["id"] in seen:
            return
        seen.add(row["id"])
        if row["source"].startswith("merge-"):
            ids = row["body"].rsplit("\n来源 ",1)[-1].splitlines()[0].split("、")
            refs = [known[i] for i in ids if i in known and known[i]["status"]=="merged"
                    and known[i]["project"]==row["project"]]
            if refs:
                for ref in refs:
                    yield from walk(ref,seen)
                return
        yield row
    return {r["id"]:list(walk(r,set())) for r in rows if r["status"]!="merged"}


def citations(root,path,refs):
    for r in refs:
        sid = r["source"].rsplit("#",1)[0]
        origin = st.read_json(root/m.INBOX/"origins"/(m.key(sid)+".json"),{})
        url = layout.rel(path,root/r["path"])
        line = f'- [{r["source"]}]({url}) · {r["date"]}'
        if origin and Path(origin["path"]).is_absolute():
            line += " · [原会话文件]("+Path(origin["path"]).as_uri()+")"
        yield line


def article(root,path,page):
    lines = ["---","id: "+page["id"],"status: "+page["status"],"date: "+page["date"],
             "occurrences: "+str(page["count"]),"---",MARK,"","# "+page["title"],"",
             "## 一句话结论","",page["summary"],""]
    for field,title in SECTIONS:
        lines += ["## "+title,""]
        if field=="steps":
            lines.extend(f"{i}. {s}" for i,s in enumerate(page[field],1))
        else:
            value = page[field]
            if field=="pitfall" and "\n" in value:
                note,errors = value.split("\n",1)
                value = note+"\n\n<pre>"+html.escape(errors)+"</pre>"
            lines.append(value)
        lines.append("")
    lines += ["## 出现次数","",str(page["count"])+" 次（按独立会话计）","","## 来源会话",""]
    lines.extend(citations(root,path,page["sources"]))
    return "\n".join(lines)+"\n"


def listing(index,pages):
    for p in pages:
        title = p["title"].replace("[","\\[").replace("]","\\]")
        yield f'- [{title}]({layout.rel(index,p["path"])}) · {p["count"]} 次 · {p["summary"]}'


def render(root,pages):
    book = root/"手册"
    tree = defaultdict(list)
    docs = {}
    mapping = {}
    for p in pages:
        folder = book/catalog.directory(p["directory"])
        path = folder/(m.name(p["slug"])+".md")
        # 同名页使用固定后缀，移出冲突页后不能让别的页占用它的路径。
        if path in docs or p.get("suffix"):
            p.setdefault("suffix",m.key(p["ids"])[:10])
            path = folder/(m.name(p["slug"]+"-"+p["suffix"])+".md")
        p["file"] = path.relative_to(book).as_posix()
        p["path"] = path
        docs[path] = article(root,path,p)
        for r in p["refs"]+p["sources"]:
            mapping[r["path"]] = path.relative_to(root).as_posix()
        for node in [folder,*folder.parents]:
            tree[node].append(p)
            if node==book:
                break
    overview = root/"总览.md"
    lines = [MARK,"","# 个人经验总览","",f"共 {len(pages)} 条经验，按来源会话去重计次。","","## 分类树",""]
    ranked = sorted(pages,key=lambda p:(p["count"],p["date"]),reverse=True)
    def order(node):
        parts = node.relative_to(book).parts
        return (0 if not parts or parts[0]=="通用经验" else 1,parts)
    for node in sorted(tree,key=order):
        items = tree[node]
        index = node/"INDEX.md"
        depth = len(node.relative_to(book).parts)
        lines.append("  "*depth+f"- [{node.name}]({layout.rel(overview,index)}) · {len(items)} 条")
        scope = "、".join(dict.fromkeys(p["topic"] for p in items)) if depth<3 else "、".join(
            dict.fromkeys(p["title"] for p in items))
        content = [MARK,"","# "+node.name,"","这里收录"+scope+"相关的处理经验。",""]
        for child in sorted((d for d in tree if d.parent==node),key=order):
            content.append(f"- [{child.name}]({layout.rel(index,child/'INDEX.md')}) · {len(tree[child])} 条")
        content += ["","## 问题与结论",""]
        content.extend(listing(index,sorted(items,key=lambda p:(p["count"],p["date"]),reverse=True)))
        docs[index] = "\n".join(content)+"\n"
    lines += ["","## 最常遇到的 10 个问题","",*listing(overview,ranked[:10]),"",
              "## 最近新增","",*listing(overview,sorted(pages,key=lambda p:p["date"],reverse=True)[:10])]
    docs[overview] = "\n".join(lines)+"\n"
    by_id = {r["id"]:mapping[r["path"]] for p in pages for r in p["refs"]+p["sources"]}
    for old,rid in st.read_json(root/m.INBOX/"legacy-paths.json",{}).items():
        if rid in by_id:
            mapping.setdefault(old,by_id[rid])
    return docs,mapping


def fingerprint(text):
    # layout.relocate 会改写来源文档的相对路径，不能将这类改动误判为手改正文。
    return m.key(re.sub(r"(\]\()\.\./[^)]+(\))",r"\1来源\2",text))


def protect_articles(root,pages,errors):
    # 私人文件、手改页留在原处。其他页仍可发布，冲突路径保留原指纹供下轮复核。
    previous = st.read_json(root/m.INBOX/"handbook-files.json",{})
    old = {p["file"]:p for p in catalog.pages(root) if "file" in p}
    for err in st.read_json(root/m.INBOX/"handbook-conflicts.json",[]):
        old.setdefault(err["file"],err)
    current = {p["file"]:p for p in pages}
    protected = set()
    blocked = set()
    for name in sorted(old.keys()|current.keys()):
        path = root/"手册"/name
        require(path.resolve()==path and root/"手册" in path.parents,"手册路径异常")
        if not path.exists():
            continue
        rel = path.relative_to(root).as_posix()
        try:
            content = path.read_text(encoding="utf8")
            if fingerprint(content)==previous.get(rel):
                continue
            if name in current and article(root,path,current[name])==content:
                continue
        except (OSError,UnicodeError):
            pass
        protected.add(rel)
        affected = {i for p in (old.get(name),current.get(name)) if p for i in p["ids"]}
        blocked.update(affected)
        errors.append(issue(sorted(affected),"发布",ValueError("请先另存个人文件或手改内容："+rel)))
    m.save(root/m.INBOX/"handbook-conflicts.json",
           [dict(file=name,ids=(old.get(name) or current[name])["ids"]) for name in old.keys()|current.keys()
            if "手册/"+name in protected])
    if blocked:
        pages[:] = [p for p in pages if not blocked.intersection(p["ids"])]
    return protected


def publish(root,docs,mapping,protected=()):
    state = root/m.INBOX/"handbook-files.json"
    previous = st.read_json(state,{})
    updated = {p.relative_to(root).as_posix():fingerprint(text) for p,text in docs.items()}
    for name in protected:
        if name in previous:
            updated[name] = previous[name]
    for name in (set(previous)|set(updated))-set(protected):
        path = root/name
        require((path==root/"总览.md" or root/"手册" in path.parents) and path.suffix==".md"
                and path.resolve()==path,"手册路径异常")
        if path.exists():
            old = path.read_text(encoding="utf8")
            require((MARK in old or OLD_MARK in old) and fingerprint(old) in (previous.get(name),updated.get(name)),
                    "手册目标已有个人文件或手改内容，请先另存："+name)
    # 中断后允许重写与本次内容相同的生成文件。
    for path,text in docs.items():
        if not path.exists() or path.read_text(encoding="utf8")!=text:
            m.write(path,text)
    for name in previous.keys()-updated.keys():
        path = root/name
        if path in docs:
            continue
        path.unlink(missing_ok=True)
        for d in path.parents:
            if d==root or not d.exists() or any(d.iterdir()):
                break
            d.rmdir()
    m.save(root/m.INBOX/"handbook-map.json",mapping)
    m.save(state,updated)
    layout.front(root)


def active(root):
    rows = m.rows(root)
    refs = originals(rows)
    return [dict(r,origins=refs[r["id"]]) for r in rows if r["id"] in refs and
            not any(m.excluded(root,x["source"].rsplit("#",1)[0]) for x in refs[r["id"]])]



def revision(page,rows):
    return m.key([{k:v for k,v in rows[i].items() if k not in ("path","origins")} for i in sorted(page["ids"])])


def refresh(root,pages,errors=None):
    for p in pages:
        catalog.normalize(p)
        p["sources"] = [x for r in p["refs"] for x in r["origins"]]
        p["sourceIds"] = [r["id"] for r in p["sources"]]
        p["sessions"] = sorted({r["source"].rsplit("#",1)[0] for r in p["sources"]})
        p["corrections"] = sorted({r["source"] for r in p["sources"] if "常被纠正" in r["tags"]})
        p["count"] = len(p["sessions"])
        p["revision"] = revision(p,{r["id"]:r for r in p["refs"]})
    docs,mapping = render(root,pages)
    protected = protect_articles(root,pages,errors) if errors is not None else set()
    if protected:
        docs,mapping = render(root,pages)
    publish(root,docs,mapping,protected)
    m.save(root/catalog.PAGES,[
        {k:v for k,v in p.items() if k not in ("refs","path","sources")} for p in pages])


def prune(root):
    """在撤销的原库写锁中同步移出受影响的整页，不触发模型。"""
    cached = catalog.pages(root)
    if cached:
        rows = {r["id"]:r for r in active(root)}
        kept = [dict(p,refs=[rows[i] for i in p["ids"]]) for p in cached if set(p["ids"])<=rows.keys()]
        if len(kept)!=len(cached):
            refresh(root,kept)
            catalog.preview(root,catalog.pages(root),catalog.settings(root))


def backup(root):
    import zipfile
    dest = root/m.INBOX/"backups"
    require(dest.resolve()==dest,"备份目录不能为链接")
    dest.mkdir(exist_ok=True)
    path = dest/("handbook-"+datetime.now().strftime("%Y%m%d-%H%M%S-%f")+".zip")
    with zipfile.ZipFile(path,"x",zipfile.ZIP_DEFLATED) as archive:
        for file in root.rglob("*"):
            if dest in file.parents or not file.is_file() or file.suffix==".lock":
                continue
            require(file.resolve()==file,"备份范围内不能有链接")
            archive.write(file,file.relative_to(root))
    return str(path.relative_to(root))


def issue(ids,stage,exc):
    return dict(ids=ids,stage=stage,reason=stage+"："+(str(exc) or type(exc).__name__)[:500])


def plan(root,cfg,rows,old,rules,rebuild,priority,errors):
    # 没有 scope 的旧文件只读复核，保留原文件、证据和审批编号。
    domains = defaultdict(list)
    legacy = [model.summarize(r,200) for r in rows.values() if "scope" not in r]
    scopes = {}
    for batch in model.batches(legacy):
        try:
            result = ask(root,cfg,model.SCOPE,dict(items=batch))
            scopes.update({i:k for k in ("general","repo") for i in result[k]})
        except history.AwaitReply:
            raise
        except Exception as exc:
            errors.append(issue([r["id"] for r in batch],"旧库归属",exc))
    for i,r in rows.items():
        scope = r.get("scope",scopes.get(i))
        if scope:
            domains[None if scope=="general" else r["project"]].append(r)
    aligned = {}
    aliases = {}
    for p in old:
        if p["repo"]!="通用经验" and p["ids"] and p["ids"][0] in rows:
            aliases[p["repo"]] = rows[p["ids"][0]]["project"]
    for project,group in sorted(domains.items(),key=lambda d:(not any(r["id"] in priority for r in d[1]),d[0] or "")):
        ids = {r["id"] for r in group}
        existing = [p for p in old if set(p["ids"])<=ids]
        complete = ids=={i for p in existing for i in p["ids"]}
        if (complete and not rebuild and not priority.intersection(ids)
                and all(p.get("revision")==revision(p,rows) for p in existing)):
            for p in existing:
                aligned[p["id"]] = dict(ids=p["ids"],position={k:p[k] for k in ("repo","task","topic")},
                                        reason=p.get("reason",""),target=p["id"],reuse=True)
            continue
        prefix = "通用经验" if project is None else "工程/"+next((p["repo"] for p in existing),project)
        vocab = {tuple(path.split("/")[-2:]) for path in rules["vocabulary"] if path.startswith(prefix+"/")}
        vocab.update((p["task"],p["topic"]) for p in existing)
        try:
            for keys,pos,target,reason in model.align(root,cfg,project,group,existing,vocab,rebuild):
                require(project is None or pos["repo"]!="通用经验","工程目录不能命名为通用经验")
                require(aliases.setdefault(pos["repo"],project)==project,"仓库中文名冲突，请核对别名")
                ident = target or m.key(keys)
                job = aligned.setdefault(ident,dict(ids=[],position=pos,reason=reason,target=target))
                job["ids"].extend(keys)
        except history.AwaitReply:
            raise
        except Exception as exc:
            remaining = ids-{i for job in aligned.values() for i in job["ids"]}
            if remaining:
                errors.append(issue(sorted(remaining),"归属或对齐",exc))
    jobs = list(aligned.values())
    # 规则以原始编号为锚。手工合并优先于本轮模型分组，允许跨目录。
    for rule in rules["merges"]:
        members = [i for i in rule if i in rows]
        if len(members)<2:
            continue
        related = [j for j in jobs if set(j["ids"]).intersection(members)]
        if not set(members)<={i for j in related for i in j["ids"]}:
            continue
        first = next(j for j in related if members[0] in j["ids"])
        if len(related)==1:
            first["forced"] = True
            continue
        for job in related:
            job["ids"] = [i for i in job["ids"] if i not in members]
            job["reuse"] = False
        jobs.append(dict(ids=members,position=first["position"],target=None,reason="手动合并",forced=True))
    return sorted([job for job in jobs if job["ids"]],key=lambda j:not priority.intersection(j["ids"]))


def organize(root,cfg,rows,old,rules,rebuild):
    retry = root/m.INBOX/"handbook-retry.json"
    priority = {i for e in st.read_json(retry,[]) for i in e["ids"]}
    errors = []
    checkpoint = root/m.INBOX/"handbook-plan.json"
    last = st.read_json(checkpoint,{})
    signature = m.key([rows,{k:v for k,v in rules.items() if k not in ("version","proposed")},sorted(model.VERSIONS.values())])
    # 上次成功的页改变了候选表。原料和覆盖规则没变时，直接接续已对齐的组。
    if priority and not rebuild and last.get("signature")==signature and last["complete"]:
        jobs = sorted(last["jobs"],key=lambda j:not priority.intersection(j["ids"]))
    else:
        jobs = plan(root,cfg,rows,old,rules,rebuild,priority,errors)
        m.save(checkpoint,dict(signature=signature,complete=not errors,jobs=jobs))
    owners = {p["id"]:p for p in old}
    result = []
    for job in jobs:
        group = [rows[i] for i in sorted(job["ids"])]
        previous = owners.get(job["target"])
        try:
            if job.get("reuse") and previous:
                result.append(dict(previous,refs=group))
                continue
            drafted = []
            for page in edit(root,cfg,group,job["position"],job.get("forced",False)):
                if previous and set(previous["ids"])<=set(page["ids"]):
                    page["id"] = previous["id"]
                page.update(reason=job["reason"],updated=st.stamp())
                catalog.apply_rules(page,rules)
                drafted.append(page)
            result.extend(drafted)
        except history.AwaitReply:
            raise
        except Exception as exc:
            errors.append(issue(job["ids"],"起草或证伪",exc))
            m.save(retry,errors)
    # 失败时保留仍然有效的旧页，不让失效或被排除的来源回流。
    covered = {i for p in result for i in p["ids"]}
    for p in old:
        if set(p["ids"])<=rows.keys()-covered and ("revision" not in p or p["revision"]==revision(p,rows)):
            result.append(dict(p,refs=[rows[i] for i in p["ids"]]))
    return result,errors


def summary(pages,errors):
    general = sum(p["general"] for p in pages)
    return dict(pages=len(pages),general=general,repo=len(pages)-general,
                merged=sum(len(p["ids"])>1 for p in pages),retry=len(errors),
                reasons=list(dict.fromkeys(e["reason"] for e in errors)))


def report(data):
    reason = "（"+"、".join(data["reasons"])+"）" if data["reasons"] else ""
    return "手册 {pages} 页（通用 {general}，工程 {repo}）· 待重试 {retry} 组".format(**data)+reason


def build(root,cfg,rebuild=False):
    with m.lock(root,"handbook"):
        with m.lock(root):
            if rebuild:
                print("迁移备份",catalog.begin_model(root,"rebuild") or backup(root))
            layout.recover(root)
            if any((root/d).exists() for d in ("projects","_global")):
                m.indexes(root)
            rows = {r["id"]:r for r in sorted(active(root),key=lambda r:r["id"])}
            old = catalog.pages(root)
            rules = catalog.settings(root)
            snapshot = m.key([old,rules])
        pages,errors = organize(root,cfg,rows,old,rules,rebuild)
        with m.lock(root):
            require({r["id"]:r for r in active(root)}==rows and snapshot==m.key([catalog.pages(root),catalog.settings(root)]),
                    "整理期间来源或目录已变化，请重跑")
            m.save(root/m.INBOX/"handbook-retry.json",errors)
            if pages or not rows:
                refresh(root,pages,errors)
                m.save(root/m.INBOX/"handbook-retry.json",errors)
                catalog.preview(root,catalog.pages(root),rules)
                m.proposals(root,cfg)
            data = summary(pages,errors)
            if not pages and not errors:
                data["reasons"].append("没有可归档的有效来源，请核对排除标记和原始记录")
            m.save(root/m.INBOX/"handbook-report.json",data)
            if rebuild and not errors:
                require({i for page in pages for i in page["ids"]}==rows.keys(),"手册来源未覆盖，请续跑重建")
                catalog.finish_model(root,"rebuild")
            return data


def preview_text(root):
    preview = st.read_json(root/catalog.PREVIEW,{})
    if preview:
        print("目录预览 · 待确认批次",m.key(preview))
        for move in preview["moves"]:
            print(move["to"],move["title"])


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action",choices=["rebuild"],nargs="?")
    cli.add_argument("--root")
    cli.add_argument("--interactive",action="store_true")
    args = cli.parse_args()
    try:
        root,cfg = m.config(args.root)
        if args.interactive:
            cfg["_foreground"] = root/m.INBOX/"replies"
        result = build(root,cfg,args.action=="rebuild")
        print(report(result))
        preview_text(root)
        sys.exit(int(bool(result["retry"])))
    except history.AwaitReply:
        sys.exit(3)
    except (OSError,ValueError,KeyError,TypeError,AttributeError,subprocess.SubprocessError) as exc:
        sys.exit("手册未完成，请核对后用原命令续跑："+str(exc))
