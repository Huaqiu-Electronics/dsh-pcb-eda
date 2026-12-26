"""Run selected kicad-happy circuit rules against KiCad's emitted XML graph."""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET


HAPPY = Path(__file__).resolve().parent / "vendor/kicad-happy/skills/kicad/scripts"
sys.path.insert(0, str(HAPPY))

from kicad_core.classify import classify_component  # noqa: E402
from kicad_types import build_analysis_context  # noqa: E402
from signal_detectors import detect_shorted_two_pin_components  # noqa: E402
from validation_detectors import validate_i2c_bus  # noqa: E402


RULES = {"SP-001": detect_shorted_two_pin_components, "PR-001": validate_i2c_bus}
MAX_NETLIST_BYTES = 24 * 1024 * 1024


def required_attr(element, attr):
    value = element.get(attr)
    if not value:
        raise ValueError(f"{element.tag} is missing {attr}")
    return value


def read_nets(nets_node):
    nets = {}
    pins_by_ref = defaultdict(dict)
    pin_nets = {}
    for net in nets_node.findall("net"):
        name = required_attr(net, "name")
        if name in nets:
            raise ValueError(f"Duplicate net name: {name}")
        pins = []
        for node in net.findall("node"):
            ref = required_attr(node, "ref")
            number = required_attr(node, "pin")
            key = (ref, number)
            if key in pin_nets:
                if pin_nets[key] != name:
                    raise ValueError(f"Pin {ref}.{number} appears on more than one net")
                continue
            pin_nets[key] = name
            pin_name = node.get("pinfunction", "")
            pin_type = node.get("pintype", "")
            pins.append(dict(component=ref, pin_number=number, pin_name=pin_name, pin_type=pin_type))
            pins_by_ref[ref][number] = dict(number=number, name=pin_name, type=pin_type)
        nets[name] = {"name": name, "pins": pins}
    return nets, pins_by_ref


def read_lib_symbols(root):
    symbols = {}
    for part in root.findall("./libparts/libpart"):
        library = part.get("lib", "")
        prefix = f"{library}:" if library else ""
        name = required_attr(part, "part")
        pins = [dict(number=required_attr(p, "num"), name=p.get("name", ""), type=p.get("type", ""))
                for p in part.findall("./pins/pin")]
        symbol = {"value": name, "pins": pins}
        symbols[prefix + name] = symbol
        for alias in part.findall("./aliases/alias"):
            if alias.text:
                symbols.setdefault(prefix + alias.text, symbol)
    return symbols


def read_components(components_node, lib_symbols, pins_by_ref):
    components = []
    references = set()
    for part in components_node.findall("comp"):
        ref = required_attr(part, "ref")
        if ref in references:
            raise ValueError(f"Duplicate component reference: {ref}")
        references.add(ref)
        props = {p.get("name", "").casefold(): p.get("value", "") for p in part.findall("property")}
        if "dnp" in props and props["dnp"].strip().casefold() not in {"false", "no", "0"}:
            continue
        fields = {f.get("name", ""): f.text or "" for f in part.findall("./fields/field")}
        source = part.find("libsource")
        lib_id = ":".join(filter(None, (source.get("lib"), source.get("part")))) if source is not None else ""
        value = part.findtext("value", "")
        footprint = part.findtext("footprint", "")
        pins = dict(pins_by_ref.get(ref, {}))
        lib_pins = lib_symbols.get(lib_id, {}).get("pins", [])
        for pin in lib_pins:
            # XML node names may include an import suffix such as SCL_5. Library pin names are the symbol labels.
            pins[pin["number"]] = pin
        kind = classify_component(ref, lib_id, value, footprint=footprint, pins=list(pins.values()))
        if kind in {"resistor", "capacitor", "inductor", "ferrite_bead", "diode"} and len(pins) > 2:
            # A multi-pin passive with only two connected nodes must not enter SP-001.
            if len(pins_by_ref.get(ref, {})) == 2:
                kind = "unknown"
        components.append(dict(reference=ref, value=value, type=kind, lib_id=lib_id, footprint=footprint,
                               pins=list(pins.values()), properties=fields))
    return components, len(references) - len(components)


def analyze(path, rules):
    with path.open("rb") as stream:
        raw = stream.read(MAX_NETLIST_BYTES + 1)
    if len(raw) > MAX_NETLIST_BYTES:
        raise ValueError("Netlist exceeds 24 MiB")
    root = ET.fromstring(raw)
    components_node = root.find("components")
    nets_node = root.find("nets")
    if root.tag != "export" or components_node is None or nets_node is None:
        raise ValueError("Expected a native KiCad XML netlist with components and nets")
    nets, pins_by_ref = read_nets(nets_node)
    lib_symbols = read_lib_symbols(root)
    components, skipped_dnp = read_components(components_node, lib_symbols, pins_by_ref)
    context = build_analysis_context(components, nets, lib_symbols, source="kicad-cli")
    findings = []
    by_rule = {}
    for rule in rules:
        detected = RULES[rule](context)
        by_rule[rule] = len(detected)
        findings.extend(detected)
    return {
        "netlistSha256": hashlib.sha256(raw).hexdigest(),
        "rules": rules,
        "summary": {
            "components": len(components), "excludedDnpComponents": skipped_dnp, "nets": len(nets),
            "findings": len(findings), "byRule": by_rule,
            "bySeverity": dict(Counter(finding["severity"] for finding in findings)),
        },
        "findings": findings,
        "diagnostics": context.diagnostics,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("netlist", type=Path)
    parser.add_argument("--rule", choices=RULES, action="append", help="Repeat to select multiple rules")
    args = parser.parse_args()
    rules = list(dict.fromkeys(args.rule or RULES))
    try:
        report = analyze(args.netlist, rules)
        print(json.dumps(report, ensure_ascii=False))
    except (OSError, ValueError, ET.ParseError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
