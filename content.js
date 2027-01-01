// Content script for Chrome Snapshot extension
// Handles area selection overlay and screenshot UI

// Prevent class redeclaration
if (typeof window.ChromeSnapshotUI === "undefined") {
  class ChromeSnapshotUI {
    constructor() {
      this.isActive = false;
      this.isSelecting = false;
      this.selection = null;
      this.tool = null;
      this.palette = null;
      this.annotations = [];

      // Copy may need to wait for the initial history save to return an id.
      this.clipIdPromise = null;

      // DOM elements
      this.overlay = null;
      this.selectionRect = null;
      this.guides = { vertical: null, horizontal: null };
      this.coordsDisplay = null;
      this.instructions = null;
      this.screenshotUI = null;
      this.canvas = null;
      this.ctx = null;
      this.image = null;
      this.textInput = null;

      // Mouse tracking
      this.startX = 0;
      this.startY = 0;
      this.currentX = 0;
      this.currentY = 0;

      // Stable bound ref so the document-level listener can be removed on
      // cleanup — without it, each selection session leaks another listener.
      this.onDocumentMouseMove = this.handleDocumentMouseMove.bind(this);

      this.init();
    }

    init() {
      // Listen for messages from background script
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.type === "START_SELECTION") {
          this.startSelection();
          sendResponse({ success: true });
        } else if (message.type === "OPEN_CLIP") {
          this.openClip(message.dataUrl, message.clipId);
          sendResponse({ success: true });
        }
        return true; // Keep message channel open
      });

      // Window + capture runs before the page's own shortcut handlers, so an
      // undo in the editor does not also undo work in the page behind it.
      window.addEventListener("keydown", (e) => {
        if (!this.isActive || e.isComposing) return;
        // The label field handles its own keys, including its text undo.
        if (this.textInput && e.target === this.textInput) return;
        if (e.key === "Escape") {
          this.cleanup();
        } else if (
          this.screenshotUI && (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === "z" && !e.shiftKey
        ) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.undo();
        }
      }, true);
    }

    startSelection() {
      if (this.isActive) return;

      this.isActive = true;
      this.createOverlay();
      this.attachEventListeners();
    }

    // Reopen a history clip full-size in the editor UI (from the side panel).
    // Skips the selection overlay and the auto-copy/auto-save that follow a
    // fresh capture — the clip is already in history.
    openClip(dataUrl, clipId) {
      if (this.isActive) this.cleanup();

      this.isActive = true;
      this.showScreenshotUI(dataUrl, { fromHistory: true });
      this.clipIdPromise = Promise.resolve(clipId);
    }

    createOverlay() {
      // Create main overlay
      this.overlay = document.createElement("div");
      this.overlay.className = "chrome-snapshot-overlay";

      // Create selection rectangle
      this.selectionRect = document.createElement("div");
      this.selectionRect.className = "chrome-snapshot-selection";
      this.selectionRect.style.display = "none";

      // Create guides
      this.guides.vertical = document.createElement("div");
      this.guides.vertical.className = "chrome-snapshot-guide vertical";
      this.guides.vertical.style.display = "none";

      this.guides.horizontal = document.createElement("div");
      this.guides.horizontal.className = "chrome-snapshot-guide horizontal";
      this.guides.horizontal.style.display = "none";

      // Create coordinates display
      this.coordsDisplay = document.createElement("div");
      this.coordsDisplay.className = "chrome-snapshot-coords";
      this.coordsDisplay.style.display = "none";

      // Create instructions
      this.instructions = document.createElement("div");
      this.instructions.className = "chrome-snapshot-instructions";
      this.instructions.textContent =
        "Click and drag to select an area for screenshot. Press ESC to cancel.";

      // Append elements
      this.overlay.appendChild(this.selectionRect);
      this.overlay.appendChild(this.guides.vertical);
      this.overlay.appendChild(this.guides.horizontal);
      this.overlay.appendChild(this.coordsDisplay);
      this.overlay.appendChild(this.instructions);

      document.body.appendChild(this.overlay);
    }

    attachEventListeners() {
      this.overlay.addEventListener(
        "mousedown",
        this.handleMouseDown.bind(this),
      );
      this.overlay.addEventListener(
        "mousemove",
        this.handleMouseMove.bind(this),
      );
      this.overlay.addEventListener("mouseup", this.handleMouseUp.bind(this));
      document.addEventListener("mousemove", this.onDocumentMouseMove);
    }

    handleMouseDown(e) {
      this.isSelecting = true;
      this.startX = e.clientX;
      this.startY = e.clientY;
      this.currentX = e.clientX;
      this.currentY = e.clientY;

      this.selectionRect.style.display = "block";
      this.updateSelection();

      e.preventDefault();
    }

    handleMouseMove(e) {
      if (!this.isSelecting) return;

      this.currentX = e.clientX;
      this.currentY = e.clientY;
      this.updateSelection();

      e.preventDefault();
    }

    handleDocumentMouseMove(e) {
      if (this.isSelecting) return;

      // Update guides
      this.guides.vertical.style.left = e.clientX + "px";
      this.guides.vertical.style.display = "block";

      this.guides.horizontal.style.top = e.clientY + "px";
      this.guides.horizontal.style.display = "block";

      // Update coordinates
      this.coordsDisplay.textContent = `${e.clientX}, ${e.clientY}`;
      this.coordsDisplay.style.left = e.clientX + 10 + "px";
      this.coordsDisplay.style.top = e.clientY - 30 + "px";
      this.coordsDisplay.style.display = "block";
    }

    handleMouseUp(e) {
      if (!this.isSelecting) return;

      this.isSelecting = false;

      const width = Math.abs(this.currentX - this.startX);
      const height = Math.abs(this.currentY - this.startY);

      if (width < 10 || height < 10) {
        this.selectionRect.style.display = "none";
        return;
      }

      this.selection = {
        x: Math.min(this.startX, this.currentX),
        y: Math.min(this.startY, this.currentY),
        width: width,
        height: height,
        devicePixelRatio: window.devicePixelRatio,
      };

      this.captureScreenshot();
    }

    updateSelection() {
      const left = Math.min(this.startX, this.currentX);
      const top = Math.min(this.startY, this.currentY);
      const width = Math.abs(this.currentX - this.startX);
      const height = Math.abs(this.currentY - this.startY);

      this.selectionRect.style.left = left + "px";
      this.selectionRect.style.top = top + "px";
      this.selectionRect.style.width = width + "px";
      this.selectionRect.style.height = height + "px";
    }

    async captureScreenshot() {
      // Hide the overlay so it doesn't appear in the captured image
      this.overlay.style.display = "none";

      try {
        // Wait a frame for the browser to repaint without the overlay
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

        const response = await chrome.runtime.sendMessage({
          type: "CAPTURE_SCREENSHOT",
        });

        if (response.success) {
          // Crop the image to the selected area
          const croppedImageData = await this.cropImage(
            response.imageData,
            this.selection,
          );
          this.showScreenshotUI(croppedImageData);
        } else {
          throw new Error(response.error);
        }
      } catch (error) {
        console.error("Screenshot capture failed:", error);
        this.cleanup();
      }
    }

    // Crop image to selected area
    cropImage(dataUrl, selection) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = selection.width;
            canvas.height = selection.height;
            const ctx = canvas.getContext("2d");

            // Calculate device pixel ratio for high DPI displays
            const devicePixelRatio = selection.devicePixelRatio || 1;

            // Crop the image
            ctx.drawImage(
              img,
              selection.x * devicePixelRatio,
              selection.y * devicePixelRatio,
              selection.width * devicePixelRatio,
              selection.height * devicePixelRatio,
              0,
              0,
              selection.width,
              selection.height,
            );

            // Convert to data URL
            const croppedDataUrl = canvas.toDataURL("image/png");
            resolve(croppedDataUrl);
          } catch (error) {
            reject(new Error(`Image cropping failed: ${error.message}`));
          }
        };

        img.onerror = () => reject(new Error("Failed to load captured image"));
        img.src = dataUrl;
      });
    }

    showScreenshotUI(imageData, { fromHistory = false } = {}) {
      // Remove selection overlay
      if (this.overlay) {
        this.overlay.remove();
        document.removeEventListener("mousemove", this.onDocumentMouseMove);
      }

      // Create screenshot UI
      this.screenshotUI = document.createElement("div");
      this.screenshotUI.className = "chrome-snapshot-ui";

      // Create preview container
      const preview = document.createElement("div");
      preview.className = "chrome-snapshot-preview";

      // Create canvas for editing
      this.canvas = document.createElement("canvas");
      this.canvas.className = "chrome-snapshot-canvas";
      this.ctx = this.canvas.getContext("2d");

      // Keep the original pixels for drag previews and undo.
      const img = new Image();
      this.image = img;
      img.onload = () => {
        if (this.image !== img) return;
        this.canvas.width = img.width;
        this.canvas.height = img.height;
        this.ctx.drawImage(img, 0, 0);
        this.attachCanvasListeners();

        // Raw capture is now on the canvas: copy it to the clipboard and save
        // it to history immediately. Editing + Copy can overwrite later.
        // Clips reopened from history are already saved — skip both.
        if (!fromHistory) this.clipIdPromise = this.afterCapture(imageData);
      };
      img.src = imageData;

      preview.appendChild(this.canvas);
      this.screenshotUI.appendChild(preview);
      this.screenshotUI.appendChild(this.createToolbar());

      document.body.appendChild(this.screenshotUI);
    }

    // Build an icon button. `icon` is inline SVG markup; `title` doubles as the
    // tooltip and accessible label since the buttons are icon-only.
    makeIconButton(icon, title, onClick, extraClass = "") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chrome-snapshot-btn" + (extraClass ? " " + extraClass : "");
      btn.title = title;
      btn.setAttribute("aria-label", title);
      btn.innerHTML = icon;
      btn.onclick = onClick;
      return btn;
    }

    createPalette(colors) {
      const row = document.createElement("div");
      row.className = "chrome-snapshot-swatches";
      row.hidden = true;
      const palette = { row, color: Object.values(colors)[0] };
      for (const [name, color] of Object.entries(colors)) {
        const swatch = document.createElement("button");
        swatch.type = "button";
        swatch.className = "chrome-snapshot-swatch";
        swatch.style.backgroundColor = color;
        swatch.title = name;
        swatch.setAttribute("aria-label", name);
        swatch.setAttribute("aria-pressed", palette.color === color);
        swatch.onclick = () => {
          palette.color = color;
          for (const item of row.children) {
            item.setAttribute("aria-pressed", item === swatch);
          }
        };
        row.appendChild(swatch);
      }
      return palette;
    }

    createToolbar() {
      const toolbar = document.createElement("div");
      toolbar.className = "chrome-snapshot-toolbar";

      const highlights = this.createPalette({
        Yellow: "#FEF08A", Pink: "#FBCFE8", Green: "#BBF7D0",
        Blue: "#BFDBFE", Orange: "#FED7AA", Purple: "#DDD6FE",
      });
      const ink = this.createPalette({
        Red: "#DC2626", Orange: "#EA580C", Green: "#059669",
        Blue: "#2563EB", Purple: "#9333EA", Black: "#171717",
      });
      const tools = ["Highlight", "Arrow", "Box", "Text"].map((name) => {
        const tool = name.toLowerCase();
        const btn = this.makeIconButton(ChromeSnapshotUI.ICONS[tool], name, () => {
          this.tool = this.tool === tool ? null : tool;
          this.palette = this.tool === "highlight" ? highlights : ink;
          highlights.row.hidden = this.tool !== "highlight";
          ink.row.hidden = !this.tool || this.tool === "highlight";
          this.canvas.style.cursor = this.tool ? "crosshair" : "default";
          if (this.tool === "text") this.canvas.style.cursor = "text";
          for (const button of tools) {
            button.setAttribute("aria-pressed", button === btn && this.tool !== null);
          }
        });
        btn.setAttribute("aria-pressed", "false");
        return btn;
      });

      this.undoBtn = this.makeIconButton(
        ChromeSnapshotUI.ICONS.undo,
        "Undo",
        () => this.undo(),
      );
      this.undoBtn.disabled = true;

      // Separators
      const sep1 = document.createElement("div");
      sep1.className = "chrome-snapshot-separator";
      const sep2 = document.createElement("div");
      sep2.className = "chrome-snapshot-separator";

      // Save
      const saveBtn = this.makeIconButton(
        ChromeSnapshotUI.ICONS.save,
        "Save PNG",
        () => this.saveImage(),
        "primary",
      );

      // Copy
      const copyBtn = this.makeIconButton(
        ChromeSnapshotUI.ICONS.copy,
        "Copy to clipboard",
        () => this.copyToClipboard(),
      );

      // Close
      const closeBtn = this.makeIconButton(
        ChromeSnapshotUI.ICONS.close,
        "Close",
        () => this.cleanup(),
        "close-btn",
      );

      toolbar.append(
        ...tools, highlights.row, ink.row, sep1,
        this.undoBtn, saveBtn, copyBtn, sep2, closeBtn,
      );

      return toolbar;
    }

    attachCanvasListeners() {
      const canvas = this.canvas;
      let drag = null;

      // Keep marks in image pixels, including the display scale at creation.
      const point = (e) => {
        const rect = canvas.getBoundingClientRect();
        const scale = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        return {
          x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scale)),
          y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY)),
          scale,
        };
      };

      canvas.addEventListener("pointerdown", (e) => {
        if (!this.tool || e.button !== 0 || !e.isPrimary || drag) return;
        e.preventDefault();
        this.textInput?.blur();
        const mark = { tool: this.tool, color: this.palette.color, ...point(e) };
        if (this.tool === "text") {
          this.startText(mark);
          return;
        }

        drag = { ...mark, pointerId: e.pointerId };
        canvas.setPointerCapture(e.pointerId);
      });

      const updateDrag = (e) => {
        if (drag?.pointerId !== e.pointerId) return;
        const end = point(e);
        const dx = end.x - drag.x;
        const dy = end.y - drag.y;
        const size = drag.tool === "arrow"
          ? Math.hypot(dx, dy)
          : Math.min(Math.abs(dx), Math.abs(dy));
        const mark = size > 2 * drag.scale ? { ...drag, dx, dy } : null;
        if (e.type === "pointerup") {
          drag = null;
          if (mark) this.annotations.push(mark);
          this.render();
        } else {
          this.render(mark);
        }
      };
      canvas.addEventListener("pointermove", updateDrag);
      canvas.addEventListener("pointerup", updateDrag);
      canvas.addEventListener("lostpointercapture", (e) => {
        if (drag?.pointerId !== e.pointerId) return;
        drag = null;
        this.render();
      });
    }

    startText(mark) {
      const { canvas, ctx } = this;
      const { x, y, scale, color } = mark;
      const baseSize = Math.min(20 * scale, canvas.height / 1.4);
      // A textarea wraps long labels. It is laid out in image pixels and scaled
      // down with a transform, so its line breaks do not depend on the zoom.
      const input = document.createElement("textarea");
      this.textInput = input;
      input.className = "chrome-snapshot-text";
      input.setAttribute("aria-label", "Annotation text");
      input.placeholder = "Type here";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.style.color = color;
      input.style.padding = `0 ${4 * scale}px`;
      input.style.borderRadius = `${3 * scale}px`;
      input.style.outlineWidth = `${2 * scale}px`;
      let label = null;

      // Grow with the text, slide left to stay in frame, then wrap. Shrink the
      // font only when the wrapped lines are taller than the image.
      const fit = () => {
        const zoom = canvas.getBoundingClientRect().width / canvas.width;
        let size = baseSize;
        let width, lines;
        for (;;) {
          const font = `bold ${size}px Arial, sans-serif`;
          ctx.font = font;
          const textWidth = ctx.measureText(input.value || input.placeholder).width;
          width = Math.min(canvas.width, textWidth + 10 * scale);
          input.style.font = font;
          input.style.lineHeight = size * 1.4 + "px";
          input.style.width = width + "px";
          lines = this.wrapLines(input);
          label = { font, size, lines };
          if (lines.length * size * 1.4 <= canvas.height || size < 1) break;
          size *= 0.9;
        }
        const height = lines.length * size * 1.4;
        mark.x = Math.min(x, canvas.width - width);
        label.y = Math.max(0, Math.min(y, canvas.height - height));
        input.style.height = height + "px";
        input.style.left = mark.x * zoom + "px";
        input.style.top = label.y * zoom + "px";
        input.style.transform = `scale(${zoom})`;
      };
      canvas.parentElement.appendChild(input);
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(canvas);
      input.addEventListener("input", () => {
        // A label has no manual line breaks. Pasted ones become spaces.
        if (input.value.includes("\n")) {
          const { selectionStart, selectionEnd } = input;
          input.value = input.value.replace(/\n/g, " ");
          input.setSelectionRange(selectionStart, selectionEnd);
        }
        fit();
      });
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault();
        if (e.key === "Escape") input.value = "";
        input.blur();
      });
      input.addEventListener("blur", () => {
        observer.disconnect();
        this.textInput = null;
        input.remove();
        if (!input.value.trim()) return;
        this.annotations.push({ ...mark, ...label, text: input.value });
        this.render();
      });
      input.focus({ preventScroll: true });
    }

    // Split the field's text where the browser wraps it, so the canvas draws
    // the same lines. Measures a hidden copy with the same layout.
    wrapLines(input) {
      const mirror = document.createElement("div");
      mirror.className = input.className;
      mirror.style.cssText = input.style.cssText;
      mirror.style.height = "auto";
      mirror.style.transform = "none";
      mirror.style.left = mirror.style.top = "0";
      mirror.style.visibility = "hidden";
      mirror.textContent = input.value;
      // Outside the preview, so the copy cannot make the preview scroll.
      this.screenshotUI.appendChild(mirror);

      const text = mirror.firstChild;
      const range = document.createRange();
      const lines = [""];
      let offset = 0;
      let lineTop = null;
      for (const char of input.value) {
        range.setStart(text, offset);
        offset += char.length;
        range.setEnd(text, offset);
        const rect = range.getClientRects()[0];
        if (rect) {
          if (lineTop !== null && rect.top - lineTop > rect.height / 2) lines.push("");
          lineTop = rect.top;
        }
        lines[lines.length - 1] += char;
      }
      mirror.remove();
      return lines;
    }

    undo() {
      if (!this.annotations.length) return;
      this.annotations.pop();
      this.render();
    }

    render(preview) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.ctx.drawImage(this.image, 0, 0);
      for (const mark of this.annotations) this.drawAnnotation(mark);
      if (preview) this.drawAnnotation(preview);
      this.undoBtn.disabled = !this.annotations.length;
    }

    drawAnnotation({ tool, color, x, y, scale, dx, dy, lines, font, size }) {
      const ctx = this.ctx;
      ctx.save();
      ctx.lineWidth = 3 * scale;
      ctx.lineJoin = "round";
      ctx.strokeStyle = ctx.fillStyle = color;
      if (tool === "highlight") {
        ctx.fillStyle = color + "80";
        ctx.fillRect(x, y, dx, dy);
      } else if (tool === "box") {
        ctx.strokeRect(x, y, dx, dy);
      } else if (tool === "arrow") {
        const length = Math.hypot(dx, dy);
        const head = Math.min(16 * scale, length * 0.55);
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(dy, dx));
        ctx.fillRect(0, -1.5 * scale, length - head + scale, 3 * scale);
        ctx.beginPath();
        ctx.moveTo(length, 0);
        ctx.lineTo(length - head, -head * 0.45);
        ctx.lineTo(length - head, head * 0.45);
        ctx.fill();
      } else if (tool === "text") {
        ctx.font = font;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.strokeStyle = "#FFFFFF";
        // 3 * scale at the normal 20 * scale size; thinner for shrunk text.
        ctx.lineWidth = 0.15 * size;
        const draw = (method) => lines.forEach((line, i) => {
          ctx[method](line, x + 4 * scale, y + size * 1.4 * (i + 0.5));
        });
        draw("strokeText");
        draw("fillText");
      }
      ctx.restore();
    }

    pngBlob() {
      return new Promise((resolve) => this.canvas.toBlob(resolve, "image/png"));
    }

    async saveImage() {
      const canvas = this.canvas;
      try {
        const blob = await this.pngBlob();

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `screenshot-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        if (this.canvas === canvas) this.cleanup();
      } catch (error) {
        console.error("Failed to save image:", error);
      }
    }

    // Snapshot once. Edits or closing the editor during a clipboard write
    // must not change which PNG or history entry gets updated.
    async copyToClipboard(original = null) {
      const canvas = this.canvas;
      const clipIdPromise = original ? null : this.clipIdPromise;
      try {
        const blob = await this.pngBlob();
        const dataUrl = original ?? await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });

        // navigator.clipboard only exists in secure contexts (HTTPS or
        // localhost). Plain-HTTP LAN pages (e.g. http://seed.lan) don't expose
        // it, so fall back to the legacy execCommand path, which has no
        // secure-context gate.
        let copied = false;
        if (navigator.clipboard && navigator.clipboard.write) {
          try {
            await navigator.clipboard.write([
              new ClipboardItem({ "image/png": blob }),
            ]);
            copied = true;
          } catch (err) {
            copied = await this.copyViaExecCommand(dataUrl);
          }
        } else {
          copied = await this.copyViaExecCommand(dataUrl);
        }

        if (!copied) throw new Error("clipboard write unavailable");

        // Keep the history entry in sync with what's on the clipboard, so an
        // annotated copy replaces the raw capture rather than duplicating it.
        const id = await clipIdPromise;
        if (id != null) {
          chrome.runtime
            .sendMessage({ type: "UPDATE_CLIP", id, dataUrl })
            .catch(() => {});
        }

        if (!original && this.canvas === canvas) this.showToast("Copied to clipboard");
        return true;
      } catch (error) {
        console.error("Failed to copy to clipboard:", error);
        if (!original && this.canvas === canvas) this.showToast("Copy failed", true);
        return false;
      }
    }

    // Legacy clipboard path for insecure contexts (plain-HTTP pages) where
    // navigator.clipboard is undefined. Selects an offscreen <img> bearing the
    // canvas data and copies it via execCommand, which has no HTTPS gate.
    copyViaExecCommand(dataUrl) {
      return new Promise((resolve) => {
        const holder = document.createElement("div");
        holder.contentEditable = "true";
        holder.style.position = "fixed";
        holder.style.left = "-99999px";
        holder.style.top = "0";
        holder.style.opacity = "0";

        const img = document.createElement("img");
        img.onload = () => {
          try {
            holder.appendChild(img);
            document.body.appendChild(holder);

            const range = document.createRange();
            range.selectNode(img);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);

            const ok = document.execCommand("copy");
            sel.removeAllRanges();
            holder.remove();
            resolve(ok);
          } catch (err) {
            holder.remove();
            resolve(false);
          }
        };
        img.onerror = () => {
          holder.remove();
          resolve(false);
        };
        img.src = dataUrl;
      });
    }

    // Runs once the raw capture is on the canvas: auto-copy + save to history.
    async afterCapture(dataUrl) {
      const canvas = this.canvas;
      const copied = await this.copyToClipboard(dataUrl);

      try {
        const resp = await chrome.runtime.sendMessage({
          type: "SAVE_CLIP",
          dataUrl,
          host: location.hostname,
          url: location.href,
          w: canvas.width,
          h: canvas.height,
        });
        if (this.canvas === canvas) {
          this.showToast(
            copied ? "Copied · saved to clips" : "Saved to clips (copy blocked)",
          );
        }
        return resp?.id;
      } catch (error) {
        console.error("Failed to save clip to history:", error);
      }
    }

    showToast(text, isError = false) {
      const toast = document.createElement("div");
      toast.className = "chrome-snapshot-toast" + (isError ? " error" : "");
      toast.textContent = text;
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 1500);
    }

    cleanup() {
      this.isActive = false;
      this.isSelecting = false;
      this.tool = null;
      this.palette = null;
      this.clipIdPromise = null;
      this.annotations = [];
      this.image = null;
      this.undoBtn = null;
      if (this.textInput) {
        this.textInput.value = "";
        this.textInput.blur();
      }

      document.removeEventListener("mousemove", this.onDocumentMouseMove);

      if (this.overlay) {
        this.overlay.remove();
        this.overlay = null;
      }

      if (this.screenshotUI) {
        this.screenshotUI.remove();
        this.screenshotUI = null;
        this.canvas = null;
        this.ctx = null;
      }

      // Notify background script
      chrome.runtime.sendMessage({ type: "SCREENSHOT_CANCELLED" });
    }
  }

  // Inline SVG toolbar icons (stroke-based, inherit currentColor) — matches
  // the minimal icon set used in the side-panel gallery.
  ChromeSnapshotUI.ICONS = {
    highlight:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>',
    arrow:
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20 20 4M7 4h13v13"/></svg>',
    box:
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="1"/></svg>',
    text:
      '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7V4h16v3M12 4v16m-4 0h8"/></svg>',
    undo:
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 14-6-6 6-6M3 8h11a7 7 0 0 1 0 14h-3"/></svg>',
    save:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    copy:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  };

  // Close the class definition guard
  window.ChromeSnapshotUI = ChromeSnapshotUI;
}

// Initialize the UI when content script loads
if (typeof window.chromeSnapshotUI === "undefined") {
  window.chromeSnapshotUI = new ChromeSnapshotUI();
}
