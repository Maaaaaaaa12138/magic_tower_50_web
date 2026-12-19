#!/usr/bin/env python3
"""Build the runtime sprite index and the immutable source/license manifest."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

SOURCES = {
    "remaster": {
        "repository": "https://github.com/yunny0/magic-tower-50-remaster",
        "commit": "4a1ccc5afa40e494b6d361a363b4e85e714d04fa",
        "license": "MIT",
    },
    "upstream": {
        "repository": "https://github.com/tacthgin/MagicTower",
        "commit": "651515bdbd01d6a6c394bb95dcab8d6ca893fd48",
        "license": "MIT",
    },
    "mota_js": {
        "repository": "https://github.com/ckcz123/mota-js",
        "commit": "3efb548e407ad2b8007b498cb98401e2012a0b55",
        "license": "BSD-3-Clause",
    },
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 128), b""):
            digest.update(chunk)
    return digest.hexdigest()


def source_for(relative: str) -> dict:
    if relative.startswith("assets/classic/"):
        return {**SOURCES["remaster"], "upstream": SOURCES["upstream"], "original_path": relative}
    if relative.startswith("assets/audio/"):
        return {**SOURCES["remaster"], "upstream": SOURCES["upstream"], "original_path": relative}
    if relative == "assets/bgm/classic-bgm.mp3":
        return {**SOURCES["mota_js"], "original_path": "project/bgms/bgm.mp3"}
    if relative.startswith("data/"):
        if relative in {"data/classic_clear_route.json", "data/reference_route_audit.json"}:
            original = relative.replace("reference_route_audit.json", "reports/final_route_audit.json")
            return {**SOURCES["remaster"], "original_path": original}
        return {**SOURCES["remaster"], "upstream": SOURCES["upstream"], "original_path": relative}
    if relative.startswith("licenses/"):
        if "mota-js" in relative:
            return {**SOURCES["mota_js"], "original_path": "LICENSE.md"}
        return {**SOURCES["remaster"], "original_path": relative.replace("licenses/", "")}
    return {}


def main() -> None:
    entries = []
    classic_names = []
    for relative in sorted(
        str(path.relative_to(ROOT))
        for folder in ("assets", "data", "licenses")
        for path in (ROOT / folder).rglob("*")
        if path.is_file()
    ):
        if relative in {"data/asset-manifest.json", "data/source_manifest.json"}:
            continue
        if relative.startswith("assets/classic/"):
            classic_names.append(Path(relative).stem)
        entries.append(
            {
                "path": relative,
                "bytes": (ROOT / relative).stat().st_size,
                "sha256": sha256(ROOT / relative),
                "source": source_for(relative),
            }
        )

    runtime_manifest = {"schemaVersion": 1, "classic": classic_names}
    (ROOT / "data/asset-manifest.json").write_text(
        json.dumps(runtime_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    source_manifest = {"schemaVersion": 1, "sources": SOURCES, "files": entries}
    (ROOT / "SOURCE_MANIFEST.json").write_text(
        json.dumps(source_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"manifest: {len(entries)} files, {len(classic_names)} classic sprites")


if __name__ == "__main__":
    main()
