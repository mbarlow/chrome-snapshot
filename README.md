# Chrome Snapshot

A Chrome extension for capturing and annotating a selected area of a webpage.

<img width="1847" height="886" alt="image" src="https://github.com/user-attachments/assets/6e0593e2-dc06-4df3-91c6-78ec52283830" />


## Features

- Click and drag to select any area of a webpage
- Captures copy straight to the clipboard the moment you select
- Add highlights, arrows, boxes, and text in your choice of color
- Clip history in a side-panel gallery: copy or delete any past clip
- Search clips by metadata: tags, contents, legible text, origin
- Paste images from other apps (`Ctrl/Cmd+V`) into the gallery
- Save as PNG or copy to clipboard
- Right-click context menu integration
- Visual guides and coordinates during selection
- Per-clip JSON metadata: resolution, origin, palette swatch — plus optional on-device AI description via Gemini Nano

## Clip History

Every capture is copied to the clipboard and saved to a local history, stored
in IndexedDB (extension-private — never leaves the browser). Open it from the
extension popup's **Open Clip History** button; it slides out as a native Chrome
side panel. From there you can copy any clip back to the clipboard, delete
clips, clear the lot, or paste in images from other tools.

## Clip Metadata

Every clip carries a JSON metadata record. Open it with the `{ }` button on
any clip card — pretty-printed, syntax-colorized, one-click copy.

Two layers, strictly separated:

**Deterministic — always on.** Resolution, format, byte size, capture time,
origin host, source, and a dominant-color palette swatch. Pure canvas math.
No model, no network.

**AI — opt-in.** Flip "AI-inspect clips" in the side panel and each clip is
analyzed on-device by Chrome's built-in Gemini Nano: a factual description,
visible contents, legible text, search tags. Output is schema-constrained
JSON, not parsed prose. The model reports what is visible. It never guesses.

Requirements for the AI layer: desktop Chrome 138+ with image input support
in the built-in model (`chrome://on-device-internals` shows model state). No
API keys. Nothing leaves the browser. Without it, the deterministic layer
still works and clips stay marked `pending`.

The schema is defined in one place: `metadata/schema.js`. It documents the
stored shape and doubles as the `responseConstraint` handed to the model.

Metadata makes the gallery searchable. The search box filters as you type —
space-separated terms AND together — against origin host and URL, source,
and once a clip is analyzed, its AI description, contents, text, and tags.

## Install

1. Download and unzip the latest release from the [releases page](https://github.com/mbarlow/chrome-snapshot/releases), or clone this repo
2. Open `chrome://extensions`
3. Enable Developer Mode
4. Click "Load unpacked" and select the unzipped directory

## Usage

Click the extension icon or use the keyboard shortcut to start a screenshot.
Drag to select an area. To edit an existing clip, click its image in Clip History.

Choose a tool and a color in the toolbar.

- **Highlight** and **Box** — Drag from one corner to the opposite corner.
- **Arrow** — Drag toward the point you want the arrow to indicate.
- **Text** — Click the image and type a label. A long label wraps to more lines. Press Enter or click outside to apply it. Press Esc to discard it.
- **Undo** — Remove the last mark from this session with the button or `Ctrl/Cmd+Z`.

**Copy** replaces the clipboard image and updates the same history clip.
**Save PNG** downloads the edited image. Both include the marks as part of the image.
Press Esc outside the text field to close the editor.

## Test

The browser test loads the unpacked extension in Chromium. It needs `uv`.

```sh
uv run --no-project --with playwright --with pillow python tests/annotations.py
```

Set `CHROMIUM` if the browser is not at `/usr/bin/chromium`.

## Keyboard Shortcut

`Ctrl+Shift+S` (`Cmd+Shift+S` on Mac)

## License

MIT
