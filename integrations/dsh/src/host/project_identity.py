"""DSH 项目选择器只读投影。身份和状态校验复用随包 Core。"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "dist/skill/scripts"))
from memory_contract import load_case


def inspect(directory):
    root, doc, _ = load_case(Path(directory))
    if root.resolve() != Path(directory).resolve():
        raise ValueError("项目目录并非案件根")
    return {"matterId": doc["matter"]["id"], "name": doc["matter"]["name"],
            "stage": doc.get("procedure", {}).get("stage"),
            "role": doc.get("engagement", {}).get("role"), "path": str(root)}


if __name__ == "__main__":
    try:
        print(json.dumps(inspect(sys.argv[2]), ensure_ascii=False))
    except Exception:
        print(json.dumps({"error": "案件身份或状态不可用，请核对原目录"}))
        sys.exit(2)
