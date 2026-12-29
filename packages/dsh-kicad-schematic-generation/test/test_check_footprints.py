import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "skills/kicad-schematic-generation/scripts/check_footprints.py"


class FootprintTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.table = self.root / "fp-lib-table"
        self.table.write_text('(fp_lib_table (lib (name "HQ") (uri "${KIPRJMOD}/HQ.pretty")))')
        self.model = self.root / "HQ.pretty" / "Chip.kicad_mod"
        self.model.parent.mkdir()
        self.model.write_text('(footprint "Chip" (pad "1") (pad "2") (pad "") (pad "2"))')
        self.symbols = ''.join(
            f'(symbol (property "Reference" "U1") (property "Value" "IC") '
            f'(unit {i}) (pin "{i}") (property "Footprint" "HQ:Chip"))' for i in [1, 2])
        self.symbols += '(symbol (property "Reference" "#PWR01"))'
        self.bom = "Reference,Footprint\nU1,HQ:Chip\n"

    def verify(self, code, text):
        sch = self.root / "board.kicad_sch"
        sch.write_text(f"(kicad_sch {self.symbols})")
        csv = self.root / "bom.csv"
        csv.write_text(self.bom)
        result = subprocess.run([sys.executable, "-B", SCRIPT, sch, csv], text=True, capture_output=True)
        self.assertEqual(result.returncode, code, result.stderr)
        self.assertIn(text, result.stdout)

    def test_multi_unit_and_virtual(self):
        self.verify(0, "passed: 1/1")

    def test_both_empty(self):
        self.symbols = self.symbols.replace("HQ:Chip", "")
        self.bom = self.bom.replace("HQ:Chip", "")
        self.verify(1, "U1 IC Missing Footprint")

    def test_library_and_file(self):
        self.model.unlink()
        self.verify(1, "Missing footprint file")
        self.table.unlink()
        self.verify(1, "Library missing")

    def test_pads_and_bom(self):
        self.bom = self.bom.replace("HQ:Chip", "HQ:Other")
        self.verify(1, "!= schematic")
        self.model.write_text('(footprint "Chip" (pad "1") (pad "3"))')
        self.verify(1, "pins only ['2'], pads only ['3']")

    def test_excluded_from_bom_still_needs_footprint(self):
        self.symbols += '(symbol (property "Reference" "TP1") (property "Value" "Test") (in_bom no))'
        self.verify(1, "TP1 Test Missing Footprint")
