"""Compare a flat target netlist (JSON) with a KiCad XML export, without writing files."""
import argparse
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def endpoint(p):
    if isinstance(p, list):
        sheet, ref, pin = p
    else:
        sheet, ref, pin = p.get("sheet", "/"), p["ref"], p["pin"]
    if sheet != "/" or not all(isinstance(s, str) and s.strip() for s in (ref, pin)):
        raise ValueError(f"Expected a root-sheet reference and string pin: {p}")
    return ref, pin


def groups(rows):
    result, seen, names = {}, set(), set()
    for name, nodes in rows:
        if name is not None:
            name = name.removeprefix("/")
            if not name.strip() or name in names:
                raise ValueError(f"Missing or repeated net name: {name}")
            names.add(name)
        pins = set()
        for node in nodes:
            key = endpoint(node)
            if key in seen:
                raise ValueError(f"Repeated pin: {key[0]}.{key[1]}")
            pins.add(key)
            seen.add(key)
        if not pins:
            raise ValueError(f"Empty net: {name}")
        result[frozenset(pins)] = name
    if not result:
        raise ValueError("No pin groups to compare")
    return result


def target_rows(data):
    if data.get("pending"):
        raise ValueError("Resolve pending pins before comparing")
    for net in data["nets"]:
        if net.get("scope", "/") != "/" or not net["name"]:
            raise ValueError("Expected a named root-sheet net")
        yield net["name"], net["pins"]
    for key, alias in (("no_connect", "nc"), ("unconnected_pins", "open")):
        if key in data and alias in data:
            raise ValueError(f"Use only one of {key} and {alias}")
        for pin in data.get(key, data.get(alias, [])):
            yield None, [pin]


def compare(data, xml):
    if xml.tag != "export" or any(s.get("names") != "/" for s in xml.findall("components/comp/sheetpath")):
        raise ValueError("Expected a flat KiCad XML export")
    refs = [c.attrib["ref"] for c in xml.findall("components/comp")]
    if len(set(refs)) != len(refs):
        raise ValueError("Repeated component reference in XML")
    expected = groups(target_rows(data))
    actual = groups((n.attrib["name"], (p.attrib for p in n.findall("node"))) for n in xml.findall("nets/net"))
    differences = []
    for label, left, right in (("target", expected, actual), ("actual", actual, expected)):
        other_pins = {pin for group in right for pin in group}
        for pins, name in left.items():
            if pins not in right:
                # Show missing pins first, even on large supply rails.
                ordered = sorted(pins, key=lambda p: (p in other_pins, p))
                sample = ", ".join(f"{r}.{p}" for r, p in ordered[:6])
                differences.append(f"{label} {name or 'isolated'}: {sample}" + (" ..." if len(pins) > 6 else ""))
    names = []
    for pins, name in expected.items():
        if pins not in actual:
            continue
        other = actual[pins]
        if name is None and other.startswith("unconnected-("):
            continue
        if name == other or (len(pins) > 1 and name.startswith("Net-(") and other.startswith("Net-(")):
            continue
        kind = "auto" if other.startswith("Net-(") else "name"
        names.append(f"{kind}: {name or 'isolated'} -> {other}")
    matched = len(expected.keys() & actual.keys())
    print(f"Pin groups: {matched}/{len(expected)} matched, {len(actual)} exported. Name differences: {len(names)}.")
    if None in expected.values():
        print("NC markers and open-pin intent require schematic review.")
    for issues in (differences, names):
        for issue in issues[:6]:
            print(issue)
        if len(issues) > 6:
            print(f"... {len(issues) - 6} more")
    return int(bool(differences or names))


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if not stream.isatty():
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path)
    parser.add_argument("actual", type=Path)
    args = parser.parse_args()
    try:
        target = json.loads(args.target.read_text(encoding="utf-8-sig"))
        sys.exit(compare(target, ET.parse(args.actual).getroot()))
    except (OSError, ValueError, KeyError, TypeError, AttributeError, ET.ParseError) as exc:
        parser.error(str(exc))
