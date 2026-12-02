"""Check the wiki knowledge base against the extracted sources.

The script reads the unpacked texts, the dataset manifest, and the sample list
in generate_dataset.py. It fails if a deliverable drops a required fact or if
the sample index drifts from those sources.
"""

from __future__ import annotations

import ast
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ZIP = ROOT / "sources/zip/Software_微针阵列三维仿真图"


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def require(text: str, needles: list[str], label: str, errors: list[str]) -> None:
    for needle in needles:
        if needle not in text:
            errors.append(f"{label} 缺少：{needle}")


def sample_specs() -> list[dict]:
    source = read(ZIP / "reproduction/generate_dataset.py")
    match = re.search(r"SAMPLE_SPECS=(\[.*?\])\n", source)
    if match is None:
        raise SystemExit("SAMPLE_SPECS 没有找到")
    return ast.literal_eval(match.group(1))


def main() -> int:
    errors: list[str] = []
    files = [path for path in ZIP.rglob("*") if path.is_file()]
    if len(files) != 128:
        errors.append(f"解开的文件数是 {len(files)}，预期 128")

    criteria = read(ROOT / "sources/text/遴选标准.txt")
    brief = read(ROOT / "sources/text/微针简介.txt")
    form = read(ROOT / "sources/text/报名表.txt")
    rules = read(ROOT / "知识库/01-招新与报名.md")
    science = read(ROOT / "知识库/02-微针知识.md")
    images = read(ROOT / "知识库/03-仿真图素材.md")
    tasks = read(ROOT / "任务表单/wiki组任务表.md")

    require(
        criteria,
        ["12 月 6 日 18:00", "Wiki 网页设计与开发", "面向非专业读者", "jlu.nbbms@outlook.com"],
        "遴选标准抽出文本",
        errors,
    )
    require(
        brief,
        ["实心微针", "可溶微针", "Ju 等，2025", "Demir"],
        "微针简介抽出文本",
        errors,
    )
    require(form, ["200字以内", "姓名-意向组别", "jlu.nbbms@outlook.com"], "报名表抽出文本", errors)

    require(
        rules,
        [
            "12 月 4 日 18:30",
            "12 月 5 日 19:30",
            "12 月 6 日 18:00",
            "12 月 7 日",
            "12 月 8 日",
            "12 月 12 日 23:59",
            "12 月 13 日全天",
            "jlu.nbbms@outlook.com",
            "姓名-意向组别",
            "200 字以内",
            "干实验（Wiki）",
            "面向非专业读者",
            "用途与局限",
            "研究结果、设想和演示",
            "内容组织、可读性、实现与调试、检查效果和 AI 协作",
            "质检工具不是 Wiki 考核",
        ],
        "知识库/01",
        errors,
    )
    type_rows = re.findall(r"^\| (实心微针|涂层微针|可溶微针|中空微针|水凝胶) \|", science, re.M)
    if type_rows != ["实心微针", "涂层微针", "可溶微针", "中空微针"]:
        errors.append(f"四种针的表行是 {type_rows}，预期没有水凝胶行")

    require(
        science,
        [
            "实心微针",
            "涂层微针",
            "可溶微针",
            "中空微针",
            "水凝胶",
            "Davis",
            "Rajabi",
            "Ju 等，2025",
            "Kumar 等，2018",
            "Wang 等，2016",
            "Samant 等，2020",
            "Tehrani 等，2022",
            "Donnelly 等，2012",
            "Lee 等，2008",
            "Yu 等，2026",
            "WO 2024/238798 A1",
            "NTHU-Taiwan",
            "UiOslo-Norway",
            "Demir、Akan 与 Kerimoglu（2013）",
            "DBTL",
            "生物制造与微针材料",
            "功能分子与局部递送",
            "生物识别与信号读出",
            "微针赋能生物递送",
        ],
        "知识库/02",
        errors,
    )
    require(
        images,
        [
            "并非真实显微照片",
            "不能称为真实 SEM 数据",
            "1024 × 800",
            "没有微米标尺",
            "annotations_all.csv",
            "validation_report.json",
        ],
        "知识库/03",
        errors,
    )
    require(
        tasks,
        [
            "12 月 6 日 18:00",
            "12 月 12 日 23:59",
            "面向非专业读者",
            "质检工具不是 Wiki 考核",
            "干实验（Wiki）",
            "200 字以内",
            "Ju 等，2025",
            "研究结果、设想或演示",
        ],
        "任务表单",
        errors,
    )

    absent = [
        path.name
        for path in (
            ZIP / "annotations_all.csv",
            ZIP / "validation_report.json",
        )
        if path.exists()
    ]
    if absent:
        errors.append("压缩包里出现了原先没有的文件：" + "、".join(absent))

    block = re.search(r"```sample-index\n(.*?)```", images, re.S)
    if block is None:
        errors.append("知识库/03 没有 sample-index")
        listed = []
    else:
        listed = [line.split() for line in block.group(1).splitlines() if line.strip()]

    specs = sample_specs()
    expected = [(item["image_id"], item["profile"]["key"]) for item in specs]
    got = [(parts[0], parts[1]) for parts in listed if len(parts) >= 2]
    if got != expected:
        errors.append(f"sample-index 与 SAMPLE_SPECS 不一致：列出 {len(got)} 条，脚本 {len(expected)} 条")

    with (ZIP / "dataset_manifest.csv").open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    if len(rows) != 24:
        errors.append(f"manifest 行数是 {len(rows)}，预期 24")

    by_id = {row["image_id"]: row for row in rows}
    groups = {
        "baseline": (48, 48, 0, 0, 0, 0),
        "mixed": (45, 36, 3, 3, 3, 3),
        "illumination": (46, 40, 2, 2, 2, 2),
        "variation": (46, 40, 2, 2, 2, 2),
        "low_contrast": (46, 38, 2, 3, 3, 2),
        "noise_focus": (46, 40, 2, 2, 2, 2),
        "viewpoint": (45, 38, 3, 2, 3, 2),
        "clean_variation": (48, 48, 0, 0, 0, 0),
    }
    claims = {
        "baseline": "48 个位置都是正常",
        "mixed": "正常 36，缺失 3，断尖 3，弯曲 3，短针 3",
        "illumination": "正常 40，四类异常各 2",
        "variation": "正常 40，四类异常各 2",
        "low_contrast": "正常 38，缺失 2，断尖 3，弯曲 3，短针 2",
        "noise_focus": "正常 40，四类异常各 2",
        "viewpoint": "正常 38，缺失 3，断尖 2，弯曲 3，短针 2",
        "clean_variation": "48 个位置都是正常",
    }
    for key, claim in claims.items():
        if claim not in images:
            errors.append(f"知识库/03 没有写上 {key} 的数量：{claim}")

    for image_id, key in expected:
        row = by_id[image_id]
        counts = tuple(
            int(row[name])
            for name in ("present_needles", "normal", "missing", "truncated", "bent", "short")
        )
        if counts != groups[key]:
            errors.append(f"{image_id} 的 manifest 数量 {counts} 不属于 {key}")
        total = sum(int(row[name]) for name in ("normal", "missing", "truncated", "bent", "short"))
        if total != 48 or int(row["expected_slots"]) != 48:
            errors.append(f"{image_id} 的类别之和不是 48")
        if int(row["width"]) != 1024 or int(row["height"]) != 800:
            errors.append(f"{image_id} 的尺寸不是 1024×800")

    if errors:
        print("FAIL")
        for error in errors:
            print(error)
        return 1
    print("PASS")
    print(f"files={len(files)} images={len(rows)} index={len(got)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
