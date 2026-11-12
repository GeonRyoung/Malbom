"""Inspect uncompressed AI-Hub TAR headers without extracting source media.

Identity checks here use filenames, not reviewed annotations. A passing header
scan is not proof of intact media, synchronization, or independent test data.
"""

import argparse
import json
import re
import sys
import tarfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

NAME = re.compile(
    r"lip_(?P<environment>[JK])_(?P<noise>\d+)_(?P<gender>[FM])_"
    r"(?P<age>\d+)_(?P<speaker>[CE]\d+)_(?P<view>[A-I])_(?P<session>\d+)"
    r"\.(?:json|wav|mp4)$", re.IGNORECASE,
)


def scan_archive(path):
    before = path.stat()
    counts, genders = Counter(), Counter()
    speakers, recordings = set(), set()
    unknown_names, errors = [], []
    try:
        # r: deliberately rejects compressed archives; seek over large payloads.
        with tarfile.open(path, "r:") as archive:
            for member in archive:
                if not member.isfile():
                    continue
                if member.offset_data + member.size > before.st_size:
                    raise ValueError(f"truncated member: {member.name}")
                name = PurePosixPath(member.name).name
                suffix = PurePosixPath(name).suffix.lower()
                counts[suffix] += 1
                match = NAME.fullmatch(name)
                if match:
                    item = match.groupdict()
                    # Drop the camera view so the same recording stays together.
                    speakers.add(item["speaker"].upper())
                    recordings.add("_".join(item[k].upper() for k in (
                        "environment", "noise", "gender", "age", "speaker", "session",
                    )))
                    genders[item["gender"].upper()] += 1
                elif suffix in {".json", ".wav", ".mp4"}:
                    unknown_names.append(member.name)
    except (tarfile.TarError, OSError, ValueError) as exc:
        errors.append(str(exc))
    if not counts:
        errors.append("archive contains no regular files")
    after = path.stat()
    if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
        errors.append("archive changed during scan; download may be in progress")
    return {
        "archive": path.name, "size_bytes": before.st_size,
        "mtime_ns": before.st_mtime_ns, "file_counts": dict(counts),
        "speakers_from_filenames": sorted(speakers),
        "recordings_from_filenames": sorted(recordings),
        "gender_file_counts": dict(genders), "unrecognized_names": unknown_names,
        "header_errors": errors, "payload_verified": False,
    }


def select_validation(validation_sources):
    if len(validation_sources) != 4:
        raise ValueError("expected exactly four Validation source archives VS1..VS4")
    if {p.name for p in validation_sources} != {f"VS{i}.tar" for i in range(1, 5)}:
        raise ValueError("Validation archive names must be VS1.tar through VS4.tar")
    ordered = sorted(validation_sources, key=lambda p: (-p.stat().st_size, p.name))
    return {p.stem: "validation" if i < 2 else "test" for i, p in enumerate(ordered)}


def find_leakage(groups, field):
    owners = {}
    for split, items in groups.items():
        for item in items:
            for identity in item[field]:
                owners.setdefault(identity, set()).add(split)
    return [{"identity": key, "splits": sorted(splits)}
            for key, splits in sorted(owners.items()) if len(splits) > 1]


def discover_training_numbers(root):
    numbers = set()
    for kind in ("원천데이터", "라벨링데이터"):
        for path in (root / "1.Training" / kind).glob("T*.tar"):
            match = re.fullmatch(r"T[SL]([1-9]\d*)\.tar", path.name)
            if match:
                numbers.add(int(match.group(1)))
    if not numbers:
        raise ValueError("no Training TS/TL archives found")
    return sorted(numbers)


def inventory(root):
    # Accept the dataset directory or its 01.데이터 child.
    root = root / "01.데이터" if (root / "01.데이터").is_dir() else root
    assignments = select_validation(list((root / "2.Validation/원천데이터").glob("VS*.tar")))
    groups = {"train": [], "validation": [], "test": []}
    missing, reports, pairs = [], [], []
    for prefix, folder, numbers in (
        ("T", "1.Training", discover_training_numbers(root)),
        ("V", "2.Validation", range(1, 5)),
    ):
        for number in numbers:
            source_id = f"{prefix}S{number}"
            label_id = f"{prefix}L{number}"
            split = "train" if prefix == "T" else assignments[source_id]
            pair = {"source": f"{source_id}.tar", "label": f"{label_id}.tar",
                    "official_split": "train" if prefix == "T" else "validation",
                    "split": split}
            for kind, archive_id in (("원천데이터", source_id), ("라벨링데이터", label_id)):
                path = root / folder / kind / f"{archive_id}.tar"
                if not path.is_file():
                    missing.append(str(path.relative_to(root)))
                    continue
                result = scan_archive(path)
                expected_suffixes = (".wav", ".mp4") if kind == "원천데이터" else (".json",)
                for suffix in expected_suffixes:
                    if not result["file_counts"].get(suffix):
                        result["header_errors"].append(f"expected at least one {suffix} file")
                result.update(path=str(path.relative_to(root)), split=split,
                              official_split=pair["official_split"])
                reports.append(result)
                groups[split].append(result)
                print(f"scanned {archive_id}: {sum(result['file_counts'].values())} files",
                      file=sys.stderr, flush=True)
            pairs.append(pair)
    speaker_leakage = find_leakage(groups, "speakers_from_filenames")
    recording_leakage = find_leakage(groups, "recordings_from_filenames")
    problems = any(item["header_errors"] or item["unrecognized_names"] for item in reports)
    status = (
        "needs_attention"
        if missing or problems or speaker_leakage or recording_leakage
        else "header_checks_passed"
    )
    return {
        "collected_at": datetime.now(timezone.utc).isoformat(), "data_root": str(root),
        "status": status,
        "assignment_rule": "largest_two_validation_source_archives_for_validation",
        "identity_basis": "archive_member_filenames; annotation identities not fully checked",
        "missing_archives": missing, "pairs": pairs,
        "speaker_overlap": speaker_leakage, "recording_overlap": recording_leakage,
        "summary": {split: {
            "speaker_count": len({s for r in items for s in r["speakers_from_filenames"]}),
            "recording_count": len({s for r in items for s in r["recordings_from_filenames"]}),
            "gender_file_counts": dict(sum(
                (Counter(r["gender_file_counts"]) for r in items), Counter()
            )),
        } for split, items in groups.items()},
        "archives": reports, "independent_test_claim": False,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--split-output", type=Path)
    args = parser.parse_args()
    report = inventory(args.root)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    if args.split_output:
        args.split_output.parent.mkdir(parents=True, exist_ok=True)
        policy = {key: report[key] for key in (
            "assignment_rule", "pairs", "identity_basis", "independent_test_claim",
        )}
        policy["requires_metadata_and_media_validation"] = True
        args.split_output.write_text(
            json.dumps(policy, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    print(json.dumps({key: report[key] for key in (
        "status", "missing_archives", "summary", "speaker_overlap", "recording_overlap",
    )}, ensure_ascii=False, indent=2))
    return int(report["status"] != "header_checks_passed")


if __name__ == "__main__":
    raise SystemExit(main())
