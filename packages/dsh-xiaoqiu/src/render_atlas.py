"""Regenerate the transparent native sprite atlas after editing cat.js."""
import base64
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

src = Path(__file__).resolve().parent
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True, timeout=15000)
    page = browser.new_page()
    page.add_script_tag(content=(src / "cat.js").read_text("utf8").replace("export function", "function", 1))
    png = page.evaluate("""() => {
      const tile = document.createElement("canvas"), sheet = document.createElement("canvas");
      tile.width = tile.height = 160;
      sheet.width = 12 * 160; sheet.height = 15 * 160;
      const paint = createCatPainter(tile), g = sheet.getContext("2d");
      for (let row = 0; row < 15; row++) {
        const action = row < 9 ? "idle" : ["work","wait","pat","jump","drag","sleep"][row - 9];
        const angle = (row - 1) * Math.PI / 4;
        for (let frame = 0; frame < 12; frame++) {
          const period = action === "jump" ? Math.PI / 5 : 2 * Math.PI / 3.2;
          const t = row < 9 && frame === 11 ? 4.6 : frame * period / 12;
          paint(action, t, row > 0 && row < 9 ? Math.cos(angle) : 0, row > 0 && row < 9 ? Math.sin(angle) : 0, false);
          g.drawImage(tile, frame * 160, row * 160);
        }
      }
      return sheet.toDataURL("image/png").split(",")[1];
    }""")
    (src / "cat-atlas.png").write_bytes(base64.b64decode(png))
    browser.close()

# Use the same ears, face and kerchief as the desktop sprite at sidebar scale.
with Image.open(src / "cat-atlas.png") as atlas:
    atlas.crop((18, 11, 130, 123)).resize((56, 56), Image.Resampling.LANCZOS).save(src / "launcher.png")
