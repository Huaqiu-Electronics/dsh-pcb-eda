"""Validate and fingerprint the saved files in a KiCad schematic project."""

import argparse
import hashlib
import json
from pathlib import Path
import sys


HAPPY = Path(__file__).resolve().parent / "vendor/kicad-happy/skills/kicad/scripts"
sys.path.insert(0, str(HAPPY))
from kicad_core.sexp import find_all, find_first, get_property, parse  # noqa: E402


def field(node, name):
    entry = find_first(node, name)
    return str(entry[1]) if entry is not None and len(entry) > 1 else ""


def symbol_locations(root, sheet_path, project_name):
    for symbol in find_all(root, "symbol"):
        uuid = field(symbol, "uuid")
        if not uuid:
            continue
        instances = find_first(symbol, "instances")
        if instances is None:
            reference = get_property(symbol, "Reference")
        else:
            projects = find_all(instances, "project")
            named = [project for project in projects if project[1] == project_name]
            references = {
                field(instance, "reference")
                for project in named or projects
                for instance in find_all(project, "path")
                if len(instance) > 1 and instance[1] == sheet_path
            } - {""}
            reference = next(iter(references)) if len(references) == 1 else None
        if reference:
            yield {
                "reference": reference,
                "uuid": uuid,
                "pins": sorted({str(pin[1]) for pin in find_all(symbol, "pin") if len(pin) > 1 and pin[1]}),
            }


def snapshot(schematic, workspace, locate=False):
    workspace = workspace.resolve(strict=True)
    schematic = schematic.resolve(strict=True)
    files = {}
    visiting = set()
    documents = {}
    locations = []

    def checked_path(path):
        resolved = path.resolve(strict=True)
        if not resolved.is_relative_to(workspace) or not resolved.is_file():
            raise ValueError(f"Project file must remain inside the workspace: {path}")
        return resolved

    def visit(path, parent=None, instance_uuid=None):
        path = checked_path(path)
        if path in visiting:
            raise ValueError(f"Cyclic schematic hierarchy at {path.name}")
        if not locate and str(path) in files:
            return
        if path.suffix.lower() != ".kicad_sch":
            raise ValueError(f"Expected .kicad_sch: {path.name}")
        root = documents.get(path)
        if root is None:
            raw = path.read_bytes()
            root = parse(raw.decode("utf-8-sig"))
            if not root or root[0] != "kicad_sch":
                raise ValueError(f"Not a KiCad schematic: {path.name}")
            files[str(path)] = hashlib.sha256(raw).hexdigest()
            if locate:
                documents[path] = root
        sheet_path = None
        if locate:
            if instance_uuid is None:
                uuid = field(root, "uuid")
                sheet_path = f"/{uuid}" if uuid else None
            elif parent and instance_uuid:
                sheet_path = f"{parent}/{instance_uuid}"
            if sheet_path:
                for location in symbol_locations(root, sheet_path, schematic.stem):
                    locations.append(dict(location, path=str(path), sheetPath=sheet_path))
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
            visit(path.parent / child, sheet_path, field(sheet, "uuid") if locate else None)
        visiting.remove(path)

    visit(schematic)
    project_files = [schematic.with_suffix(suffix) for suffix in (".kicad_pro", ".kicad_dru")]
    project_files.extend(schematic.parent / name for name in ("sym-lib-table", "fp-lib-table"))
    for path in project_files:
        if path.exists() or path.is_symlink():
            path = checked_path(path)
            files[str(path)] = hashlib.sha256(path.read_bytes()).hexdigest()
    result = {"schematicSha256": files[str(schematic)], "sourceHashes": files}
    if locate:
        result["locations"] = locations
    return result


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="mode", required=True)
    check = sub.add_parser("snapshot")
    check.add_argument("schematic", type=Path)
    check.add_argument("workspace", type=Path)
    check.add_argument("--locations", action="store_true")
    args = parser.parse_args()
    print(json.dumps(snapshot(args.schematic, args.workspace, locate=args.locations)))


if __name__ == "__main__":
    main()
