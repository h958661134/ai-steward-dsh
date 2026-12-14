"""按配置里的 redact_rules 用正则脱敏：工号、IP、手机号、邮箱、身份证、密钥等。归档时 archive.py 自动调用。"""
import argparse
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import steward as st  # noqa: E402


def compile_rules(cfg):
    rules = []
    for rule in cfg["redact_rules"]:
        if rule.get("enabled", True):
            rules.append((rule["name"], re.compile(rule["pattern"]), rule["replace"]))
    return rules


def redact(text, rules):
    hits = {}
    for name, pattern, repl in rules:
        text, n = pattern.subn(repl, text)
        if n:
            hits[name] = hits.get(name, 0) + n
    return text, hits


def redact_obj(obj, rules, hits):
    if isinstance(obj, str):
        text, found = redact(obj, rules)
        for k, v in found.items():
            hits[k] = hits.get(k, 0) + v
        return text
    if isinstance(obj, list):
        return [redact_obj(x, rules, hits) for x in obj]
    if isinstance(obj, dict):
        return {k: redact_obj(v, rules, hits) for k, v in obj.items()}
    return obj


def main():
    parser = argparse.ArgumentParser(description="试跑脱敏规则：--text 或 --file，打印脱敏结果和命中统计")
    parser.add_argument("--text", help="待脱敏文本")
    parser.add_argument("--file", help="待脱敏 UTF-8 文件")
    parser.add_argument("--rules", action="store_true", help="只列出生效规则")
    st.add_home(parser)
    args = parser.parse_args()
    cfg = st.load_config(st.home_dir(args.home))
    rules = compile_rules(cfg)
    if args.rules:
        for name, pattern, repl in rules:
            print("- {}：{} → {}".format(name, pattern.pattern, repl))
        return
    if not (args.text or args.file):
        parser.error("需要 --text、--file 或 --rules")
    text = args.text if args.text else Path(args.file).read_text(encoding="utf-8-sig")
    out, hits = redact(text, rules)
    print(out)
    print("\n命中：" + ("、".join("{} {} 处".format(k, v) for k, v in hits.items()) or "无"))


if __name__ == "__main__":
    main()
