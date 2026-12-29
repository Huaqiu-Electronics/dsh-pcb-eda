"""Build a portable schematic input snapshot. Python 3.10+, standard library only."""
import argparse
import csv
import json
import re
import sys
import tempfile
from pathlib import Path

PROJECT = '${KIPRJMOD}'
FIELDS = ("ref", "value", "symbol", "manufacturer", "mpn", "huaqiu_pn", "source_footprint", "dnp", "exclude_from_bom")


def check(ok, message):
    if not ok:
        raise ValueError(message)


def inside(root, path):
    resolved = (root / path).resolve()
    check(resolved.is_relative_to(root), f"Outside project: {path}")
    return resolved


def read_form(path, head):
    """Preserve quoted atoms, including escapes, when copying symbol geometry."""
    root, stack = [], []
    node = root
    for token in re.findall(r'"(?:\\.|[^"\\])*"|[()]|[^\s()"]+|"', path.read_text(encoding="utf-8-sig")):
        if token == "(":
            stack.append(node)
            node = []
        elif token == ")":
            check(stack and node, f"Unbalanced expression in {path}")
            parent = stack.pop()
            parent.append(node)
            node = parent
        else:
            check(token != '"', f"Unclosed string in {path}")
            node.append(token)
    check(not stack and len(root) == 1 and root[0][0] == head, f"Expected {head} in {path}")
    return root[0]


def forms(node, key):
    return [x for x in node if isinstance(x, list) and x[0] == key]


def name(node):
    return json.loads(node[1]) if node[1].startswith('"') else node[1]


def field(node, key):
    matches = forms(node, key)
    check(len(matches) == 1, f"Expected one {key} in {node[0]}")
    return name(matches[0])


def emit(node):
    return "(" + " ".join(map(emit, node)) + ")" if isinstance(node, list) else node


def symbols(root, wanted):
    table = read_form(root / "sym-lib-table", "sym_lib_table")
    result, versions = {}, []
    for lib in forms(table, "lib"):
        prefix = field(lib, "name") + ":"
        if not any(key.startswith(prefix) for key in wanted):
            continue
        path = inside(root, field(lib, "uri").replace(PROJECT, str(root)))
        library = read_form(path, "kicad_symbol_lib")
        versions.append(int(field(library, "version")))
        for symbol in forms(library, "symbol"):
            key = prefix + name(symbol)
            if key in wanted:
                check(key not in result, f"Duplicate library symbol: {key}")
                check(not forms(symbol, "extends"), f"Use a resolved standalone symbol for {key}")
                result[key] = symbol
    missing = wanted - result.keys()
    check(not missing, f"Missing library symbols: {sorted(missing)}")
    return result, max(versions)


def bind_pins(part, symbol):
    ref = part["ref"]
    sections = {}
    for section in forms(symbol, "symbol"):
        _, unit, style = name(section).rsplit("_", 2)
        key = (int(unit), int(style))
        check(key not in sections, f"{ref}: duplicate symbol section {key}")
        sections[key] = section
    units = {u for u, _ in sections if u}
    if "placed_units" not in part:
        check(not units or units == {1}, f"{ref}: specify placed_units for a multi-unit symbol")
        part["placed_units"] = [{"unit": 1, "body_style": 1}]
    selected = part["placed_units"]
    check(isinstance(selected, list) and selected, f"{ref}: expected nonempty placed_units list")
    pins, placed = set(), set()
    for index, item in enumerate(selected):
        if type(item) is int:
            item = selected[index] = {"unit": item, "body_style": 1}
        check(isinstance(item, dict), f"{ref}: invalid placed_units[{index}]")
        u, b = item.get("unit"), item.get("body_style")
        check(type(u) is int and type(b) is int and u > 0 and b > 0, f"{ref}: invalid placed_units[{index}]")
        check(u in (units or {1}) and u not in placed, f"{ref}: invalid or duplicate unit {u}")
        placed.add(u)
        unit = u if units else 0
        check((unit, b) in sections or (b == 1 and (unit, 0) in sections),
              f"{ref}: missing body style {b} for unit {u}")
        for (section_unit, style), section in sections.items():
            if section_unit in (0, u) and style in (0, b):
                pins.update(field(pin, "number") for pin in forms(section, "pin"))
    # A mounting hole or fiducial may explicitly declare an empty pin list.
    check((pins or part.get("physical_pins") == []) and "" not in pins, f"{ref}: missing physical pins")
    if "physical_pins" in part:
        check(set(part["physical_pins"]) == pins, f"{ref}: physical_pins disagree with symbol")
    part["physical_pins"] = sorted(pins)


def portable_symbol(symbol, alias):
    # Rename only definition headers. Never rewrite properties or pin labels.
    symbol[1] = json.dumps(alias)
    for section in forms(symbol, "symbol"):
        _, unit, style = name(section).rsplit("_", 2)
        section[1] = json.dumps(f"{alias}_{unit}_{style}")
    return emit(symbol)


def components(path, data):
    original = data.get("components", [])
    by_ref = {row["ref"]: row for row in original}
    check(len(by_ref) == len(original), "Duplicate component ref in netlist")
    parts = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        for raw in csv.DictReader(stream, strict=True):
            check(None not in raw and None not in raw.values(), "Malformed BOM row")
            row = {k.strip().lower(): v.strip() for k, v in raw.items() if v.strip()}
            if row.get("assembly", "").upper() in ("DNP", "DNI", "DNL"):
                check(row.get("dnp", "true").lower() in ("true", "yes", "1"), "Conflicting assembly and DNP")
                row["dnp"] = "true"
            refs = row.get("ref", row.get("reference(s)", "")).replace(",", " ").split()
            check(refs and int(row.get("qty", len(refs))) == len(refs), f"Check references and quantity: {refs}")
            for ref in refs:
                check(ref not in parts, f"Duplicate BOM ref: {ref}")
                part = dict(by_ref.get(ref, {}), ref=ref)
                for key in FIELDS[1:]:
                    alias = {"symbol": "symbol library", "source_footprint": "footprint library"}.get(key, key)
                    v = row.get(key, row.get(alias))
                    if key in ("dnp", "exclude_from_bom"):
                        if v is None:
                            v = part.get(key, False)
                        else:
                            check(v.lower() in ("true", "false", "yes", "no", "1", "0"), f"{ref}: invalid {key}")
                            v = v.lower() in ("true", "yes", "1")
                        check(isinstance(v, bool), f"{ref}: expected boolean {key}")
                    elif v is None:
                        v = part.get(key, "")
                    elif isinstance(part.get(key), str) and part[key].strip() == v:
                        v = part[key]
                    check(key not in part or part[key] == v, f"{ref}: conflicting {key} in BOM and netlist")
                    part[key] = v
                check(part["value"] and ":" in part["symbol"], f"{ref}: missing value or library:symbol")
                if "module" in row:
                    part["module"] = row["module"]
                parts[ref] = part
    check(parts, "Empty BOM")
    if "components" in data:
        check(parts.keys() == by_ref.keys(), f"BOM/netlist reference mismatch: {sorted(parts.keys() ^ by_ref.keys())}")
    return parts


def check_connections(data, parts):
    check(not data.get("pending"), "Resolve pending pins before taking a drawing snapshot")
    unused = {(ref, pin) for ref, part in parts.items() for pin in part["physical_pins"]}

    def endpoint(p):
        if isinstance(p, list):
            sheet, ref, pin = p
            p = {"ref": ref, "pin": pin, "sheet": sheet}
        key = (p["ref"], p["pin"])
        check(key in unused, f"Unknown or repeated pin: {key[0]}.{key[1]}")
        unused.remove(key)
        return p

    seen = set()
    for net in data["nets"]:
        key = (net.get("scope", "/"), net["name"])
        check(net["pins"] and key not in seen, f"Duplicate or empty net: {key}")
        seen.add(key)
        net["pins"] = [endpoint(p) for p in net["pins"]]
    for key, alias in (("no_connect", "nc"), ("unconnected_pins", "open")):
        check(not (key in data and alias in data), f"Use only one of {key} and {alias}")
        data[key] = [endpoint(p) for p in data.pop(alias, data.get(key, []))]
    check(not unused, f"Unassigned pins: {sorted(unused)[:12]}")


GROUND = {"GND", "AGND", "DGND", "PGND", "GNDA", "GNDD", "GNDPWR"}
SUPPLY = {"VCC", "VDD", "AVCC", "AVDD", "DVDD", "VDDA", "VDDD", "VBUS", "VSYS", "VBAT",
          "VBAT_RAW", "VBAT_FUSED", "VBAT_PROT", "VUSB", "VIN"}


def power_rails(nets):
    # Global power symbols can accidentally join independent sheet-local nets.
    if any(net.get("scope", "/") != "/" or any(p.get("sheet", "/") != "/" for p in net["pins"])
           for net in nets):
        return []
    return sorted(n["name"] for n in nets if n["name"] in GROUND | SUPPLY or
                  re.fullmatch(r"(?:BEC_)?[+-]?[0-9]{1,2}(?:V[0-9]{0,2}|\.[0-9]{1,2}V)[AD]?", n["name"]))


def power_symbol(rail):
    ground = rail in GROUND
    alias = "PWR_" + rail
    points = ("(xy 0 0) (xy 0 -1.27) (xy 1.27 -1.27) (xy 0 -2.54) (xy -1.27 -1.27) (xy 0 -1.27)"
              if ground else "(xy 0 0) (xy 0 2.54) (xy -0.762 1.778) (xy 0 2.54) (xy 0.762 1.778)")
    font = "(font (size 1.27 1.27))"
    return f'''(symbol "{alias}" (power) (pin_numbers hide) (pin_names (offset 0) hide)
  (in_bom no) (on_board no)
  (property "Reference" "#PWR" (at 0 0 0) (effects {font} hide))
  (property "Value" "{rail}" (at 0 {-4.445 if ground else 4.445} 0) (effects {font}))
  (symbol "{alias}_0_1" (polyline (pts {points}) (stroke (width 0) (type default)) (fill (type none))))
  (symbol "{alias}_1_1" (pin power_in line (at 0 0 {270 if ground else 90}) (length 0)
    (name "{rail}" (effects {font})) (number "1" (effects {font})))))'''


def copy_imports(root, folder, parts):
    # Copy only referenced project-local imports, keeping KIPRJMOD paths portable.
    table = root / "fp-lib-table"
    wanted = {part["source_footprint"] for part in parts.values() if part["source_footprint"].startswith("DSH_")}
    if not wanted or not table.is_file():
        return
    entries = []
    for lib in forms(read_form(inside(root, table), "fp_lib_table"), "lib"):
        nickname = field(lib, "name")
        ids = [key for key in wanted if key.startswith(nickname + ":")]
        if not ids:
            continue
        uri = field(lib, "uri")
        if not uri.startswith(PROJECT + "/"):
            continue
        entries.append(emit(lib))
        directory = inside(root, uri[len(PROJECT) + 1:])
        for key in ids:
            path = inside(root, directory / (key.split(":", 1)[1] + ".kicad_mod"))
            check(path.parent == directory, f"Invalid footprint path: {key}")
            files = [path]
            for model in forms(read_form(path, "footprint"), "model"):
                ref = name(model)
                if ref.startswith(PROJECT + "/models/3d/") and ref.lower().endswith((".step", ".stp")):
                    step = inside(root, ref[len(PROJECT) + 1:])
                    check(step.parent == root / "models/3d", f"Invalid STEP path: {ref}")
                    if step.is_file():
                        files.append(step)
            for source in files:
                target = folder / source.relative_to(root)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(source.read_bytes())
    if entries:
        (folder / "fp-lib-table").write_text("(fp_lib_table (version 7) " + " ".join(entries) + ")\n", encoding="utf-8")


def prepare(project, out, bom, netlist, summary):
    root = project.resolve(strict=True)
    dest = inside(root, out)
    check(not dest.exists() and not (root / out).is_symlink(), f"Choose a new output directory: {dest}")
    data = json.loads(inside(root, netlist).read_text(encoding="utf-8-sig"))
    check(isinstance(data, dict) and isinstance(data.get("nets"), list), "Expected a netlist with nets[]")
    parts = components(inside(root, bom), data)
    library, version = symbols(root, {p["symbol"] for p in parts.values()})
    aliases = {key: f"Part_{i:03d}" for i, key in enumerate(sorted(library), 1)}
    for part in parts.values():
        key = part["symbol"]
        bind_pins(part, library[key])
        numbers = [name(prop[1:]) for prop in forms(library[key], "property")
                   if name(prop).lower() == "huaqiu_pn"]
        if numbers:
            pn = numbers[0]
            check(len(numbers) == 1 and pn and part["huaqiu_pn"] in ("", pn),
                  f"{part['ref']}: conflicting huaqiu_pn in symbol and design")
            part["huaqiu_pn"] = pn
        part.setdefault("source_symbol", key)
        part["symbol"] = "TaskParts:" + aliases[key]
    check_connections(data, parts)
    data["format"] = "fixed-board-schematic-v1.0"
    data.setdefault("task_id", root.name)
    data["components"] = list(parts.values())
    definitions = "\n".join(portable_symbol(library[key], alias) for key, alias in aliases.items())
    rails = power_rails(data["nets"])
    if rails:
        definitions += "\n" + "\n".join(map(power_symbol, rails))
    table = ('(sym_lib_table (version 7) (lib (name "TaskParts") (type "KiCad") '
             f'(uri "{PROJECT}/task_symbols.kicad_sym") (options "") (descr "")))\n')
    counts = (f"{len(parts)} 个位号，{len(library)} 种器件符号，{len(rails)} 种辅助电源符号，{len(data['nets'])} 个网络，"
              f"{len(data['no_connect'])} 个显式 NC，{len(data['unconnected_pins'])} 个普通悬空脚。")
    groups = {}
    for part in parts.values():
        if part.get("module"):
            groups.setdefault(part["module"], []).append(part["ref"])
    brief = [
        f"# {data['task_id']} 原理图绘制", summary, counts,
        "辅助电源符号 TaskParts:PWR_<原网名> 可用于 " + "、".join(rails) + "。连接点在原点，位号用 #PWR，排除 BOM 和 PCB。" if rails else "",
        *(f"- {group} — {', '.join(refs)}" for group, refs in groups.items()),
        "按 bom.csv 和 target_netlist.json 绘制可编辑原理图。symbol 对应随包库，source_symbol 记录原工程映射。",
        "保持单元、物理端点、网络隔离、NC、悬空及装配状态。局部关键支路优先直连，跨区信号便于追踪。",
        "在副本中绘制，回读比较网表、器件及状态，复看整页和关键局部。保留已有器件标识、封装映射及配套 STEP。",
    ]
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        folder = Path(tmp) / "snapshot"
        folder.mkdir()
        copy_imports(root, folder, parts)
        with (folder / "bom.csv").open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(parts.values())
        files = {
            "README.md": "\n\n".join(s for s in brief if s) + "\n",
            "target_netlist.json": json.dumps(data, ensure_ascii=False, indent=2) + "\n",
            "task_symbols.kicad_sym": f'(kicad_symbol_lib (version {version}) (generator "dsh")\n{definitions}\n)\n',
            "sym-lib-table": table,
        }
        for filename, text in files.items():
            (folder / filename).write_text(text, encoding="utf-8")
        check(not dest.exists(), f"Output exists: {dest}")
        folder.rename(dest)
    return dest, counts


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if not stream.isatty():
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=Path.cwd())
    parser.add_argument("--bom", default="docs/bom.csv")
    parser.add_argument("--netlist", default="docs/netlist.json")
    parser.add_argument("--out", default=".inputs/schematic")
    parser.add_argument("--summary", default="", help="Brief circuit description and layout priorities")
    try:
        dest, counts = prepare(**vars(parser.parse_args()))
        print(dest, counts)
    except (OSError, csv.Error, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        parser.error(str(exc))
