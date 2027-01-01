"""Browser test for the screenshot editor, with the unpacked extension loaded.

uv run --no-project --with playwright --with pillow python tests/annotations.py

CHROMIUM sets the browser binary (default /usr/bin/chromium).
"""

import base64
import functools
import io
import os
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CHROMIUM = os.environ.get("CHROMIUM", "/usr/bin/chromium")

# A white page that records the keys its own handlers see, like a web app with
# undo on document or window.
HOST_PAGE = """<!doctype html><meta charset="utf-8"><title>host</title>
<body style="margin:0;background:#fff">
<script>
window.seen = [];
const log = (where) => (e) => window.seen.push(where + " " + e.key);
window.addEventListener("keydown", log("window"));
document.addEventListener("keydown", log("document"));
document.addEventListener("keydown", log("document-capture"), true);
</script>"""

LONG_LABEL = "This label is much wider than the captured image. " * 3


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def png(data_url):
    raw = base64.b64decode(data_url.split(",", 1)[1])
    return Image.open(io.BytesIO(raw)).convert("RGB")


def changed(a, b):
    assert a.size == b.size, (a.size, b.size)
    return ImageChops.difference(a, b).getbbox()


class Editor:
    def __init__(self, page):
        self.page = page
        self.canvas = page.locator(".chrome-snapshot-canvas")

    def image(self):
        return png(self.canvas.evaluate("c => c.toDataURL()"))

    def screen(self, x, y):
        """Convert image pixels to viewport coordinates."""
        box = self.canvas.bounding_box()
        width = self.canvas.evaluate("c => c.width")
        zoom = box["width"] / width
        return box["x"] + x * zoom, box["y"] + y * zoom

    def tool(self, name):
        self.page.get_by_role("button", name=name, exact=True).click()

    def drag(self, start, end):
        self.page.mouse.move(*self.screen(*start))
        self.page.mouse.down()
        self.page.mouse.move(*self.screen(*end), steps=4)
        self.page.mouse.up()

    def click(self, x, y):
        self.page.mouse.click(*self.screen(x, y))


def run(context, extension, host_url):
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(host_url)
    context.grant_permissions(["clipboard-read", "clipboard-write"], origin=host_url.rstrip("/"))

    # Capture a region through the extension's own start path.
    page.bring_to_front()
    extension.evaluate("chrome.runtime.sendMessage({type: 'INITIATE_SCREENSHOT'})")
    page.locator(".chrome-snapshot-overlay").wait_for()
    page.mouse.move(20, 20)
    page.mouse.down()
    page.mouse.move(950, 520, steps=4)
    page.mouse.up()
    page.get_by_text("Copied · saved to clips").wait_for()

    editor = Editor(page)
    raw = editor.image()
    assert raw.size == (930, 500), raw.size
    zoom = editor.canvas.bounding_box()["width"] / raw.width
    assert zoom < 0.95, f"preview must scale down to test pointer mapping, zoom {zoom}"

    def history():
        return extension.evaluate(
            "import('/db.js').then(m => m.getAllClips()).then(c => c.map(x => x.dataUrl))"
        )

    def clipboard():
        return png(page.evaluate("""async () => {
            const [item] = await navigator.clipboard.read();
            const blob = await item.getType('image/png');
            return await new Promise((done) => {
              const reader = new FileReader();
              reader.onload = () => done(reader.result);
              reader.readAsDataURL(blob);
            });
        }"""))

    def mark(name, start, end, expected):
        """Draw a mark and check the image pixels that it changed."""
        before = editor.image()
        editor.tool(name)
        editor.drag(start, end)
        box = changed(before, editor.image())
        assert box and all(abs(got - want) <= 4 for got, want in zip(box, expected)), (name, box)

    mark("Highlight", (50, 50), (250, 100), (50, 50, 250, 100))
    mark("Box", (600, 200), (400, 120), (398, 118, 602, 202))  # reversed
    mark("Arrow", (100, 300), (300, 300), (100, 293, 300, 307))
    before_label = editor.image()
    editor.tool("Text")
    editor.click(100, 360)
    field = page.get_by_label("Annotation text")
    field.fill("Short label")
    field.press("Enter")
    left, top, right, bottom = changed(before_label, editor.image())
    assert 95 <= left <= 115 and 355 <= top <= 375 and bottom < 395, (left, top, right, bottom)
    assert page.locator(".chrome-snapshot-ui").count() == 1

    # Escape discards a label and leaves the editor and other marks alone.
    four_marks = editor.image()
    editor.click(500, 360)
    field.fill("discard me")
    field.press("Escape")
    assert page.locator(".chrome-snapshot-ui").count() == 1, "Escape in a label closed the editor"
    assert changed(four_marks, editor.image()) is None

    # Ctrl+Z inside the label field undoes typing, not a mark.
    editor.click(500, 360)
    field.press_sequentially("abc")
    field.press("Control+z")
    assert field.input_value() != "abc", "text undo did not reach the field"
    assert changed(four_marks, editor.image()) is None, "text undo removed a mark"
    field.press("Escape")

    # A label wider than the image wraps at normal size and shows as it will
    # be drawn.
    editor.click(700, 400)
    field.fill(LONG_LABEL)
    fits = field.evaluate(
        "f => f.scrollWidth <= f.clientWidth + 1 && f.scrollHeight <= f.clientHeight + 1"
    )
    assert fits, "the field hides part of a long label"
    box, canvas_box = field.bounding_box(), editor.canvas.bounding_box()
    shown = [
        (box["x"] - canvas_box["x"]) / zoom,
        (box["y"] - canvas_box["y"]) / zoom,
        (box["x"] + box["width"] - canvas_box["x"]) / zoom,
        (box["y"] + box["height"] - canvas_box["y"]) / zoom,
    ]
    field.press("Enter")
    drawn = changed(four_marks, editor.image())
    assert drawn[3] - drawn[1] > 40, f"long label is on one squeezed line: {drawn}"
    assert drawn[0] >= shown[0] - 2 and drawn[1] >= shown[1] - 2, (drawn, shown)
    assert drawn[2] <= shown[2] + 2 and drawn[3] <= shown[3] + 2, (drawn, shown)
    page.get_by_role("button", name="Undo").click()
    assert changed(four_marks, editor.image()) is None

    # A pasted newline becomes a space.
    editor.click(100, 430)
    field.fill("two\nlines")
    assert field.input_value() == "two lines", repr(field.input_value())
    field.press("Escape")

    # Copy, then undo at once: clipboard and history keep the copied image.
    assert len(history()) == 1
    copied = editor.image()
    page.evaluate("window.seen = []")
    page.get_by_role("button", name="Copy to clipboard").click()
    page.keyboard.press("Control+z")
    page.get_by_text("Copied to clipboard").wait_for()
    for _ in range(100):
        clips = history()
        if changed(raw, png(clips[0])):
            break
        page.wait_for_timeout(50)
    assert len(clips) == 1, "Copy added a history entry"
    assert changed(copied, png(clips[0])) is None, "history differs from the copied image"
    assert changed(png(clips[0]), clipboard()) is None, "history differs from the clipboard"
    assert changed(before_label, editor.image()) is None, "Ctrl+Z did not remove the label"

    def leaked():
        return [k for k in page.evaluate("window.seen") if k.split()[1].lower() == "z"]

    assert leaked() == [], f"undo reached the page: {leaked()}"

    # Redo shortcuts are not undo. Caps Lock gives "Z" without Shift.
    three_marks = editor.image()
    page.keyboard.press("Control+Shift+Z")
    assert changed(three_marks, editor.image()) is None, "Ctrl+Shift+Z removed a mark"
    page.evaluate("window.seen = []")
    page.keyboard.press("Control+Z")
    assert changed(three_marks, editor.image()) is not None, "Caps Lock Ctrl+Z did nothing"
    page.keyboard.press("Meta+z")
    page.keyboard.press("Control+z")
    assert changed(raw, editor.image()) is None, "undo did not restore the capture"
    page.keyboard.press("Control+z")  # nothing left, still not the page's undo
    assert leaked() == [], f"undo reached the page: {leaked()}"

    # Escape closes the editor, and the page gets its keys back.
    page.keyboard.press("Escape")
    page.locator(".chrome-snapshot-ui").wait_for(state="detached")
    page.evaluate("window.seen = []")
    page.keyboard.press("Control+z")
    assert len(leaked()) == 3, f"page lost Ctrl+Z after close: {leaked()}"
    assert not errors, errors


def main():
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "index.html").write_text(HOST_PAGE)
        handler = functools.partial(Quiet, directory=tmp)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            context = p.chromium.launch_persistent_context(
                str(Path(tmp) / "profile"),
                executable_path=CHROMIUM,
                viewport={"width": 1000, "height": 560},
                args=[f"--disable-extensions-except={ROOT}", f"--load-extension={ROOT}"],
                ignore_default_args=["--disable-extensions"],
            )
            worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
            extension = context.new_page()
            extension.goto(worker.url.rsplit("/", 1)[0] + "/popup/popup.html")
            try:
                run(context, extension, f"http://127.0.0.1:{server.server_port}/")
            finally:
                context.close()
                server.shutdown()
    print("ok")


if __name__ == "__main__":
    main()
