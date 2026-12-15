"""AI 管家公共库兼入口：初始化本地库、开会话、检查提醒、导出 skill 访谈素材。只用标准库。"""
import argparse
from collections import Counter
from datetime import datetime
import difflib
import json
import os
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True

SKILL_ROOT = Path(__file__).resolve().parents[1]
SLOTS = ["目标", "背景", "输入材料", "约束", "输出格式", "验收标准", "不要做的事"]
WEIGHTS = {"目标": 20, "背景": 10, "输入材料": 15, "约束": 10,
           "输出格式": 15, "验收标准": 20, "不要做的事": 10}
REQUIRED = ["目标", "输入材料", "输出格式", "验收标准"]
INFER, ASSUME = "【推断】", "【假设】"
EMPTY_VALUES = {"", "无", "未提供", "不详", "待定", "未知", "-", "—", "空"}

DEFAULTS = {
    "pass_score": 70,
    "grill_mode": "fast",
    "grill_max_rounds_fast": 2,
    "grill_max_rounds_deep": 5,
    "digest_min_chars": 500,
    "tip_cooldown": 5,
    "maintain_every_n": 20,
    "maintain_every_days": 7,
    "skill_candidate_n": 5,
    "stale_days": 60,
    "cluster_threshold": 0.35,
    "cross_category_extra": 0.15,
    "recommend_threshold": 0.3,
    "recommend_min_score": 70,
    "redact_default": True,
    "metrics_dir": "",
    "baseline_minutes": None,
    "taxonomy_path": "",
    "skill_factory_path": "",
    "vague_words": ["优化一下", "优化下", "搞一下", "弄一下", "处理一下", "处理下", "看一下", "看看",
                    "好一点", "更好", "完善一下", "差不多", "之类", "等等", "相关的", "那个",
                    "尽快", "大概", "随便", "有点问题", "不太对", "一些"],
    "redact_rules": [
        {"name": "邮箱", "pattern": r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "replace": "<邮箱>"},
        {"name": "身份证", "pattern": r"(?<!\d)\d{17}[\dXx](?!\d)", "replace": "<身份证>"},
        {"name": "手机号", "pattern": r"(?<!\d)1[3-9]\d{9}(?!\d)", "replace": "<手机号>"},
        {"name": "IP", "pattern": r"(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}"
                                   r"(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])", "replace": "<IP>"},
        {"name": "密钥", "pattern": r"(?i)(password|passwd|pwd|token|secret|api[_-]?key|密码|口令)\s*[:=：]\s*\S+",
         "replace": r"\g<1>=<密钥>"},
        {"name": "工号字段", "pattern": r"(?i)(工号|员工号|employee\s*id)\s*[:：]?\s*[A-Za-z]{0,2}\d{5,10}",
         "replace": r"\g<1><工号>"},
        {"name": "工号通用格式", "pattern": r"(?<![A-Za-z0-9])[A-Za-z]{1,2}\d{6,8}(?![A-Za-z0-9])",
         "replace": "<工号>"},
        {"name": "内网域名（示例，内网改成实际后启用）", "pattern": r"[\w-]+\.example-corp\.com",
         "replace": "<内网域名>", "enabled": False},
    ],
}


USER_KEYS = ["maintain_every_n", "maintain_every_days", "skill_candidate_n", "baseline_minutes", "metrics_dir",
             "redact_rules"]


# ---------- 基础 ----------

def now():
    return datetime.now().astimezone()


def stamp(dt=None):
    return (dt or now()).isoformat(timespec="seconds")


def parse_time(text):
    text = text.strip().replace("/", "-")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        text += "T00:00:00"
    dt = datetime.fromisoformat(text.replace(" ", "T", 1))
    return dt if dt.tzinfo else dt.astimezone()


def home_dir(value=None):
    path = value or os.environ.get("AI_STEWARD_HOME") or str(Path.home() / ".ai-steward")
    return private_path(path)


def private_path(path):
    dest = Path(path).expanduser().resolve()
    if dest==SKILL_ROOT or SKILL_ROOT in dest.parents:
        raise ValueError("个人数据必须放在技能目录外，请先迁移个人目录")
    return dest


def add_home(parser):
    parser.add_argument("--home", help="本地库目录，默认读环境变量 AI_STEWARD_HOME，再默认用户主目录下 .ai-steward")


def load_config(home):
    cfg = json.loads(json.dumps(DEFAULTS))
    path = home / "config.json"
    if path.is_file():
        user = json.loads(path.read_text(encoding="utf-8-sig"))
        cfg.update(user)
    return cfg


def read_jsonl(path):
    rows = []
    if not path.is_file():
        return rows
    with path.open(encoding="utf-8-sig") as stream:
        for index, line in enumerate(stream, 1):
            if line.strip():
                try:
                    rows.append(json.loads(line))
                except ValueError:
                    raise ValueError("{} 第 {} 行不是合法 JSON".format(path, index))
    return rows


def append_jsonl(path, row):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8", newline="\n") as stream:
        stream.write(json.dumps(row, ensure_ascii=False) + "\n")


def write_text(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        stream.write(text)


def read_json(path, default=None):
    if not path.is_file():
        return default
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, data):
    write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def cell(text, limit=60):
    text = str(text).replace("|", "｜").replace("\r", " ").replace("\n", " ").strip()
    return text if len(text) <= limit else text[:limit - 1] + "…"


# ---------- 相似度 ----------

def tokens(text):
    text = text.lower()
    words = set(re.findall(r"[a-z][a-z0-9_]+", text))
    for run in re.findall(r"[一-鿿]+", text):
        if len(run) == 1:
            words.add(run)
        words.update(run[i:i + 2] for i in range(len(run) - 1))
    return words


def similarity(a, b):
    ta, tb = tokens(a), tokens(b)
    jac = len(ta & tb) / len(ta | tb) if ta | tb else 0.0
    ratio = difflib.SequenceMatcher(None, a, b).ratio()
    return round(0.5 * jac + 0.5 * ratio, 3)


def norm_text(text):
    """去掉【推断】等标记，把英文标识符和 {变量} 统一成 X，让“为 A 写单测”和“为 B 写单测”可比。"""
    text = re.sub(r"【[^】]{1,4}】|（用户补充：", " ", text or "")
    text = re.sub(r"\{[^{}\s]{1,20}\}", "X", text)
    return re.sub(r"[A-Za-z_@][A-Za-z0-9_.]*", "X", text).strip()


def record_text(row):
    slots = row.get("slots", {})
    return norm_text("{} {}".format(slots.get("目标", ""), slots.get("输出格式", "")))


# ---------- 槽位文件 ----------

def parse_slot_file(text, extra=("歧义", "标签", "变量", "聚类", "替换", "分类", "名称")):
    """解析“槽位名：值”行，值可跨多行，直到下一个已知键。"""
    keys = SLOTS + list(extra)
    pattern = re.compile(r"^\s*[-*]?\s*(" + "|".join(map(re.escape, keys)) + r")\s*[:：]\s*(.*)$")
    data, current = {}, None
    for line in text.splitlines():
        match = pattern.match(line)
        if match:
            current = match.group(1)
            data.setdefault(current, []).append(match.group(2).strip())
        elif current and line.strip() and not line.lstrip().startswith("#"):
            data[current][-1] = (data[current][-1] + "\n" + line.rstrip()).strip()
        elif line.lstrip().startswith("#"):
            current = None
    return data


def slot_file_text(slots, ambiguities=(), tags=()):
    lines = ["# 槽位（每行“槽位名：值”，缺失写 无；模型推断加【推断】，未澄清的假设加【假设】）", ""]
    for name in SLOTS:
        lines.append("{}：{}".format(name, slots.get(name, "") or "无"))
    for item in ambiguities:
        lines.append("歧义：{}｜{}".format(item["slot"], item["issue"]))
    if tags:
        lines.append("标签：" + "，".join(tags))
    return "\n".join(lines) + "\n"


def is_empty(value):
    return (value or "").strip() in EMPTY_VALUES


# ---------- 记录与模板 ----------

def load_records(home):
    rows = read_jsonl(home / "records.jsonl")
    ratings = {}
    for event in read_jsonl(home / "events.jsonl"):
        if event.get("type") == "rate":
            ratings[event["record_id"]] = event["value"]
    for row in rows:
        if row["id"] in ratings:
            row["satisfaction"] = ratings[row["id"]]
    return rows


def load_templates(home):
    latest = {}
    for row in read_jsonl(home / "templates.jsonl"):
        latest[row["id"]] = row
    return latest


def template_stats(template, records):
    sources = [r for r in records if r["id"] in set(template["sources"])]
    reused = [r for r in records if r.get("template_id") == template["id"]]
    scores = [r["score_after"] for r in sources + reused if r.get("score_after") is not None]
    rated = [r["satisfaction"] for r in sources + reused if r.get("satisfaction")]
    times = [r["time"] for r in reused] + [template["time"]]
    return {
        "reuse": len(reused),
        "count": len(sources) + len(reused),
        "avg_score": round(sum(scores) / len(scores), 1) if scores else None,
        "avg_satisfaction": round(sum(rated) / len(rated), 2) if rated else None,
        "last_used": max(times),
        "team_uses": (template.get("imported") or {}).get("uses"),
    }


def taxonomy(cfg):
    path = Path(cfg["taxonomy_path"]) if cfg.get("taxonomy_path") else SKILL_ROOT / "references/taxonomy.md"
    cats = []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        cols = [c.strip() for c in line.strip().strip("|").split("|")]
        if not line.lstrip().startswith("|") or len(cols) < 2 or cols[0] in ("分类", "") or set(cols[0]) <= set("-: "):
            continue
        words = [w.strip() for w in re.split(r"[、,，]", cols[1]) if w.strip()]
        cats.append({"name": cols[0], "keywords": words, "desc": cols[2] if len(cols) > 2 else ""})
    if not cats:
        raise ValueError("分类表 {} 中没有找到表格行".format(path))
    return cats


def latest_merge(home):
    files = sorted((home / "maintain").glob("merge-*.json")) if (home / "maintain").is_dir() else []
    return (files[-1], read_json(files[-1])) if files else (None, None)


def skill_candidates(home, cfg, records=None, templates=None):
    records = load_records(home) if records is None else records
    templates = load_templates(home) if templates is None else templates
    limit = cfg["skill_candidate_n"]
    found = []
    for tid, tpl in sorted(templates.items()):
        stats = template_stats(tpl, records)
        if stats["count"] >= limit:
            found.append({"kind": "template", "id": tid, "name": tpl["name"], "category": tpl["category"],
                          "count": stats["count"]})
    _, merge = latest_merge(home)
    for cluster in (merge or {}).get("clusters", []):
        if cluster.get("pending") and len(cluster["members"]) >= limit and not cluster.get("replaces"):
            found.append({"kind": "cluster", "id": cluster["id"], "name": cluster["members"][0]["raw"][:30],
                          "category": cluster["category"], "count": len(cluster["members"])})
    return found


def skill_factory(cfg):
    paths = [Path(cfg["skill_factory_path"])] if cfg.get("skill_factory_path") else []
    paths.append(SKILL_ROOT / "deps" / "skill-factory")
    for path in paths:
        if (path / "SKILL.md").is_file():
            return path
    return None


def status(home, cfg, at=None):
    at = at or now()
    records = load_records(home)
    state = read_json(home / "state.json", {}) or {}
    last = parse_time(state["last_maintain"]) if state.get("last_maintain") else None
    since = len(records) - state.get("records_at_maintain", 0)
    if last is None:
        first = min((parse_time(r["time"]) for r in records), default=None)
        days = (at - first).days if first else 0
    else:
        days = (at - last).days
    due = bool(records) and (since >= cfg["maintain_every_n"] or days >= cfg["maintain_every_days"])
    merge_path, merge = latest_merge(home)
    pending = sum(1 for c in (merge or {}).get("clusters", []) if c.get("pending"))
    applied = state.get("applied_merge") == (merge_path.name if merge_path else None)
    return {"records": len(records), "since_maintain": since, "days_since_maintain": days,
            "last_maintain": state.get("last_maintain"), "maintain_due": due,
            "pending_clusters": 0 if applied else pending,
            "merge_file": str(merge_path) if merge_path and not applied else "",
            "skill_candidates": skill_candidates(home, cfg, records)}


def print_status(info, cfg):
    print("记录总数 {}，距上次维护新增 {} 条、{} 天（上次：{}）".format(
        info["records"], info["since_maintain"], info["days_since_maintain"], info["last_maintain"] or "从未"))
    if info["maintain_due"]:
        print("提醒：已满足维护条件（新增≥{} 条或≥{} 天）。用户说“整理一下”即可开始维护。".format(
            cfg["maintain_every_n"], cfg["maintain_every_days"]))
    if info["pending_clusters"]:
        print("提醒：定时扫描已生成待合并清单（{} 个聚类）：{}".format(info["pending_clusters"], info["merge_file"]))
    for item in info["skill_candidates"]:
        print("提醒：{} {}「{}」同类提问 {} 次（≥{}），值得做成 skill。".format(
            "模板" if item["kind"] == "template" else "聚类", item["id"], item["name"], item["count"],
            cfg["skill_candidate_n"]))
    if not (info["maintain_due"] or info["pending_clusters"] or info["skill_candidates"]):
        print("无提醒。")


# ---------- 小贴士 ----------

def tip_conditions(home, cfg, row, draft, info):
    asked = {q["slot"] for q in row.get("qa", [])}
    digest = draft.get("digest") or {}
    conds = set()
    if digest.get("chars_in", 0) >= 3000 and draft.get("material_pasted", True):
        conds.add("LONG_PASTE")
    if len(row.get("raw", "")) >= cfg["digest_min_chars"] and not digest:
        conds.add("LONG_NO_DIGEST")
    for slot, code in (("验收标准", "ASKED_ACCEPT"), ("输入材料", "ASKED_INPUT"), ("输出格式", "ASKED_FORMAT")):
        if slot in asked:
            conds.add(code)
    if len(row.get("assumptions", [])) >= 2:
        conds.add("MANY_ASSUME")
    if row.get("score_before", 100) < 40:
        conds.add("LOW_START")
    if row.get("template_id"):
        conds.add("REUSED")
    if info.get("skill_candidates"):
        conds.add("SKILL_CAND")
    if info.get("maintain_due"):
        conds.add("MAINTAIN_DUE")
    return conds


def pick_tip(home, cfg, row, draft, info, at=None):
    tips = []
    for line in (SKILL_ROOT / "references/tips.md").read_text(encoding="utf-8-sig").splitlines():
        cols = [c.strip() for c in line.strip().strip("|").split("|")]
        if line.lstrip().startswith("|") and len(cols) >= 3 and re.fullmatch(r"K\d+", cols[0]):
            tips.append(cols)
    recent = [e["id"] for e in read_jsonl(home / "events.jsonl") if e.get("type") == "tip"][-cfg["tip_cooldown"]:]
    conds = tip_conditions(home, cfg, row, draft, info)
    for tid, cond, text in tips:
        if cond in conds and tid not in recent:
            append_jsonl(home / "events.jsonl", {"type": "tip", "id": tid, "record_id": row.get("id"),
                                                 "time": stamp(at)})
            return text
    return None


# ---------- 子命令 ----------

def cmd_init(args):
    home = home_dir(args.home)
    home.mkdir(parents=True, exist_ok=True)
    path = home / "config.json"
    if path.exists():
        print("配置已存在：{}".format(path))
    else:
        write_json(path, {k: DEFAULTS[k] for k in USER_KEYS})
        print("已生成默认配置：{}".format(path))
    print("本地库：{}（数据只存本机，不上传）".format(home))


def cmd_status(args):
    home = home_dir(args.home)
    cfg = load_config(home)
    info = status(home, cfg, parse_time(args.now) if args.now else None)
    if args.json:
        print(json.dumps(info, ensure_ascii=False, indent=2))
    else:
        print_status(info, cfg)


def cmd_session(args):
    home = home_dir(args.home)
    start = now()
    work = home / "work" / start.strftime("%Y%m%d-%H%M%S")
    suffix = 1
    while work.exists():
        suffix += 1
        work = home / "work" / "{}-{}".format(start.strftime("%Y%m%d-%H%M%S"), suffix)
    work.mkdir(parents=True)
    mode = "fast" if args.once else "deep" if args.deep else load_config(home).get("grill_mode", "fast")
    if args.once:
        write_json(work / "route.json", {"fields": {}, "rounds": 0, "max_rounds": 1, "done": []})
    write_json(work / "draft.json", {"start": stamp(start), "mode": mode, "qa": [], "assumptions": [], "score_history": [],
                                     "template_id": None, "category": None, "secondary": [], "tags": [],
                                     "ambiguities": [], "stopped": False, "once": args.once})
    write_text(work / "槽位.md", slot_file_text({}))
    print(work)


def cmd_config(args):
    home = home_dir(args.home)
    print(json.dumps(load_config(home), ensure_ascii=False, indent=2))


def cmd_material(args):
    home = home_dir(args.home)
    cfg = load_config(home)
    records = {r["id"]: r for r in load_records(home)}
    templates = load_templates(home)
    if args.template not in templates:
        raise ValueError("模板 {} 不存在".format(args.template))
    tpl = templates[args.template]
    rows = [records[i] for i in tpl["sources"] if i in records]
    rows += [r for r in records.values() if r.get("template_id") == tpl["id"]]
    out = Path(args.out) if args.out else home / "skill-material" / tpl["id"]
    raws = Counter(r["raw"] for r in rows)
    lines = ["# skill 访谈素材 · {}（{}）".format(tpl["name"], tpl["id"]), "",
             "分类：{}；同类提问 {} 次。以下全部来自本地归档，已按归档时的脱敏设置处理。".format(tpl["category"], len(rows)), "",
             "## 标准 prompt 模板", ""]
    lines += ["- {}：{}".format(k, tpl["slots"].get(k, "")) for k in SLOTS]
    lines += ["", "## 变量", ""] + ["- {{{}}}：{}".format(v["name"], v["desc"]) for v in tpl["variables"]]
    lines += ["", "## 原始提问（访谈用的真实说法）", ""]
    lines += ["- {}（{}，满意度 {}）".format(r["raw"], r["id"], r.get("satisfaction") or "未评") for r in rows]
    write_text(out / "访谈素材.md", "\n".join(lines) + "\n")
    draft = {"name": "", "title": tpl["name"], "trigger": raws.most_common(1)[0][0] if raws else "",
             "exclude": "待访谈确认", "negative": "待访谈确认", "input": tpl["slots"].get("输入材料", ""),
             "action": tpl["slots"].get("目标", ""), "output": tpl["slots"].get("输出格式", ""),
             "fields": tpl["slots"].get("输出格式", ""), "check": tpl["slots"].get("验收标准", ""),
             "example": rows[0]["raw"] if rows else "", "expected": "待访谈确认",
             "pain": "同类提问已出现 {} 次，每次都要重新写 prompt".format(len(rows))}
    write_json(out / "interview-draft.json", draft)
    factory = skill_factory(cfg)
    print("已写入 {}".format(out))
    if factory:
        print("检测到 skill-factory：{}".format(factory))
        print("调用方式：对助手说“帮我做个技能，素材见 {}”，工厂第 2 步访谈时先读这两个文件预填答案，"
              "name 等仍需用户确认。".format(out))
    else:
        print("未检测到 skill-factory，可把访谈素材.md 交给负责做 skill 的同事。")


def cmd_version(args):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import browse
    import review
    info = dict(version=browse.VERSION, api=browse.API, reviewApi=review.API)
    print(json.dumps(info) if args.json else browse.VERSION)


def main():
    args = sys.argv[1:]
    probe = args[:]
    while probe and probe[0] in ("--root","--json"):
        del probe[:2 if probe[0]=="--root" else 1]
    if probe and probe[0] in ("tree","pages","page","folder","undo","upgrade"):
        sys.path.insert(0,str(SKILL_ROOT/"scripts"))
        import catalog
        sys.exit(catalog.cli(args))
    parser = argparse.ArgumentParser(description="AI 管家入口：init 初始化，status 检查提醒，session 开会话，"
                                                 "config 查看配置，skill-material 导出 skill 访谈素材")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("version", help="只读查询核心版本及手册、待确认接口版本")
    p.add_argument("--json", action="store_true", help="输出 JSON")
    p.set_defaults(func=cmd_version)
    p = sub.add_parser("init", help="生成本地库和默认配置")
    add_home(p)
    p.set_defaults(func=cmd_init)
    p = sub.add_parser("status", help="检查维护是否到期、待合并清单和 skill 候选")
    add_home(p)
    p.add_argument("--now", help="测试用：指定当前时间")
    p.add_argument("--json", action="store_true", help="输出 JSON")
    p.set_defaults(func=cmd_status)
    p = sub.add_parser("session", help="新建本次工作目录，打印路径")
    add_home(p)
    p.add_argument("--once", action="store_true", help="v2 主流程只问一轮")
    p.add_argument("--deep", action="store_true", help="本次用深度问询（一次一问），默认快速模式")
    p.set_defaults(func=cmd_session)
    p = sub.add_parser("config", help="打印生效配置")
    add_home(p)
    p.set_defaults(func=cmd_config)
    p = sub.add_parser("skill-material", help="把某模板的同类提问导出为 skill 访谈素材")
    add_home(p)
    p.add_argument("--template", required=True, help="模板编号，如 T0001")
    p.add_argument("--out", help="输出目录，默认本地库 skill-material/模板编号")
    p.set_defaults(func=cmd_material)
    args = parser.parse_args()
    try:
        args.func(args)
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(2, "错误：{}\n".format(exc))


if __name__ == "__main__":
    main()
