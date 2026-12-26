"""Exercise the shipped standalone helper without a host or KiCad installation."""
import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "skills/kicad-schematic-generation/scripts/prepare_inputs.py"


class InputTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "board"
        (self.root / "docs").mkdir(parents=True)
        self.dest = self.root / ".inputs/schematic"
        self.bom = self.root / "docs/bom.csv"
        self.bom.write_text(
            'Reference(s),Qty,Value,Symbol Library,DNP,exclude_from_bom\n'
            'R1 R2,2,"10k, 1%",A:R,False,False\n'
            'U1,1,Multi,B:R,true,true\n', encoding="utf-8-sig")
        self.data = {
            "components": [
                {"ref": "R1"}, {"ref": "R2"},
                {"ref": "U1", "placed_units": [{"unit": 1, "body_style": 1}, {"unit": 2, "body_style": 1}]},
            ],
            "nets": [
                {"name": "IN", "scope": "/", "pins": [["/", "R1", "01"], ["/", "U1", "01"]]},
                {"name": "SENSE", "pins": [{"ref": "R2", "pin": "2"}]},
                {"name": "OUT", "pins": [["/", "R1", "2"], ["/", "U1", "2"]]},
            ],
            "nc": [["/", "R2", "01"]], "open": [["/", "U1", "A1"]],
        }
        table = '(sym_lib_table (version 7)'
        for lib in ["A", "B"]:
            table += '(lib (name "%s")(type "KiCad")(uri "$%s/%s.kicad_sym"))' % (lib, "{KIPRJMOD}", lib)
            extra = '(symbol "R_2_1" (pin passive line (number "A1")))' if lib == "B" else ""
            (self.root / f"{lib}.kicad_sym").write_text(
                '(kicad_symbol_lib (version 20241209) (symbol "R" (property "Value" "R (same)")'
                '(symbol "R_0_1" (pin passive line (number "01")))'
                '(symbol "R_1_1" (pin passive line (number "2")))' + extra + '))', encoding="utf-8")
        (self.root / "sym-lib-table").write_text(table + ")", encoding="utf-8")

    def invoke(self, *args, error=None, project=None):
        (self.root / "docs/netlist.json").write_text(json.dumps(self.data), encoding="utf-8")
        result = subprocess.run([sys.executable, "-I", SCRIPT, "--project", project or self.root, *args],
                                capture_output=True)
        if error:
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(error.encode(), result.stderr)
        else:
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_huaqiu_snapshot(self):
        lib = self.root / "A.kicad_sym"
        lib.write_text(lib.read_text().replace('(symbol "R" ', '(symbol "R" (property "huaqiu_pn" "G123") '), encoding="utf-8")
        self.data["components"][0]["source_footprint"] = "DSH_G123:Demo"
        (self.root / "fp-lib-table").write_text(
            '(fp_lib_table (lib (name "DSH_G123") (uri "${KIPRJMOD}/libraries/demo.pretty")))', encoding="utf-8")
        fp = Path("libraries/demo.pretty/Demo.kicad_mod")
        step = Path("models/3d/HQ_G123.step")
        (self.root / fp).parent.mkdir(parents=True)
        (self.root / step).parent.mkdir(parents=True)
        (self.root / fp).write_text('(footprint "Demo" (model "${KIPRJMOD}/models/3d/HQ_G123.step"))', encoding="utf-8")
        (self.root / step).write_bytes(b"STEP\r\n")
        self.invoke()
        for path in [fp, step]:
            self.assertEqual((self.dest / path).read_bytes(), (self.root / path).read_bytes())
        self.assertTrue((self.dest / "fp-lib-table").exists())
        with (self.dest / "bom.csv").open(encoding="utf-8") as f:
            self.assertEqual(next(csv.DictReader(f))["huaqiu_pn"], "G123")
        self.assertEqual(json.loads((self.dest / "target_netlist.json").read_text(encoding="utf-8"))["components"][0]["huaqiu_pn"], "G123")

    def test_portable_inputs_and_repeat(self):
        original = self.bom.read_bytes()
        self.invoke("--summary", "USB to MCU")
        self.assertEqual({f.name for f in self.dest.iterdir()},
                         {"README.md", "bom.csv", "target_netlist.json", "task_symbols.kicad_sym", "sym-lib-table"})
        with (self.dest / "bom.csv").open(encoding="utf-8", newline="") as file:
            bom = list(csv.DictReader(file))
        self.assertEqual([part["ref"] for part in bom], ["R1", "R2", "U1"])
        self.assertEqual(bom[0]["value"], "10k, 1%")
        self.assertNotEqual(bom[0]["symbol"], bom[2]["symbol"])
        target = json.loads((self.dest / "target_netlist.json").read_text(encoding="utf-8"))
        u1 = target["components"][2]
        self.assertTrue(u1["dnp"] and u1["exclude_from_bom"])
        self.assertEqual(u1["physical_pins"], ["01", "2", "A1"])
        self.assertEqual(u1["source_symbol"], "B:R")
        self.assertEqual(target["no_connect"], [{"ref": "R2", "pin": "01", "sheet": "/"}])
        self.assertEqual(target["unconnected_pins"][0]["pin"], "A1")
        self.assertIn('"R (same)"', (self.dest / "task_symbols.kicad_sym").read_text())
        self.invoke(error="new output directory")
        self.assertEqual(self.bom.read_bytes(), original)
        self.assertIn("USB to MCU", (self.dest / "README.md").read_text(encoding="utf-8"))
        self.invoke("--bom", "bom.csv", "--netlist", "target_netlist.json", "--out", "copy", project=self.dest)
        self.assertEqual(json.loads((self.dest / "copy/target_netlist.json").read_text(encoding="utf-8")), target)

    def test_supply_symbols_keep_net_names_and_out_of_bom(self):
        for net, rail in zip(self.data["nets"], ["GND", "3V3", "+3V3"]):
            net["name"] = rail
        self.invoke()
        lib = (self.dest / "task_symbols.kicad_sym").read_text(encoding="utf-8")
        for rail in ["GND", "3V3", "+3V3"]:
            self.assertIn(f'(symbol "PWR_{rail}" (power)', lib)
            self.assertIn(f'(property "Value" "{rail}"', lib)
        self.assertEqual(lib.count("(pin power_in "), 3)
        self.assertNotIn("power_out", lib)
        self.assertNotIn("PWR_", (self.dest / "bom.csv").read_text(encoding="utf-8"))
        target = json.loads((self.dest / "target_netlist.json").read_text(encoding="utf-8"))
        self.assertEqual(len(target["components"]), 3)
        self.assertEqual([n["name"] for n in target["nets"]], ["GND", "3V3", "+3V3"])
        self.invoke("--bom", "bom.csv", "--netlist", "target_netlist.json", "--out", "copy", project=self.dest)
        self.assertEqual(lib, (self.dest / "copy/task_symbols.kicad_sym").read_text(encoding="utf-8"))

    def test_no_global_power_for_signals_or_sheet_local_nets(self):
        for net, signal in zip(self.data["nets"], ["VBUS_SENSE", "VCAP1", "5V_EN"]):
            net["name"] = signal
        self.invoke()
        self.assertNotIn("(power)", (self.dest / "task_symbols.kicad_sym").read_text(encoding="utf-8"))
        self.data["nets"][0].update(name="GND", scope="/child")
        self.data["nets"][1]["name"] = "GND"
        self.invoke("--out", "nested")
        self.assertNotIn("(power)", (self.root / "nested/task_symbols.kicad_sym").read_text(encoding="utf-8"))

    def test_unit_shorthand_is_normalized_without_changing_source(self):
        self.data["components"][0]["placed_units"] = [1]
        self.data["components"][2]["placed_units"] = [1, {"unit": 2, "body_style": 1}]
        self.invoke()
        target = json.loads((self.dest / "target_netlist.json").read_text(encoding="utf-8"))
        units = [{"unit": 1, "body_style": 1}, {"unit": 2, "body_style": 1}]
        self.assertEqual(target["components"][0]["placed_units"], units[:1])
        self.assertEqual(target["components"][2]["placed_units"], units)
        self.assertEqual(json.loads((self.root / "docs/netlist.json").read_text()), self.data)

    def test_invalid_units_are_not_coerced(self):
        for units in ([], [True], ["1"], [0], [1, 1], [3], [{"unit": 1, "body_style": False}]):
            with self.subTest(units=units):
                self.data["components"][2]["placed_units"] = units
                self.invoke(error="U1:")
                self.assertFalse(self.dest.exists())

    def test_reject_conflicts_before_writing(self):
        self.data["pending"] = ["U1"]
        self.invoke(error="pending")
        del self.data["pending"]
        self.data["open"] = []
        self.invoke(error="Unassigned pins")
        self.data["open"] = self.data["nc"]
        self.invoke(error="repeated pin")
        self.data["components"][0]["value"] = "47k"
        self.invoke(error="conflicting value")
        self.data["components"][0].pop("value")
        self.data["components"][2].pop("placed_units")
        self.invoke(error="specify placed_units")
        self.assertFalse(self.dest.exists())

    def test_assembly_dnp_and_missing_footprint_independence(self):
        self.bom.write_text("ref,value,symbol,Assembly\nR1,10k,A:R,DNP\nR2,10k,A:R,SMT\nU1,Multi,B:R,SMT\n")
        self.invoke()
        parts = json.loads((self.dest / "target_netlist.json").read_text(encoding="utf-8"))["components"]
        self.assertEqual([p["dnp"] for p in parts], [True, False, False])
        self.assertEqual(parts[0]["source_footprint"], "")

    def test_project_boundary(self):
        self.invoke("--out", "../other", error="Outside project")
        self.invoke("--netlist", "../other.json", error="Outside project")
        self.assertFalse(self.dest.exists())
