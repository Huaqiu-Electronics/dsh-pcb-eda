"""Audit project-local KiCad footprints against a per-reference BOM (Python 3.10+)."""
import argparse
import csv
from dataclasses import dataclass, field as default_field
from functools import lru_cache
from pathlib import Path

from prepare_inputs import PROJECT, check, field, forms, inside, name, read_form


def bom_rows(path):
    rows = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        columns = {c.strip().lower(): c for c in reader.fieldnames or []}
        ref = columns.get("reference") or columns.get("ref")
        fp = columns.get("footprint") or columns.get("source_footprint")
        check(ref and fp, "BOM needs Reference and Footprint columns")
        for row in reader:
            key = (row[ref] or "").strip()
            check(key and key not in rows, f"Missing or duplicate BOM reference: {key}")
            rows[key] = (row[fp] or "").strip()
    return rows


@dataclass
class Part:
    value: str
    footprint: str
    in_bom: bool
    pins: set[str] = default_field(default_factory=set)
    units: set[str] = default_field(default_factory=set)


def components(path, root, seen, parts, ignored):
    check(path not in seen, f"Repeated sheet requires separate instance review: {path}")
    seen.add(path)
    sheet = read_form(path, "kicad_sch")
    for symbol in forms(sheet, "symbol"):
        props = {name(p): name(p[1:]) for p in forms(symbol, "property")}
        ref = props["Reference"]
        if ref.startswith("#") or (forms(symbol, "on_board") and field(symbol, "on_board") == "no"):
            ignored.add(ref)
            continue
        check(ref and "?" not in ref, f"Unannotated component: {ref}")
        fp = props.get("Footprint", "").strip()
        value = props.get("MPN") or props.get("Value") or field(symbol, "lib_id")
        unit = field(symbol, "unit") if forms(symbol, "unit") else "1"
        in_bom = not forms(symbol, "in_bom") or field(symbol, "in_bom") != "no"
        item = parts.setdefault(ref, Part(value, fp, in_bom))
        check((item.value, item.footprint, item.in_bom) == (value, fp, in_bom)
              and unit not in item.units, f"Conflicting instances: {ref}")
        item.units.add(unit)
        item.pins.update(name(pin) for pin in forms(symbol, "pin"))
    for child in forms(sheet, "sheet"):
        files = [name(p[1:]) for p in forms(child, "property")
                 if name(p).lower().replace(" ", "") == "sheetfile"]
        check(len(files) == 1, f"Missing sheet filename: {path}")
        components(inside(root, path.parent / files[0]), root, seen, parts, ignored)


def audit(path, bom):
    root = path.parent
    rows = bom_rows(bom)
    parts, ignored = {}, set()
    components(path, root, set(), parts, ignored)
    check(parts, "No board components found")
    table = root / "fp-lib-table"
    libraries = {}
    if table.is_file():
        for lib in forms(read_form(table, "fp_lib_table"), "lib"):
            key = field(lib, "name")
            check(key not in libraries, f"Duplicate library: {key}")
            libraries[key] = field(lib, "uri")

    @lru_cache(None)
    def pads(fp):
        alias, _, model = fp.partition(":")
        check(alias and model and not any(c in model for c in "/\\:"), f"Invalid footprint ID: {fp}")
        check(alias in libraries, f"Library missing from fp-lib-table: {alias}")
        directory = inside(root, libraries[alias].replace(PROJECT, str(root)))
        target = inside(root, directory / (model + ".kicad_mod"))
        check(target.is_file(), f"Missing footprint file: {target}")
        return {name(p) for p in forms(read_form(target, "footprint"), "pad") if name(p)}

    assigned = verified = passed = 0
    for ref, part in sorted(parts.items()):
        fp, pins = part.footprint, part.pins
        issues = []
        if not fp:
            issues.append("Missing Footprint")
        else:
            assigned += 1
            try:
                numbers = pads(fp)
                if not pins:
                    issues.append("Missing instance pins")
                elif pins == numbers:
                    verified += 1
                else:
                    issues.append(f"Check pins/pads: pins only {sorted(pins-numbers)}, pads only {sorted(numbers-pins)}")
            except (OSError, ValueError) as exc:
                issues.append(str(exc))
        if ref not in rows and part.in_bom:
            issues.append("Missing BOM row")
        elif ref in rows and rows[ref] != fp:
            issues.append(f"BOM {rows[ref]!r} != schematic {fp!r}")
        if issues:
            print(ref, part.value, "; ".join(issues))
        else:
            passed += 1
    extra = rows.keys() - parts.keys() - ignored
    if extra:
        print("BOM only:", sorted(extra))
    total = len(parts)
    print(f"Assigned: {assigned}/{total} ({assigned/total:.2%}), missing: {total-assigned}, "
          f"file and pad numbers verified: {verified}/{total}, passed: {passed}/{total}")
    return passed == total and not extra


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("schematic", type=Path)
    parser.add_argument("bom", type=Path)
    args = parser.parse_args()
    try:
        raise SystemExit(0 if audit(args.schematic.resolve(), args.bom) else 1)
    except (OSError, ValueError, KeyError, IndexError, TypeError, csv.Error) as error:
        parser.error(str(error))
