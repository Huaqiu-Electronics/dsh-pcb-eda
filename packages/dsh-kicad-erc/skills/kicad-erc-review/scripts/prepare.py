"""Validate and fingerprint the saved files in a KiCad schematic project."""

import argparse
import hashlib
import json
from pathlib import Path
import sys


HAPPY = Path(__file__).resolve().parent / "vendor/kicad-happy/skills/kicad/scripts"
sys.path.insert(0, str(HAPPY))
from kicad_core.sexp import find_all, parse  # noqa: E402


def snapshot(schematic, workspace):
    workspace = workspace.resolve(strict=True)
    schematic = schematic.resolve(strict=True)
    files = {}
    visiting = set()

    def checked_path(path):
        resolved = path.resolve(strict=True)
        if not resolved.is_relative_to(workspace) or not resolved.is_file():
            raise ValueError(f"Project file must remain inside the workspace: {path}")
        return resolved

    def visit(path):
        path = checked_path(path)
        if path in visiting:
            raise ValueError(f"Cyclic schematic hierarchy at {path.name}")
        if str(path) in files:
            return
        if path.suffix.lower() != ".kicad_sch":
            raise ValueError(f"Expected .kicad_sch: {path.name}")
        raw = path.read_bytes()
        root = parse(raw.decode("utf-8-sig"))
        if not root or root[0] != "kicad_sch":
            raise ValueError(f"Not a KiCad schematic: {path.name}")
        files[str(path)] = hashlib.sha256(raw).hexdigest()
        visiting.add(path)
        for sheet in find_all(root, "sheet"):
            values = [
                prop[2] for prop in find_all(sheet, "property")
                if len(prop) > 2 and str(prop[1]).lower().replace(" ", "") in ("sheetfile", "filename")
            ]
            if len(values) != 1 or not values[0]:
                raise ValueError(f"Child sheet has no unambiguous file name in {path.name}")
            child = str(values[0]).replace("${KIPRJMOD}", str(schematic.parent))
            if "$" in child and ("${" in child or "$(" in child):
                raise ValueError(f"Unresolved child sheet path in {path.name}: {values[0]}")
            visit(path.parent / child)
        visiting.remove(path)

    visit(schematic)
    project_files = [schematic.with_suffix(suffix) for suffix in (".kicad_pro", ".kicad_dru")]
    project_files.extend(schematic.parent / name for name in ("sym-lib-table", "fp-lib-table"))
    for path in project_files:
        if path.exists() or path.is_symlink():
            path = checked_path(path)
            files[str(path)] = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"schematicSha256": files[str(schematic)], "sourceHashes": files}


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="mode", required=True)
    check = sub.add_parser("snapshot")
    check.add_argument("schematic", type=Path)
    check.add_argument("workspace", type=Path)
    args = parser.parse_args()
    print(json.dumps(snapshot(args.schematic, args.workspace)))


if __name__ == "__main__":
    main()
