"""个人经验库。文件头为事实源，索引和提醒可以重建。"""
import argparse
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import date, datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import quote

sys.dont_write_bytecode = True
import steward as st
from redact import compile_rules, redact_obj

SKILL = st.SKILL_ROOT
TYPES = "上下文卡 流程 经验 工作记录 项目经验 决策 AI用法 模板 未决".split()
FIELDS = "id type project title tags date source evidence status confidence".split()
OPTIONAL = ["scope"]
INBOX = "_inbox"
RAW = "_原始记录"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, allow_nan=False)


def key(obj):
    return hashlib.sha256(dump(obj).encode()).hexdigest()[:24]


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=str(path.parent), delete=False,
                                     encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.replace(f.name, path)


def save(path, obj):
    write(path, json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n")


@contextmanager
def lock(root, name="write"):
    # OS releases locks on crash. Model calls use a separate scan lock.
    with (root / INBOX / (name + ".lock")).open("a+b") as f:
        f.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def pointer():
    return st.home_dir() / "experience.json"


def config(value=None):
    location = value or st.read_json(pointer(), {}).get("root")
    require(location, "首次请指定个人经验库目录，执行 memory.py init ROOT")
    root = Path(location).expanduser().resolve()
    require(SKILL not in root.parents and root!=SKILL,"请使用技能目录外的个人库")
    cfg = st.read_json(root / "_config.json")
    require(cfg and cfg.get("version") == 2, "经验库配置缺失或版本不符，请核对路径")
    for field in ("stale_days","threshold","top_k"):
        require(type(cfg.get(field)) is int and cfg[field]>0, field+" 须为正整数")
    import layout
    layout.options(cfg)
    return root, cfg


def init(root, sources=None, interactive=False):
    from history import FORMAT
    root = Path(root).expanduser().resolve()
    require(SKILL not in root.parents and root != SKILL, "请选技能目录外的私有目录")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    new = not (root / "_config.json").exists()
    if new:
        require(not any(root.iterdir()), "首次请指定空目录，避免覆盖现有资料")
        save(root / "_config.json", dict(version=2, aliases={}, top_k=5, stale_days=180,
             threshold=3, redact_rules=st.load_config(st.home_dir())["redact_rules"],
             sources=[], since=datetime.now().isoformat(), format=FORMAT,
             headless_verified=False, command=[],
             chunk_chars=16000, batch_size=4, metrics=[], layout="repo-first", min_items=2))
    config(root)
    for d in (INBOX, RAW, "自评"):
        (root/d).mkdir(parents=True, exist_ok=True)
    with lock(root):
        if new:
            import catalog
            from browse import VERSION
            save(root/catalog.CONFIG,catalog.settings(root))
            save(root/catalog.LIBRARY,dict(version=VERSION))
        dimensions = root/"自评/维度.json"
        if not dimensions.exists():
            save(dimensions, st.read_json(SKILL/"templates/dimensions.json"))
        indexes(root)
        save(pointer(), {"root": str(root)})
    print("已连接", root, "可多选历史来源 dsh / zcode / export / text。推荐只选已授权且已清理的文本，否则从零开始。建议启用每日整理，见 references/schedule.md")
    if sources:
        import sources as adapters
        return adapters.start(root,sources,interactive)


def clean(obj, cfg):
    return redact_obj(obj, compile_rules(cfg), {})


def name(value):
    require(isinstance(value, str) and re.fullmatch(r"[\w .()（）+-]{1,90}", value)
            and value == value.strip(". ") and not re.match(
                r"(?i)^(con|prn|aux|nul|com\d|lpt\d)(\.|$)", value), "项目名无效，请配置别名")
    return value


def project(cfg, cwd=None, explicit=None):
    aliases = cfg["aliases"]
    if explicit:
        result = aliases.get(explicit, explicit)
    else:
        # 导出会话的相对目录不能沿技能安装目录向上寻找代码仓。
        p = Path(cwd or os.getcwd())
        base = p
        if p.is_absolute() or p.exists():
            p = p.resolve()
            base = next((a for a in [p, *p.parents] if (a/".git").exists()), p)
        result = aliases.get(str(base), aliases.get(base.name, base.name))
    return name(clean(result, cfg))


def line(s, limit=500):
    require(isinstance(s, str) and s.strip() and len(s) <= limit and len(s.splitlines()) == 1
            and s.isprintable(), "字段为空、过长或包含控制符")
    return s.strip()


def validate(r):
    require(all(k in r for k in FIELDS), "条目缺字段")
    require(r.get("scope","repo") in ("general","repo"),"scope 须为 general 或 repo")
    require(re.fullmatch(r"EXP-[\w-]+", r["id"]), "条目编号非法")
    name(r["project"])
    line(r["title"], 160)
    require(r["type"] in TYPES and r["confidence"] in ("高", "中", "低")
            and r["status"] in ("auto", "confirmed", "merged", "stale"), "类型、置信度或状态非法")
    require(re.fullmatch(r".+#[^#]+", line(r["source"])), "缺少出处段号")
    for k in ("tags", "evidence"):
        require(isinstance(r[k], list), k + " 必须为数组")
        for item in r[k]:
            line(item)
    date.fromisoformat(r["date"])
    require(isinstance(r["body"], str) and r["body"].strip(), "正文为空")
    return r


def parse(path):
    text = path.read_text(encoding="utf-8-sig")
    parts = re.split(r"(?m)^---[ \t]*\n", text, maxsplit=2)
    require(len(parts) == 3 and not parts[0].strip(), "文件头边界缺失 " + str(path))
    r = {"body": parts[2].strip()}
    for row in parts[1].splitlines():
        k, sep, v = row.partition(":")
        v = v.strip()
        require(sep and k in FIELDS+OPTIONAL and k not in r, "不支持的文件头字段 " + k)
        if v.startswith('"'):
            v = json.loads(v)
        elif k in ("tags", "evidence"):
            try:
                v = json.loads(v)
            except ValueError:
                require(re.fullmatch(r"\[[^\"'\[\]]*\]", v), "数组须使用 JSON 或简单裸词")
                v = [x.strip() for x in v[1:-1].split(",") if x.strip()]
        r[k] = v
    return validate(r)


def render(r):
    validate(r)
    def scalar(k):
        v = r[k]
        if isinstance(v, list) or v.startswith(("#", '"', "'", "[", "{", ">", "|", "*", "&")) or ": " in v or " #" in v:
            return dump(v)
        return v
    return "---\n" + "".join(k + ": " + scalar(k) + "\n" for k in FIELDS+OPTIONAL if k in r) + "---\n" + r["body"].strip() + "\n"


def folder(root, p):
    path = root/RAW/p if p == "_global" else root/RAW/"projects"/name(p)
    require(path.resolve() == path, "不支持链接项目目录")
    return path


def destinations(root, r):
    base = folder(root, r["project"])
    d = base/r["type"]
    if r["type"] == "工作记录":
        d /= r["date"][:7]
    paths = [d/(r["id"] + ".md")]
    if r["type"] == "上下文卡":
        paths.insert(0,base/"上下文卡.md")
    return paths


def target(root,r):
    options = destinations(root,r)
    path = next((p for p in options if not p.exists()),options[-1])
    require(path.resolve() == path and not path.exists(), "目标已存在或不在库内")
    return path


def rows(root):
    import layout
    layout.recover(root)
    return read_rows(root)


def read_rows(root):
    found = {}
    # 只读接口兼容旧目录；仅在写锁下重建索引时迁移。
    for parent in (root/RAW/"_global", root/RAW/"projects", root/"_global", root/"projects"):
        require(parent.resolve()==parent,"原始记录目录不能是链接")
        for path in sorted(parent.rglob("*.md")):
            if path.name == "INDEX.md":
                continue
            require(path.resolve() == path, "库内请勿使用链接")
            r = parse(path)
            parts = path.relative_to(parent.parent).parts
            valid = parts[0]=="_global" if r["project"]=="_global" else (
                parts[0]=="projects" and r["project"] in parts[1:-1][:2])
            require(valid and r["id"] not in found,
                    "项目路径不符或编号重复 " + str(path))
            r["path"] = path.relative_to(root).as_posix()
            found[r["id"]] = r
    return list(found.values())


def indexes(root, records=None):
    records = rows(root) if records is None else records
    import layout
    layout.sync(root,records)
    index = []
    for r in records:
        data = {k:r[k] for k in FIELDS+OPTIONAL+["path"] if k in r}
        if r["type"]=="上下文卡":
            data["updated"] = (root/r["path"]).stat().st_mtime_ns
        index.append(data)
    save(root/INBOX/"index.json",index)
    pending = root/INBOX/"merge.json"
    plans = st.read_json(pending,[])
    current = {r["id"]:r for r in records}
    if any(key([current.get(i) for i in plan["ids"]]) != plan["key"] for plan in plans):
        save(pending,[])
        save(root/INBOX/"pending.json",[])
        write(root/"待确认合并清单.md","# 来源已变化，需重新整理\n")


def search(root, cfg, args):
    p = project(cfg, args.cwd, args.project)
    q = st.tokens(args.text)
    k = args.k if args.k is not None else cfg["top_k"]
    require(1 <= k <= 50, "K 范围为 1 到 50")
    result = []
    tips = []
    for page in st.read_json(root/INBOX/"handbook-pages.json",[]):
        if page.get("general") and page["task"] in ("常被纠正","我的习惯与偏好") and page.get("status")=="confirmed":
            if not any(excluded(root,sid) for sid in page.get("sessions",[])):
                tips.append(page)
    tips.sort(key=lambda p:(p.get("pinned",False),p["count"],p["date"]),reverse=True)
    hints = [p["summary"][:90] for name in ("常被纠正","我的习惯与偏好")
             for p in [next((t for t in tips if t["task"]==name),None)] if p]
    for r in st.read_json(root/INBOX/"index.json", []):
        if (r.get("scope")!="general" and r["project"] not in (p, "_global")) or r["status"] not in ("auto", "confirmed"):
            continue
        tag_hits = len(q & st.tokens(" ".join(r["tags"])))
        hits = len(q & st.tokens(r["title"]))
        card = r["type"] == "上下文卡" and r["project"] == p
        if not (hits or tag_hits or card):
            continue
        score = 10000 if card else 4*(r["project"] == p) + 3*tag_hits + 2*hits + (r["status"] == "confirmed")
        result.append(dict(r, score=score))
    result.sort(key=lambda r:(r["score"], r["date"], r.get("updated",0), r["id"]), reverse=True)
    chosen = []
    for r in result:
        if r["type"] == "上下文卡" and any(a["type"] == "上下文卡" for a in chosen):
            continue
        path = root/r["path"]
        require(root in path.resolve().parents, "索引路径异常，请重建")
        original = parse(path)
        require(all(original[f] == r[f] for f in FIELDS), "条目已修改，请重建索引")
        chosen.append(dict(r, body=original["body"][:1800]))
        if len(chosen) == k:
            break
    return dict(guidance=hints, project=p, entries=chosen, notices=fresh(root))


def receipt(root, sid):
    return root/INBOX/"sessions"/(key(sid)+".json")


def sid_for(text):
    text = line(text)
    return text if re.fullmatch(r"[\w.-]{1,128}", text) else key(text)


def segment_key(segment):
    return re.sub(r"^[Pp](?=\d+$)", "", str(segment))


def consumed(root):
    """会话摘要 → 已处理来源段；撤销保留的是去重信息。"""
    groups = defaultdict(set)
    for path in (root/INBOX/"sessions").glob("*.json"):
        row = st.read_json(path)
        if row.get("session_key"):
            groups[row["session_key"]].update(segment_key(n) for n in row.get("segments",[]))
    return groups


def excluded(root, sid):
    return (root/INBOX/"excluded"/key(sid_for(sid))).exists()


def exclude(root, sid):
    # 不保存用户原话、编号或拒绝原因。所有入口共用同一个会话摘要。
    save(root/INBOX/"excluded"/key(sid_for(sid)), True)


def substantive(value):
    if not isinstance(value, str):
        return False
    value = re.sub(r"^(?:证据|单号|文件|commit)[:：]\s*", "", value.strip(), flags=re.I)
    return not re.fullmatch(
        r"[\s【\[<（(]*(?:待补(?:充)?|待提供|无(?:凭证|证据)?|待定|待确认|待核实|未(?:知|提供|核实)|"
        r"暂无(?:凭证|证据)?|填写|占位(?:符)?|null|none|n/?a|todo|tbd|[-—.?？…]+)?[\s】\]>）)]*",
        value, re.I)


def proofs(values):
    require(isinstance(values,list), "evidence 须为数组")
    return list(dict.fromkeys(x for x in map(line,values) if substantive(x)))


def entry(cfg, sid, p, day, item, n):
    t = item["type"]
    require(t in TYPES and (item.get("project", p) in (p, "_global")), "非法类型或项目")
    raw = item.get("segment")
    require((type(raw) is int and raw>=0) or substantive(raw), "缺少段号")
    seg = str(raw)
    require(substantive(item.get("title")) and substantive(item.get("body")), "标题或正文为占位符")
    require(re.fullmatch(r"[\w.-]{1,48}", seg), "缺少段号")
    stamp = item.get("date", day)
    import layout
    layout.category(dict(title=item["title"],type=t,tags=item.get("tags",[])))
    return validate(dict(id="EXP-"+stamp.replace("-", "")+"-"+key([sid, n])[:14],
        source=sid+"#"+seg, scope=item.get("scope","repo"), type=t, project=item.get("project", p), date=stamp,
        title=line(item["title"], 160), tags=item.get("tags", []), status="auto",
        confidence=item.get("confidence", "中"), evidence=proofs(item.get("evidence", [])),
        body=item["body"]))


def feedback(sid, failures):
    result = []
    for f in failures:
        require(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", f["skill"]), "skill 名非法")
        data = {k:line(f[k], 800) for k in ("skill","input","actual","expected","failure_type")}
        data["ref"] = key([sid, data])
        if data not in result:
            result.append(data)
    return result


def proposals(root, cfg):
    groups = defaultdict(dict)
    base = root/INBOX/"evolution"
    for path in sorted((root/INBOX/"sessions").glob("*.json")):
        for f in st.read_json(path).get("failures", []):
            groups[f["skill"]][f["ref"]] = f
    # 同一页由模型确认同题并通过证伪，按独立纠正轮次累计，禁止混合不同纠正凑数。
    repeated = set()
    for page in st.read_json(root/INBOX/"handbook-pages.json",[]):
        if not page.get("general") or page["task"]!="常被纠正" or page.get("status")!="confirmed":
            continue
        sources = set(page.get("corrections",[]))
        if len(sources)<3 or any(excluded(root,s.split("#")[0]) for s in sources):
            continue
        for source in sorted(sources):
            ref = key(["correction",source])
            repeated.add(ref)
            groups["ai-steward"][ref] = dict(ref=ref,skill="ai-steward",failure_type=page["title"],
                    input=page["trigger"],actual=page["cause"],expected=page["summary"])
    pending = []
    for skill, by_ref in groups.items():
        dest = base/skill
        source = dest/"feedback.jsonl"
        items = list(by_ref.values())
        write(source, "".join(dump(f)+"\n" for f in items))
        runner = SKILL/"deps/skill-evolver/scripts/evolve.py"
        if skill=="ai-steward":
            target_skill = SKILL
        elif skill in ("skill-factory","skill-evolver"):
            target_skill = SKILL/"deps"/skill
        else:
            target_skill = SKILL/"subskills"/skill
        work = dest/"work"
        signature = key([str(target_skill.resolve()),items])
        collected = (work/"cases.jsonl").is_file() and st.read_json(dest/"collected.json")==signature
        if not collected and runner.is_file() and (target_skill/"SKILL.md").is_file():
            try:
                proc = subprocess.run([sys.executable, "-B", "-X", "utf8", str(runner),
                    "--skill", str(target_skill), "--work", str(work), "collect", "--feedback", str(source)],
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=45)
                collected = proc.returncode == 0
                if collected:
                    save(dest/"collected.json",signature)
            except (OSError, subprocess.TimeoutExpired):
                pass
        if not collected:
            pending.append(f"{skill} 的反馈已暂存，待核实内置目标技能和 collect 工作区后重试")
        done = set(st.read_json(dest/"processed.json", []))
        new = [f for f in items if f["ref"] not in done]
        if len(new) < cfg["threshold"] and not any(f["ref"] in repeated for f in new):
            if (dest/"自进化提案.md").exists():
                write(dest/"自进化提案.md","# 已失效 · 当前反馈不足阈值\n")
            continue
        kind, count = Counter(f["failure_type"] for f in new).most_common(1)[0]
        path = dest/"自进化提案.md"
        lines = ["# "+skill+" 自进化提案", "", f"优先验证「{kind}」（{count} 条）。将相应期望转成验收条件，针对一个根因修订副本。", ""]
        for f in new:
            lines += [f'- {f["ref"]} · {f["failure_type"]} · {f["input"]} → 实际 {f["actual"]} → 期望 {f["expected"]}']
        lines += ["", "采纳后按 skill-evolver 的 collect → reflect → stage → run → gate 执行，禁止自动合入。",
                  "工作区 "+str(work), "反馈 "+str(source)]
        write(path, "\n".join(lines)+"\n")
        pending.append(f"有 {len(new)} 条关于 {skill} 的问题，生成了自进化提案，要不要看？ {path}")
    for d in base.glob("*"):
        if d.is_dir() and d.name not in groups:
            write(d/"feedback.jsonl", "")
            if (d/"自进化提案.md").exists():
                write(d/"自进化提案.md","# 已失效 · 无活跃反馈\n")
    save(root/INBOX/"proposals.json", pending)


def notices(root):
    return sum((st.read_json(root/INBOX/file, []) for file in
                ("pending.json","proposals.json","alerts.json","scan-alerts.json","layout-alerts.json","book-alerts.json")), [])


def fresh(root):
    path = root/INBOX/"shown.json"
    previous = st.read_json(path,{})
    today = date.today().toordinal()
    active = notices(root)
    show = [x for x in active if today-previous.get(key(x),0)>=7]
    save(path,{key(x):today if x in show else previous[key(x)] for x in active})
    return show


def log_work(root, work, accepted):
    draft = st.read_json(work/"draft.json")
    started = st.parse_time(draft["start"])
    minutes = max(0,(st.now()-started).total_seconds()/60)
    subprocess.run([sys.executable,"-B","-X","utf8",str(SKILL/"scripts/skill_metrics.py"),
                    "--dir",str(root/".skill-metrics"),"log","--skill-version","2.5.0",
                    "--minutes",str(round(minutes,2)),"--outputs","1","--accepted",accepted,
                    "--no-user-id"],check=True,stdout=subprocess.DEVNULL)


def commit(root, cfg, sid, p, day, data, refresh=True, report=None):
    from whitebox import alerts, highlight
    sid = sid_for(sid)
    if excluded(root,sid):
        return "已排除，不归档。"
    task = data.get("task")
    if task is not None:
        require(type(task) is int or (isinstance(task,str) and task.strip()),"任务标识无效")
    if task is None and data.get("entries"):
        task = "segments:"+key(sorted(set(str(r.get("segment")) for r in data["entries"])))
    record = receipt(root, sid)
    if record.exists() and task is not None and st.read_json(record).get("task") != key(task):
        record = receipt(root, [sid,task])
    if record.exists():
        rec = st.read_json(record)
        if refresh and not rec.get("undone"):
            # 上次可能在写回执后、刷新派生文件前被中断。
            rebuild(root,cfg)
            indexed = {r["id"] for r in st.read_json(root/INBOX/"index.json")}
            require(set(rec["ids"]) <= indexed, "归档文件缺失，请先恢复原条目")
            return "已处理该任务，新增 0 条（撤销命令：python -X utf8 scripts/memory.py undo "+record.stem+"）"
        return "已处理该会话，新增 0 条"
    session_key = key(sid)
    if refresh and isinstance(task,str) and task.startswith("card:"):
        if segment_key(task[5:]) in consumed(root).get(session_key,set()):
            rebuild(root,cfg)
            return "同一来源段已处理，新增 0 条"
    if clean(sid,cfg)!=sid:
        sid = session_key
    data = clean(data, cfg)
    require(isinstance(data["entries"],list),"entries 须为数组")
    entries, seen = [], set()
    for pos,item in enumerate(data["entries"],1):
        try:
            r = entry(cfg, sid, p, day, item, [task,len(entries)])
        except (ValueError,KeyError,TypeError,AttributeError) as exc:
            raise ValueError(f"第 {pos} 条经验无效：{exc}") from exc
        ident = key({k:v for k,v in r.items() if k!="id"})
        if ident not in seen:
            entries.append(r)
            seen.add(ident)
    if refresh:
        rows(root)  # 已有文件损坏时不提前写回执。
    failures = feedback([sid,task], data.get("failures", []))
    paths = []
    previous = st.read_json(root/INBOX/"alerts.json",[])
    try:
        for r in entries:
            text = render(r)
            # 进程在原子写入完成后、回执写入前停止，重跑只接续内容一致的孤立条目。
            candidates = destinations(root,r)
            if any(x.is_file() and x.resolve()==x and x.read_text(encoding="utf-8")==text for x in candidates):
                continue
            path = target(root,r)
            write(path, text)
            paths.append(path)
        segments = [r["source"].rsplit("#",1)[1] for r in entries]
        if not refresh:
            segments.extend(data.get("processed",[]))
        save(record, dict(ids=[r["id"] for r in entries], failures=failures, date=day,
                          task=key(task), session_key=session_key, segments=list(dict.fromkeys(segments))))
    except Exception:
        for path in paths:
            path.unlink()
        raise
    if refresh:
        items = rows(root)
        indexes(root, items)
        if failures:
            proposals(root, cfg)
        alerts(root, items)
    if report is not None:
        report["entries"] += len(entries)
    msg = f"已归档 {len(entries)} 条：" + ("、".join(r["title"] for r in entries[:3]) or "无新增经验")
    hint = highlight(entries)
    if refresh:
        new = [w for w in st.read_json(root/INBOX/"alerts.json",[]) if w not in previous]
        if new:
            hint += " 提醒："+new[0]+"。"
            path = root/INBOX/"shown.json"
            shown = st.read_json(path,{})
            shown[key(new[0])] = date.today().toordinal()
            save(path,shown)
    return msg + "（撤销命令：python -X utf8 scripts/memory.py undo " + record.stem + "）" + hint


def undo(root, cfg, batch):
    require(re.fullmatch("[0-9a-f]{24}", batch), "需要回执里的撤销编号")
    path = root/INBOX/"sessions"/(batch+".json")
    rec = st.read_json(path)
    require(rec and not rec.get("undone"), "未找到可撤销的批次")
    affected = [r for r in rows(root) if r["id"] in rec["ids"]]
    require(all(r["status"] in ("auto", "stale") for r in affected), "已有确认或合并，保留现场请人工核对")
    workspaces = [root/INBOX/"evolution"/skill/"work" for skill in set(f["skill"] for f in rec["failures"])]
    require(not any((w/".lock").exists() or (w/"pending-transaction.json").exists() for w in workspaces),
            "案例工作区使用中，请待技能操作结束后重试")
    dest = root/INBOX/"撤销"/batch
    dest.mkdir(parents=True, exist_ok=True)
    for r in affected:
        (root/r["path"]).replace(dest/(r["id"]+".md"))
    save(path, dict(undone=True,task=rec.get("task"),session_key=rec.get("session_key"),
                    segments=rec.get("segments",[])))
    if re.fullmatch("[0-9a-f]{24}",rec.get("session_key") or ""):
        cursor = root/INBOX/"cursors"/(rec["session_key"]+".json")
        saved = st.read_json(cursor,{})
        if saved.get("open") and rec.get("task")==saved.get("task"):
            save(cursor,dict(saved,undone=True))
    # evolver 历史不可原地删题，纠错后换独立工作区。
    for work in workspaces:
        if work.exists():
            work.rename(work.with_name("history-"+batch))
    scan_alerts = root/INBOX/"scan-alerts.json"
    save(scan_alerts,[s for s in st.read_json(scan_alerts,[]) if batch not in s])
    if (root/INBOX/"handbook-pages.json").exists():
        import handbook
        try:
            handbook.prune(root)
        except (OSError,ValueError,TypeError,KeyError):
            print("撤销已生效，手册刷新失败，请核对手改内容并重跑 handbook.py。")
    print("已移出索引并保留撤销副本，补扫不会重入。")


def rebuild(root, cfg):
    from whitebox import alerts
    items = rows(root)
    indexes(root, items)
    proposals(root, cfg)
    alerts(root, items)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--root", help="指定已初始化的库，默认读取个人配置")
    sub = cli.add_subparsers(dest="action", required=True)
    first = sub.add_parser("init",help="连接经验库，可多选已授权的历史来源")
    first.add_argument("directory")
    first.add_argument("--source",action="append",metavar="类型=路径",help="可重复，dsh/zcode/export/text")
    first.add_argument("--interactive",action="store_true",help="仅限获准的内网当前会话，逐批输出脱敏材料")
    block = sub.add_parser("exclude",help="只留排除摘要，阻止该会话后续归档和补扫")
    block.add_argument("--session",help="来源会话编号，默认用 DSH_SESSION_ID")
    sub.add_parser("defer-upgrade",help="记录用户拒绝本版升级，不再自动提醒").add_argument("version")
    sub.add_parser("index", help="重建各层索引、提示及案例")
    sub.add_parser("undo", help="撤销一批自动归档").add_argument("batch")
    sub.add_parser("reviewed", help="记录已处理的提案").add_argument("skill")
    e = sub.add_parser("enrich", help="按用户明确提供的凭证补充影响")
    e.add_argument("id")
    e.add_argument("--impact",required=True)
    e.add_argument("--evidence",required=True)
    s = sub.add_parser("search", help="限本项目和全局，只返回前 K 条")
    s.add_argument("--text", required=True)
    s.add_argument("-k", type=int)
    a = sub.add_parser("archive", help="收尾 JSON 或 handoff Markdown")
    a.add_argument("file", type=Path)
    a.add_argument("--session", help="实际会话 ID")
    a.add_argument("--work",type=Path,help="真实交付的会话目录，用于记录耗时，测试勿传")
    a.add_argument("--accepted",choices=["是","否","未知"],default="未知")
    for parser in [s,a]:
        parser.add_argument("--cwd")
        parser.add_argument("--project")
    args = cli.parse_args()
    if args.action == "init":
        return init(args.directory,args.source,args.interactive)
    root,cfg = config(args.root)
    with lock(root):
        if args.action=="defer-upgrade":
            import catalog
            from browse import VERSION
            require(args.version==VERSION,"当前技能版本已变化，请重新检查")
            state = catalog.library_state(root)
            if state.get("dismissed")!=VERSION:
                save(root/catalog.LIBRARY,dict(state,dismissed=VERSION))
            return print("本版不再自动提示升级。")
        if args.action == "exclude":
            exclude(root, args.session or os.getenv("DSH_SESSION_ID"))
            return print("已排除本会话。")
        if args.action == "search":
            return print(dump(search(root,cfg,args)))
        if args.action == "archive":
            if args.file.suffix.lower() == ".md":
                r = parse(args.file)
                require(r["type"] in ("未决", "项目经验"), "交接卡类型错误")
                source,seg = r["source"].rsplit("#",1)
                # 不能把导入卡片的当前窗口当成原始事实来源。
                sid = source
                data = dict(entries=[dict(r, segment=seg)], session=source, project=r["project"],
                            task="card:"+seg)
            else:
                data = st.read_json(args.file)
                sid = args.session or os.getenv("DSH_SESSION_ID") or data.get("session")
            if os.getenv("DSH_SESSION_ID") and excluded(root,os.environ["DSH_SESSION_ID"]):
                return print("已排除，不归档。")
            p = project(cfg, args.cwd, args.project or data.get("project"))
            for item in data["entries"]:
                if item.get("project") == data.get("project") and item.get("project"):
                    item["project"] = p
            msg = commit(root,cfg,sid,p,date.today().isoformat(),data)
            if args.work and msg.startswith("已归档"):
                try:
                    log_work(root,args.work,args.accepted)
                except (OSError,TypeError,ValueError,KeyError,subprocess.SubprocessError):
                    msg += " 度量未写入，请核对 WORK。"
            return print(msg)
        if args.action == "enrich":
            r = next((r for r in rows(root) if r["id"]==args.id),None)
            require(r and r["status"]!="merged","条目不存在或已合并")
            impact,proof = clean([line(args.impact),line(args.evidence)],cfg)
            require(substantive(proof) and substantive(impact),"凭证或影响仍待补，未写入")
            if proof not in r["evidence"]:
                r["evidence"].append(proof)
            if "影响："+impact not in r["body"].splitlines():
                r["body"]+="\n\n影响："+impact
            write(root/r["path"],render(r))
        if args.action == "undo":
            undo(root,cfg,args.batch)
        if args.action == "reviewed":
            require(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", args.skill), "skill 名非法")
            dest = root/INBOX/"evolution"/args.skill
            entries = st.read_jsonl(dest/"feedback.jsonl")
            require(entries, "提案不存在")
            save(dest/"processed.json", [f["ref"] for f in entries])
        rebuild(root,cfg)
        print(dump(notices(root)))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
        sys.exit("经验库操作未完成：" + str(exc))
