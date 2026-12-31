import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, TextView, ScrollHandle } from "gpui-base";
import { props, theme, exec, readTextFile, closeOverlay, run, checking, appHome, home, shared, panes } from "herdr";

const MAX_TEXT_BYTES = 200 * 1024;
const TAIL_EXTS = new Set(["log", "jsonl", "out", "err"]);
const CODE_LANG = {
  yml: "yaml", yaml: "yaml", toml: "toml", json: "json", ini: "ini", conf: "ini",
  py: "python", sh: "bash", bash: "bash", zsh: "bash", sql: "sql",
  rs: "rust", js: "javascript", jsx: "jsx", ts: "typescript", tsx: "tsx",
};

function extOf(path) {
  const m = (path ?? "").match(/\.([a-zA-Z0-9]+)$/);
  return m ? m[1].toLowerCase() : "png";
}

function fileNameOf(path) {
  const parts = (path ?? "").split("/");
  return parts[parts.length - 1] || path || "";
}

function dirOf(path) {
  const idx = (path ?? "").lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "/";
}

function expandLocal(path) {
  if (!path) return path;
  return path.startsWith("~/") ? `${home()}/${path.slice(2)}` : path;
}

function cleanHeadingTitle(raw) {
  return (raw ?? "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .trim();
}

function parseMarkdownSections(text) {
  const lines = (text ?? "").split(/\r?\n/);
  const sections = [];
  const headings = [];
  let buf = [];
  let inFence = false;
  let fenceChar = "";

  const flush = () => {
    if (!buf.length) return;
    sections.push(buf.join("\n"));
    buf = [];
  };

  for (const line of lines) {
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      const ch = fence[1][0];
      if (!inFence) { inFence = true; fenceChar = ch; }
      else if (ch === fenceChar) { inFence = false; fenceChar = ""; }
      buf.push(line);
      continue;
    }
    if (!inFence) {
      const hm = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
      if (hm) {
        flush();
        const sectionIndex = sections.length;
        headings.push({
          level: hm[1].length,
          title: cleanHeadingTitle(hm[2]),
          sectionIndex,
        });
        buf.push(line);
        continue;
      }
    }
    buf.push(line);
  }
  flush();
  if (!sections.length && text) sections.push(text);
  return { sections, headings };
}

export default class QuickPreview extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.path = p.path ?? "";
    this.machine = p.machine ?? null;
    this.kind = p.kind ?? "markdown";
    this.tabId = p.tab ?? null;
    this.sourcePane = p.sourcePane ?? null;
    this.lastTargetSeq = this.tabId ? ((shared("quick-preview.target") ?? {})[this.tabId]?.seq ?? 0) : 0;
    this.mode = "preview"; // "preview" | "source" (for markdown)
    this.showOutline = true;
    this.activeHeading = -1;
    this.sections = [];
    this.headings = [];
    this.mdScroll = ScrollHandle.new();
    this.loading = true;
    this.error = null;
    this.text = "";
    this.truncNote = null;
    this.imageRelPath = null;
    this.imgDim = null;
    this.viewSize = { width: 880, height: 600 };
    this.copied = false;
    this.seq = 0;

    if (checking() || !this.path) {
      this.loading = false;
      return;
    }
    this.load(cx);
  }

  load(cx) {
    const runId = ++this.seq;
    this.loading = true;
    this.error = null;
    this.truncNote = null;
    this.imageRelPath = null;
    this.imgDim = null;
    cx.notify();

    if (this.kind === "markdown") {
      this.loadMarkdown(runId, cx);
    } else if (this.kind === "code" || this.kind === "text") {
      this.loadTextOrCode(runId, cx);
    } else {
      this.loadImage(runId, cx);
    }
  }

  loadTextOrCode(runId, cx) {
    const ext = extOf(this.path);
    const isTail = TAIL_EXTS.has(ext);
    const targetPath = this.machine ? this.path : expandLocal(this.path);
    cx.spawn(async (cx) => {
      try {
        // Bounded read on local or remote host: avoid loading huge logs/CSVs into memory
        const script = [
          'p="$1"; case "$p" in "~/"*) p="$HOME/${p#~/}";; esac',
          '[ -f "$p" ] || { echo "File not found: $p" >&2; exit 1; }',
          'sz=$(wc -c < "$p" | tr -d " ")',
          `if [ "$sz" -gt ${MAX_TEXT_BYTES} ]; then`,
          isTail
            ? '  printf "__QP_NOTE__:tail 500 lines\\n"; tail -n 500 "$p"'
            : `  printf "__QP_NOTE__:first 200KB\\n"; head -c ${MAX_TEXT_BYTES} "$p"`,
          'else',
          '  cat "$p"',
          'fi',
        ].join("\n");
        const opts = this.machine ? { on: this.machine, timeout: 10000 } : { timeout: 10000 };
        const res = await exec("sh", ["-c", script, "_", targetPath], opts);
        if (this.seq !== runId) return;
        if (res.code !== 0) {
          this.error = (res.stderr ?? "").trim() || `Cannot read ${this.path}`;
        } else {
          let out = res.stdout ?? "";
          if (out.startsWith("__QP_NOTE__:")) {
            const nl = out.indexOf("\n");
            this.truncNote = nl >= 0 ? out.slice(12, nl).trim() : null;
            out = nl >= 0 ? out.slice(nl + 1) : "";
          }
          this.text = out;
        }
      } catch (e) {
        if (this.seq !== runId) return;
        this.error = String(e?.message ?? e ?? "Failed to read file");
      } finally {
        if (this.seq === runId) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  loadMarkdown(runId, cx) {
    const targetPath = this.machine ? this.path : expandLocal(this.path);
    cx.spawn(async (cx) => {
      try {
        let resolved = targetPath;
        if (this.machine && targetPath.startsWith("~/")) {
          const r = await exec("sh", ["-c", `printf '%s' "$HOME/${targetPath.slice(2).replace(/"/g, '\\"')}"`], { on: this.machine, timeout: 5000 });
          if (r.code === 0 && r.stdout.trim()) resolved = r.stdout.trim();
        }
        const content = await readTextFile(resolved, this.machine ? { on: this.machine } : undefined);
        if (this.seq !== runId) return;
        if (content === null) {
          this.error = `File not found: ${this.path}`;
        } else {
          this.text = content;
          const parsed = parseMarkdownSections(content);
          this.sections = parsed.sections;
          this.headings = parsed.headings;
          this.activeHeading = parsed.headings.length ? parsed.headings[0].sectionIndex : -1;
        }
      } catch (e) {
        if (this.seq !== runId) return;
        this.error = String(e?.message ?? e ?? "Failed to read file");
      } finally {
        if (this.seq === runId) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  loadImage(runId, cx) {
    const ext = extOf(this.path);
    const cacheDir = `${appHome()}/backgrounds/quick-preview`;
    const fileName = `img-${Date.now()}-${runId}.${ext}`;
    const absDest = `${cacheDir}/${fileName}`;
    const relDest = `backgrounds/quick-preview/${fileName}`;

    cx.spawn(async (cx) => {
      try {
        // Ensure cache dir exists & keep at most 15 cached images
        await exec("sh", ["-c", `mkdir -p "$1" && ls -1t "$1" 2>/dev/null | tail -n +16 | while read -r f; do rm -f "$1/$f"; done`, "_", cacheDir], { timeout: 5000 });

        if (!this.machine) {
          const src = expandLocal(this.path);
          const cp = await exec("cp", [src, absDest], { timeout: 8000 });
          if (cp.code !== 0) throw new Error(cp.stderr.trim() || `Cannot read ${src}`);
        } else {
          // Stream raw binary via hc exec directly to local cache file (no base64 / ARG_MAX limit)
          const fetchCmd = `hc exec --on "$1" -- sh -c 'p="$1"; case "$p" in "~/"*) p="$HOME/\${p#~/}";; esac; [ -f "$p" ] || { echo "File not found: $p" >&2; exit 1; }; cat "$p"' _ "$2" > "$3"`;
          const r = await exec("sh", ["-c", fetchCmd, "_", this.machine, this.path, absDest], { timeout: 15000 });
          if (r.code !== 0) {
            throw new Error(r.stderr.trim() || `Cannot read remote image: ${this.path}`);
          }
        }

        let dim = null;
        try {
          const sips = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", absDest], { timeout: 3000 });
          if (sips.code === 0) {
            const mw = sips.stdout.match(/pixelWidth:\s*(\d+)/);
            const mh = sips.stdout.match(/pixelHeight:\s*(\d+)/);
            if (mw && mh) dim = { w: parseInt(mw[1], 10), h: parseInt(mh[1], 10) };
          }
        } catch {}
        if (!dim) {
          // Cross-platform fallback (Linux/etc.): read PNG/GIF/JPEG/WebP dimensions via python3 stdlib
          try {
            const py = [
              "import sys, struct",
              "data = open(sys.argv[1], 'rb').read(65536)",
              "if data[:8] == b'\\x89PNG\\r\\n\\x1a\\n' and len(data) >= 24:",
              "  w, h = struct.unpack('>II', data[16:24]); print(w, h)",
              "elif data[:6] in (b'GIF87a', b'GIF89a') and len(data) >= 10:",
              "  w, h = struct.unpack('<HH', data[6:10]); print(w, h)",
              "elif data[:2] == b'\\xff\\xd8':",
              "  i = 2",
              "  while i + 9 < len(data):",
              "    if data[i] != 0xff: break",
              "    m = data[i+1]; i += 2",
              "    if m in (0xc0, 0xc1, 0xc2):",
              "      h, w = struct.unpack('>HH', data[i+3:i+7]); print(w, h); break",
              "    ln = struct.unpack('>H', data[i:i+2])[0]; i += ln",
            ].join("\n");
            const r = await exec("python3", ["-c", py, absDest], { timeout: 3000 });
            if (r.code === 0) {
              const parts = r.stdout.trim().split(/\s+/);
              if (parts.length === 2) {
                const w = parseInt(parts[0], 10), h = parseInt(parts[1], 10);
                if (w > 0 && h > 0) dim = { w, h };
              }
            }
          } catch {}
        }

        if (this.seq !== runId) return;
        this.imgDim = dim;
        this.imageRelPath = relDest;
      } catch (e) {
        if (this.seq !== runId) return;
        this.error = String(e?.message ?? e ?? "Failed to load image");
      } finally {
        if (this.seq === runId) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  openLinkedPath(url, cx) {
    if (!url) return;
    if (/^https?:\/\//i.test(url)) {
      exec("sh", ["-c", '(command -v open >/dev/null && open "$1") || (command -v xdg-open >/dev/null && xdg-open "$1")', "_", url]);
      return;
    }
    // Relative markdown or image link inside the document
    let target = url.replace(/#.*$/, "");
    if (!target) return;
    if (!target.startsWith("/") && !target.startsWith("~/")) {
      const baseDir = dirOf(this.path);
      target = `${baseDir}/${target.replace(/^\.\//, "")}`;
    }
    if (/\.(md|markdown)$/i.test(target)) {
      this.path = target;
      this.kind = "markdown";
      this.load(cx);
    } else if (/\.(png|jpe?g|webp|gif|svg)$/i.test(target)) {
      this.path = target;
      this.kind = "image";
      this.load(cx);
    }
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const overlayId = p.overlay;
    const paneId = p.pane ?? panes().find((x) => x.mod === "quick-preview" && (!this.tabId || x.tab === this.tabId))?.pane ?? null;

    // Follow updated target when the user Cmd+Clicks another file in the same tab.
    // Defer load() with timer.after(0) so we never call cx.notify() synchronously inside render().
    if (this.tabId && !checking()) {
      const target = (shared("quick-preview.target") ?? {})[this.tabId];
      if (target && target.seq && target.seq !== this.lastTargetSeq) {
        this.lastTargetSeq = target.seq;
        this.path = target.path;
        this.machine = target.machine ?? null;
        this.kind = target.kind ?? "markdown";
        this.mode = "preview";
        this.loading = true;
        this.error = null;
        this.imageRelPath = null;
        this.imgDim = null;
        cx.timer.after(0, (cx) => this.load(cx));
      }
    }

    const isMd = this.kind === "markdown";
    const isCode = this.kind === "code";
    const isText = this.kind === "text";

    const btn = (id, label, onClick, active = false) => h_flex()
      .id(id)
      .h(24)
      .px(8)
      .items_center()
      .rounded(5)
      .text_size(11.5)
      .font_medium()
      .cursor_pointer()
      .bg(active ? t.accent + "24" : t.raised)
      .text_color(active ? t.accent : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(onClick)
      .child(label);

    const header = h_flex()
      .h(42)
      .flex_none()
      .px(14)
      .gap(8)
      .items_center()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .child(
        div()
          .flex_none()
          .px(6)
          .py(2)
          .rounded(4)
          .bg(t.accent + "20")
          .text_size(10.5)
          .font_semibold()
          .text_color(t.accent)
          .child(isMd ? "MD" : extOf(this.path).toUpperCase())
      )
      .when(Boolean(this.machine), (el) =>
        el.child(
          div()
            .flex_none()
            .px(6)
            .py(2)
            .rounded(4)
            .bg(t.raised)
            .text_size(11)
            .font_medium()
            .text_color(t.muted)
            .child(this.machine)
        )
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12.5)
          .font_medium()
          .text_color(t.foreground)
          .tooltip(this.path)
          .child(fileNameOf(this.path))
      )
      .when(Boolean(this.truncNote), (el) =>
        el.child(
          div()
            .flex_none()
            .px(6)
            .py(2)
            .rounded(4)
            .bg(t.working + "22")
            .text_size(10.5)
            .font_medium()
            .text_color(t.working)
            .child(this.truncNote)
        )
      )
      .when(isMd && this.mode === "preview" && this.headings.length >= 2, (el) =>
        el.child(
          btn(
            "qp-outline",
            "Outline",
            (_e, cx) => {
              this.showOutline = !this.showOutline;
              cx.notify();
            },
            this.showOutline
          )
        )
      )
      .when(isMd || isCode, (el) =>
        el.child(
          btn(
            "qp-mode",
            this.mode === "preview" ? (isCode ? "Raw" : "Source") : (isCode ? "Highlight" : "Preview"),
            (_e, cx) => {
              this.mode = this.mode === "preview" ? "source" : "preview";
              cx.notify();
            },
            this.mode === "source"
          )
        )
      )
      .when(!isMd && Boolean(this.imgDim), (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(t.dim)
            .child(`${this.imgDim.w}×${this.imgDim.h}`)
        )
      )
      .when(Boolean(overlayId), (el) =>
        el.child(
          btn("qp-tab", "New Tab", () => {
            closeOverlay(overlayId);
            run("tab.new", {
              name: fileNameOf(this.path),
              mod: "quick-preview",
              props: {
                path: this.path,
                machine: this.machine,
                kind: this.kind,
              },
            });
          })
        ).child(
          btn("qp-split", "Split →", () => {
            const targetPane = this.sourcePane;
            closeOverlay(overlayId);
            run("pane.split", {
              direction: "right",
              ...(targetPane ? { pane: targetPane } : {}),
              mod: "quick-preview",
              props: {
                path: this.path,
                machine: this.machine,
                kind: this.kind,
                tab: this.tabId,
              },
            });
          })
        )
      )
      .child(
        btn("qp-copy", this.copied ? "Copied" : "Copy path", (_e, cx) => {
          cx.write_to_clipboard(this.path);
          this.copied = true;
          cx.timer.after(1200, (cx) => {
            this.copied = false;
            cx.notify();
          });
          cx.notify();
        })
      )
      .child(btn("qp-reload", "Reload", (_e, cx) => this.load(cx)))
      .child(
        div()
          .id("qp-close")
          .p(4)
          .rounded(5)
          .cursor_pointer()
          .text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => {
            if (overlayId) closeOverlay(overlayId);
            else if (paneId) run("pane.close", { pane: paneId });
          })
          .child(svg("mods/pane/close.svg").size(14))
      );

    let body;
    if (this.loading) {
      body = h_flex().flex_1().items_center().justify_center().gap(8).text_size(13).text_color(t.muted)
        .child(svg("mods/workspace-chrome/spinner.svg").size(14).text_color(t.accent).spin(900))
        .child(this.machine ? `Loading from ${this.machine}…` : "Loading…");
    } else if (this.error) {
      body = v_flex().flex_1().items_center().justify_center().p(24).gap(8)
        .child(div().text_size(13).font_semibold().text_color(t.blocked).child("Preview failed"))
        .child(div().text_size(12).text_color(t.muted).child(this.error));
    } else if (isMd) {
      if (this.mode === "source") {
        body = v_flex().id("qp-src-scroll").flex_1().min_h(0).p(18).overflow_y_scrollbar().mode("hover")
          .child(div().text_size(12.5).text_color(t.foreground).child(this.text));
      } else {
        const minLevel = this.headings.length ? Math.min(...this.headings.map((h) => h.level)) : 1;
        const outlineRail = v_flex()
          .id("qp-outline-rail")
          .w(220)
          .flex_none()
          .h_full()
          .min_h(0)
          .bg(t.chrome)
          .border_r(1)
          .border_color(t.border)
          .p(10)
          .gap(2)
          .overflow_y_scrollbar()
          .mode("hover")
          .child(
            div()
              .px(8)
              .pb(6)
              .text_size(11)
              .font_semibold()
              .text_color(t.dim)
              .child("OUTLINE")
          )
          .children(
            this.headings.map((h, idx) => {
              const active = this.activeHeading === h.sectionIndex;
              const indent = 8 + Math.max(0, h.level - minLevel) * 12;
              return h_flex()
                .id(`qp-h-${idx}`)
                .pl(indent)
                .pr(8)
                .py(5)
                .rounded(5)
                .cursor_pointer()
                .when(active, (el) => el.bg(t.accent + "1f"))
                .hover((s) => s.bg(active ? t.accent + "28" : t.hover))
                .tooltip(h.title)
                .on_click((_e, cx) => {
                  this.activeHeading = h.sectionIndex;
                  this.mdScroll.scroll_to_item(h.sectionIndex);
                  cx.notify();
                })
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(h.level <= minLevel ? 12 : 11.5)
                    .when(h.level <= minLevel || active, (el) => el.font_medium())
                    .text_color(active ? t.accent : h.level <= minLevel ? t.foreground : t.muted)
                    .child(h.title)
                );
            })
          );

        const mdContent = v_flex()
          .id("qp-md-wrap")
          .flex_1()
          .min_w(0)
          .min_h(0)
          .p(20)
          .gap(10)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.mdScroll)
          .children(
            (this.sections.length ? this.sections : [this.text]).map((sec, i) =>
              div()
                .id(`qp-sec-wrap-${i}`)
                .flex_none()
                .child(
                  TextView.markdown(`qp-md-sec-${i}`, sec)
                    .selectable(true)
                    .raw_html(false)
                    .on_link_click((url, cx) => this.openLinkedPath(url, cx))
                )
            )
          );

        body = h_flex()
          .flex_1()
          .min_h(0)
          .when(this.showOutline && this.headings.length >= 2, (el) => el.child(outlineRail))
          .child(mdContent);
      }
    } else if (isCode) {
      if (this.mode === "source") {
        body = v_flex().id("qp-src-scroll").flex_1().min_h(0).p(18).overflow_y_scrollbar().mode("hover")
          .child(div().text_size(12.5).text_color(t.foreground).child(this.text));
      } else {
        const lang = CODE_LANG[extOf(this.path)] ?? "";
        const fence = this.text.includes("```") ? "~~~~" : "```";
        const fenced = `${fence}${lang}\n${this.text}\n${fence}`;
        body = v_flex().id("qp-code-wrap").flex_1().min_h(0).p(16).overflow_y_scrollbar().mode("hover")
          .child(TextView.markdown("qp-code-view", fenced).selectable(true).raw_html(false));
      }
    } else if (isText) {
      body = v_flex().id("qp-txt-scroll").flex_1().min_h(0).p(18).overflow_y_scrollbar().mode("hover")
        .child(div().text_size(12.5).text_color(t.foreground).child(this.text));
    } else if (this.imageRelPath) {
      const availW = Math.max(120, (this.viewSize?.width ?? 880) - 32);
      const availH = Math.max(120, (this.viewSize?.height ?? 600) - 32);
      let drawW = availW;
      let drawH = availH;
      if (this.imgDim && this.imgDim.w > 0 && this.imgDim.h > 0) {
        const scale = Math.min(1, availW / this.imgDim.w, availH / this.imgDim.h);
        drawW = Math.max(1, Math.round(this.imgDim.w * scale));
        drawH = Math.max(1, Math.round(this.imgDim.h * scale));
      }
      body = h_flex()
        .id("qp-img-wrap")
        .flex_1()
        .min_h(0)
        .p(16)
        .items_center()
        .justify_center()
        .bg(t.background)
        .on_size_change((size, cx) => {
          if (Math.abs(size.width - this.viewSize.width) > 2 || Math.abs(size.height - this.viewSize.height) > 2) {
            this.viewSize = size;
            cx.notify();
          }
        })
        .child(image(this.imageRelPath).w(drawW).h(drawH).rounded(6));
    } else {
      body = h_flex().flex_1().items_center().justify_center().text_color(t.dim).child("Nothing to preview");
    }

    return v_flex()
      .id("quick-preview-root")
      .size_full()
      .bg(t.background)
      .border_1()
      .border_color(t.border)
      .rounded(10)
      .overflow_hidden()
      .child(header)
      .child(body);
  }
}
