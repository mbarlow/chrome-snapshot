# Screenshot annotations

Extend the current editor for new captures and clips opened from history.
Keep Highlight and add Arrow, Box, and Text. Use the existing toolbar and
color swatches. Give lines and text stronger colors than highlights.

- Preview each drag. Draw an arrow toward the release point or a box with an empty center.
- Click to type a label. Enter or a click outside applies it. Escape discards it.
- A long label wraps to more lines. Its font shrinks only if the lines are taller than the image.
- Undo removes the last mark from the current editing session. Ctrl/Cmd+Z does not reach the page.
- Match the pointer to the image even when the preview scales down.
- Keep the initial automatic copy and history entry. Copy updates that entry.
  Save PNG downloads the edited image. Both outputs contain the marks at the original resolution.

## Checks in Chromium

`tests/annotations.py` runs checks 1 to 3. Checks 4 and 5 are manual.

1. Capture a region. Add a highlight, a reversed box, an arrow, and a label.
2. Cancel another label with Escape. Check that the other marks stay in place.
3. Click Copy and immediately undo a mark. Check that history matches the clipboard.
4. Reopen that clip and save a PNG. Compare its pixels and size with the copied image.
5. Open a pasted image in a narrow window. Check pointer alignment and a label near the bottom right.
