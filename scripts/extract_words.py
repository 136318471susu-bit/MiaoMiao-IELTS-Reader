"""Extract the private IELTS word bank from the local two-column source PDF.

The source PDF is opened read-only and is never copied into the project. All
outputs are written beneath private-data, which is excluded from Git.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import unicodedata
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import pdfplumber


SCHEMA_VERSION = "1.0.0"
SOURCE_TITLE = "雅思阅读 3000 高频词汇"
EXPECTED_MIN = 2800
EXPECTED_MAX = 3000
RELATION_LABELS = {"派生": "derivedWords", "同义": "synonyms", "反义": "antonyms", "形近": "similarWords"}
KNOWN_POS = r"(?:phr|aux|modal|prep|pron|conj|num|art|int|ad|adv|adj|vt|vi|v|n|a)"
MANUAL_CORRECTIONS = {
    "ccuse": "accuse",
    # The source's legacy font maps the `fl` ligature to `fi` in this run.
    "fiame": "flame",
    "fiare": "flare",
    "fiash": "flash",
    "fiat": "flat",
    "fiavo(u)r": "flavo(u)r",
    "fieet": "fleet",
    "fiexible": "flexible",
    "fiight": "flight",
    "fioat": "float",
    "fiock": "flock",
    "fiop": "flop",
}
NOISE_LINES = {
    "附录",
    "雅思阅读 3000 高频词汇",
    "杨凡英语系列",
    "雅思",
    "阅读胜典",
    "一 月 通",
}


@dataclass
class Marker:
    page: int
    column: int
    top: float
    x0: float
    text: str


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def normalize_spaces(value: str) -> str:
    value = unicodedata.normalize("NFKC", value)
    value = value.replace("\u00a0", " ").replace("\u3000", " ")
    return re.sub(r"\s+", " ", value).strip()


def normalize_headword(value: str) -> str:
    value = normalize_spaces(value).replace("–", "-").replace("—", "-")
    value = re.sub(r"\s*-\s*", "-", value)
    return value.lower()


def is_headword_word(word: dict[str, Any]) -> bool:
    color = word.get("non_stroking_color")
    return (
        abs(float(word.get("size", 0)) - 9.0) < 0.15
        and "Arial-BoldMT" in str(word.get("fontname", ""))
        and color == (1.0, 0.0, 0.0, 0.0)
        and bool(re.search(r"[A-Za-z]", str(word.get("text", ""))))
    )


def find_markers(page: Any, page_number: int) -> tuple[list[Marker], int]:
    words = page.extract_words(
        extra_attrs=["fontname", "size", "non_stroking_color"],
        x_tolerance=1,
        y_tolerance=2,
    )
    candidates = [word for word in words if is_headword_word(word)]
    markers: list[Marker] = []
    detected = 0
    for column in (0, 1):
        column_words = [word for word in candidates if (word["x0"] < 306) == (column == 0)]
        grouped: list[list[dict[str, Any]]] = []
        for word in sorted(column_words, key=lambda item: (round(item["top"], 1), item["x0"])):
            if not grouped or abs(grouped[-1][0]["top"] - word["top"]) > 1.2:
                grouped.append([word])
            else:
                grouped[-1].append(word)
        for line in grouped:
            detected += 1
            text = normalize_spaces(" ".join(item["text"] for item in line))
            # Section letters such as the adjacent "B C" heading use the same
            # blue bold font but are not vocabulary entries.
            if re.fullmatch(r"(?:[A-Z]\s*){1,3}", text):
                continue
            markers.append(
                Marker(
                    page=page_number,
                    column=column,
                    top=float(line[0]["top"]),
                    x0=min(float(item["x0"]) for item in line),
                    text=text,
                )
            )
    return markers, detected


def clean_extracted_text(value: str) -> str:
    lines: list[str] = []
    for raw_line in value.splitlines():
        line = normalize_spaces(raw_line)
        if not line or line in NOISE_LINES or re.fullmatch(r"\d{1,3}", line) or re.fullmatch(r"[A-Z]", line):
            continue
        lines.append(line)
    return normalize_spaces(" ".join(lines))


def crop_text(page: Any, bbox: tuple[float, float, float, float]) -> str:
    cropped = page.crop(bbox, relative=False, strict=False)
    return clean_extracted_text(cropped.extract_text(x_tolerance=1.5, y_tolerance=2.5) or "")


def extract_blocks(pdf: Any) -> tuple[list[dict[str, Any]], int]:
    blocks: list[dict[str, Any]] = []
    detected_total = 0
    for page_number, page in enumerate(pdf.pages, start=1):
        markers, detected = find_markers(page, page_number)
        detected_total += detected
        for column in (0, 1):
            column_markers = sorted((item for item in markers if item.column == column), key=lambda item: item.top)
            if not column_markers:
                continue
            left = 116.0 if column == 0 else 332.0
            right = 304.5 if column == 0 else 590.0
            preamble = crop_text(page, (left, 104.0, right, max(104.1, column_markers[0].top - 1.0)))
            if preamble and blocks:
                blocks[-1]["rawText"] = normalize_spaces(f"{blocks[-1]['rawText']} {preamble}")
            for index, marker in enumerate(column_markers):
                # The Chinese glyph box on a new line begins about two points
                # above its Latin headword box. Keep a wider gap so the next
                # entry's meaning never bleeds into the current entry.
                bottom = column_markers[index + 1].top - 3.5 if index + 1 < len(column_markers) else 733.0
                text = crop_text(page, (marker.x0 - 0.2, marker.top - 1.5, right, bottom))
                blocks.append(
                    {
                        "page": page_number,
                        "column": column + 1,
                        "originalHeadword": marker.text,
                        "rawText": text,
                    }
                )
    return blocks, detected_total


def extract_related_words(text: str) -> list[str]:
    pattern = re.compile(
        rf"(?<![A-Za-z])([A-Za-z][A-Za-z'’-]*(?:\s+[A-Za-z][A-Za-z'’-]*){{0,3}})\s+{KNOWN_POS}[.（(]",
        re.IGNORECASE,
    )
    results: list[str] = []
    for match in pattern.finditer(text):
        candidate = normalize_headword(match.group(1))
        candidate = re.sub(r"^(?:and|or)\s+", "", candidate)
        if candidate and candidate not in results:
            results.append(candidate)
    return results


def split_meanings(text: str) -> list[str]:
    cleaned = normalize_spaces(text).strip(" ;；,，。")
    if not cleaned:
        return []
    parts = [normalize_spaces(item).strip(" ;；,，。") for item in re.split(r"[；;]", cleaned)]
    return [item for item in parts if item and re.search(r"[\u3400-\u9fff]", item)]


def parse_block(block: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    original = normalize_spaces(block["originalHeadword"])
    raw = normalize_spaces(block["rawText"])
    raw_headword = re.match(r"^(.{1,50}?)\s*\[", raw)
    if raw_headword and re.search(r"[A-Za-z]", raw_headword.group(1)):
        original = normalize_spaces(raw_headword.group(1))
    normalized_original = normalize_headword(original)
    if normalized_original == "idle" and "(=that is)" in raw.lower():
        headword = "i.e."
    else:
        headword = normalize_headword(MANUAL_CORRECTIONS.get(normalized_original, original))
    if raw.lower().startswith(original.lower()):
        raw = raw[len(original) :].strip()

    sections = re.split(r"(派生|同义|反义|形近)", raw)
    primary = sections[0].strip()
    raw_phonetic = ""
    phonetic_match = re.match(r"^\[([^\]]+)\]\s*", primary)
    if phonetic_match:
        raw_phonetic = normalize_spaces(phonetic_match.group(1))
        primary = primary[phonetic_match.end() :].strip()

    first_cjk = re.search(r"[\u3400-\u9fff]", primary)
    pos_matches = re.findall(rf"\b{KNOWN_POS}\b", primary.replace("（", "("), flags=re.IGNORECASE)
    part_of_speech = " / ".join(OrderedDict.fromkeys(item.lower() for item in pos_matches))
    meaning_text = primary[first_cjk.start() :] if first_cjk else ""
    meaning_text = re.sub(rf"\b{KNOWN_POS}\s*[.（(]", "；", meaning_text, flags=re.IGNORECASE)
    meanings = split_meanings(meaning_text)

    relations: dict[str, list[str]] = {field: [] for field in RELATION_LABELS.values()}
    for index in range(1, len(sections), 2):
        label = sections[index]
        content = sections[index + 1] if index + 1 < len(sections) else ""
        relations[RELATION_LABELS[label]].extend(extract_related_words(content))

    issues: list[str] = []
    if not part_of_speech:
        issues.append("未可靠识别词性")
    if not meanings:
        issues.append("未可靠识别中文释义")
    if not re.fullmatch(r"[a-zé][a-zé'’()./-]*(?:[- ][a-zé][a-zé'’()./-]*)*", headword):
        issues.append("主词条格式异常")
    if raw_phonetic and ("�" in raw_phonetic or len(raw_phonetic) > 80):
        issues.append("原始音标可能异常")

    item = {
        "id": f"word-{hashlib.sha1(headword.encode('utf-8')).hexdigest()[:12]}",
        "headword": headword,
        "originalHeadword": original,
        "partOfSpeech": part_of_speech,
        "meanings": meanings,
        "rawPhonetic": raw_phonetic,
        **relations,
        "displayOrder": 0,
        "needsReview": bool(issues),
    }
    return item, issues


def merge_unique(entries: Iterable[tuple[dict[str, Any], dict[str, Any], list[str]]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    merged: OrderedDict[str, dict[str, Any]] = OrderedDict()
    duplicates: list[dict[str, Any]] = []
    for item, source, issues in entries:
        key = item["headword"]
        if key not in merged:
            item["displayOrder"] = len(merged)
            merged[key] = item
            continue
        current = merged[key]
        duplicates.append(
            {
                "headword": key,
                "mergedFromPage": source["page"],
                "reason": "重复主词条，已合并释义与关联词",
            }
        )
        for field in ("meanings", "derivedWords", "synonyms", "antonyms", "similarWords"):
            current[field] = list(OrderedDict.fromkeys([*current[field], *item[field]]))
        current["partOfSpeech"] = " / ".join(
            OrderedDict.fromkeys(part.strip() for part in f"{current['partOfSpeech']} / {item['partOfSpeech']}".split("/") if part.strip())
        )
        current["needsReview"] = current["needsReview"] or item["needsReview"] or bool(issues)
    return list(merged.values()), duplicates


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def run(source_pdf: Path, output_dir: Path) -> dict[str, Any]:
    if not source_pdf.is_file():
        raise FileNotFoundError(f"找不到原始 PDF：{source_pdf}")
    output_dir.mkdir(parents=True, exist_ok=True)
    before_hash = sha256_file(source_pdf)

    with pdfplumber.open(source_pdf) as pdf:
        if len(pdf.pages) != 66:
            raise ValueError(f"PDF 页数异常：预期 66 页，实际 {len(pdf.pages)} 页")
        blocks, detected_markers = extract_blocks(pdf)

    parsed: list[tuple[dict[str, Any], dict[str, Any], list[str]]] = []
    manual_review: list[dict[str, Any]] = []
    corrections: list[dict[str, Any]] = []
    for block in blocks:
        item, issues = parse_block(block)
        parsed.append((item, block, issues))
        if item["headword"] != normalize_headword(item["originalHeadword"]):
            is_ligature = normalize_headword(item["originalHeadword"]) in MANUAL_CORRECTIONS and normalize_headword(item["originalHeadword"]) != "ccuse"
            is_ie = item["headword"] == "i.e."
            corrections.append(
                {
                    "page": block["page"],
                    "before": item["originalHeadword"],
                    "after": item["headword"],
                    "reason": (
                        "旧字体 fl 连字映射为 fi，依据词条音标与释义修正"
                        if is_ligature
                        else "旧字体将 i.e. 映射为 idle，依据 (=that is) 与释义修正"
                        if is_ie
                        else "已知源文件漏字，依据词条音标与释义修正"
                    ),
                }
            )
        if issues:
            manual_review.append(
                {
                    "page": block["page"],
                    "column": block["column"],
                    "originalHeadword": block["originalHeadword"],
                    "normalizedHeadword": item["headword"],
                    "reasons": issues,
                    "rawText": block["rawText"],
                }
            )

    words, duplicates = merge_unique(parsed)
    if not EXPECTED_MIN <= len(words) <= EXPECTED_MAX:
        raise ValueError(f"去重后词条数 {len(words)} 超出合理范围 {EXPECTED_MIN}-{EXPECTED_MAX}，请检查解析逻辑")

    now = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
    word_bank = {
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": now,
        "sourceTitle": SOURCE_TITLE,
        "wordCount": len(words),
        "words": words,
    }
    write_json(output_dir / "ielts-words-private.json", word_bank)
    write_json(
        output_dir / "manual-review.json",
        {"schemaVersion": SCHEMA_VERSION, "generatedAt": now, "count": len(manual_review), "items": manual_review},
    )
    write_json(
        output_dir / "corrections.json",
        {
            "schemaVersion": SCHEMA_VERSION,
            "generatedAt": now,
            "automaticCorrections": corrections,
            "duplicateMerges": duplicates,
        },
    )

    after_hash = sha256_file(source_pdf)
    if before_hash != after_hash:
        raise RuntimeError("原始 PDF 校验值发生变化，已停止")

    report = "\n".join(
        [
            "# 雅思词表私有提取报告",
            "",
            f"- 生成时间：{now}",
            f"- 来源：{SOURCE_TITLE}",
            f"- PDF 页数：66",
            f"- 检测到的蓝色主词条标记：{detected_markers}",
            f"- 排除的章节字母标记：{detected_markers - len(blocks)}",
            f"- 提取主词条数量：{len(blocks)}",
            f"- 规范化去重后数量：{len(words)}",
            f"- 重复词条合并数量：{len(duplicates)}",
            f"- 自动修正数量：{len(corrections)}",
            f"- 待人工复核数量：{len(manual_review)}",
            f"- 无法可靠提取的字段：{sum(len(item['reasons']) for item in manual_review)} 项",
            f"- 原始 PDF SHA-256（运行前后相同）：`{before_hash}`",
            "",
            "说明：正式词库不含 PDF 页码；页码仅保留在本报告、人工复核和修正记录中。原始音标按 PDF 文本层保留，应用会自动隐藏明显异常值。",
        ]
    )
    (output_dir / "extraction-report.md").write_text(report + "\n", encoding="utf-8")
    return {
        "detectedMarkers": detected_markers,
        "extracted": len(blocks),
        "unique": len(words),
        "duplicates": len(duplicates),
        "corrections": len(corrections),
        "needsReview": len(manual_review),
        "sourceSha256": before_hash,
    }


def main() -> None:
    project_dir = Path(__file__).resolve().parents[1]
    default_source = project_dir.parent / "雅思3000单词.pdf"
    parser = argparse.ArgumentParser(description="只读提取雅思 3000 词表")
    parser.add_argument("--source", type=Path, default=default_source)
    parser.add_argument("--output", type=Path, default=project_dir / "private-data")
    args = parser.parse_args()
    result = run(args.source.resolve(), args.output.resolve())
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
