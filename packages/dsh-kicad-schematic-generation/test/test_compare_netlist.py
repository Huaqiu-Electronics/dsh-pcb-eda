"""Exercise the standalone comparator against small KiCad XML exports."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "skills/kicad-schematic-generation/scripts/compare_netlist.py"


class CompareTest(unittest.TestCase):
    def setUp(self):
        self.target = {
            "nets": [{"name": "CC1", "pins": [["/", "R1", "01"], {"ref": "J1", "pin": "A5"}]},
                     {"name": "OUT", "pins": [["/", "R1", "2"]]}],
            "nc": [["/", "J1", "A8"]],
        }
        self.xml = ('<export><nets><net name="/OUT"><node ref="R1" pin="2"/></net>'
                    '<net name="unconnected-(J1-PadA8)"><node ref="J1" pin="A8"/></net>'
                    '<net name="/CC1"><node ref="J1" pin="A5"/><node ref="R1" pin="01"/></net>'
                    '</nets></export>')

    def compare(self, xml, code, message):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "target.json").write_text(json.dumps(self.target), encoding="utf-8")
            (root / "actual.xml").write_text(xml, encoding="utf-8")
            result = subprocess.run([sys.executable, "-I", SCRIPT, "target.json", "actual.xml"],
                                    cwd=root, capture_output=True, encoding="utf-8")
            self.assertEqual(result.returncode, code, result.stderr + result.stdout)
            self.assertIn(message, result.stdout + result.stderr)

    def test_pin_order_root_prefix_and_nc(self):
        self.compare(self.xml, 0, "3/3 matched")
        self.compare(self.xml.replace("01", "1"), 1, "R1.01")
        self.compare(self.xml.replace("A8", "B8"), 1, "J1.A8")

    def test_names_independent_of_connections(self):
        auto = self.xml.replace("/CC1", "Net-(J1-CC1)")
        self.compare(auto, 1, "auto: CC1 -> Net-(J1-CC1)")
        self.compare(self.xml.replace("/OUT", "/NEW"), 1, "name: OUT -> NEW")
        self.target["nets"][0]["name"] = "Net-(R1-Pad01)"
        self.compare(auto, 0, "Name differences: 0")

    def test_split_and_short(self):
        self.compare(self.xml.replace('<node ref="R1" pin="01"/>',
                                      '</net><net name="X"><node ref="R1" pin="01"/>'), 1, "target CC1")
        self.compare(self.xml.replace('</net><net name="/CC1">', ''), 1, "target CC1")

    def test_incomplete_or_ambiguous_data(self):
        self.compare("<export>", 2, "error:")
        self.compare(self.xml.replace('pin="A8"', 'pin="A5"'), 2, "Repeated pin")
        refs = '<components><comp ref="J1"/><comp ref="J1"/></components>'
        self.compare(self.xml.replace("<nets>", refs + "<nets>"), 2, "Repeated component")
        self.compare(self.xml.replace("/OUT", "CC1"), 2, "repeated net name")
        self.target["pending"] = ["U1"]
        self.compare(self.xml, 2, "pending")
        del self.target["pending"]
        self.target["nets"][0]["scope"] = "/sub/"
        self.compare(self.xml, 2, "root-sheet")
