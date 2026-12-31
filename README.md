# herdr-quick-preview

A native GPUI **Markdown & Image** quick-preview mod for the [Herdr](https://herdr.dev) desktop app (`herdr-app` + `herdr-core`).

![Quick Preview](preview.png)

## Features

- **All common files in one lightweight mod**:
  - **Markdown**: `.md`, `.markdown` (native rendering, collapsible Outline, Preview/Source toggle, relative links)
  - **Images**: `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg` (full-color, aspect-fitted, resolution display)
  - **HTML**: `.html`, `.htm` (in-app via `terminal-browser` + ephemeral mesh HTTP server)
  - **Configs & Code**: `.yaml`, `.yml`, `.toml`, `.json`, `.ini`, `.conf`, `.py`, `.sh`, `.bash`, `.zsh`, `.sql`, `.rs`, `.js`, `.jsx`, `.ts`, `.tsx` (fenced code view with `Raw` toggle, 200 KB cap)
  - **Logs & Text**: `.log`, `.txt`, `.csv`, `.tsv`, `.jsonl`, `.out`, `.err` (fast plain-text view; files over 200 KB automatically `tail -n 500` for logs/JSONL or `head -c 200KB` for CSV/text so huge training logs open instantly)
- **Local & Remote `hc` machines**:
  - Markdown: reads via `readTextFile(..., { on: machine })`.
  - Images: streams raw bytes over `hc exec --on <machine>` (no base64 / `ARG_MAX` limits).
  - HTML: opens in-app via [terminal-browser](https://github.com/zenbu-labs/terminal-browser) in a new Herdr tab; for remote machines, starts an ephemeral Python HTTP server bound to the host's mesh/private IP (`Tailscale`/`EasyTier`/LAN) whose lifetime is tied to the tab (auto-terminates on close) and records the URL in `~/.config/herdr-app/data/tb-urls/<id>.url` for one-click **Open in Browser ↗** from pane headers.
- **Wrapped-path recovery**: reconstructs long file paths split across lines in narrow terminal panes using `terminalRows()`.
- **Flexible viewing flow**:
  - `Cmd + Click` (macOS) / `Ctrl + Click` (Linux/Windows) opens Markdown/images in a fast floating dialog (`Esc` to close).
  - Click **`New Tab`** to keep it full-width in its own tab, or **`Split →`** to dock it beside your terminal.
  - When a split preview pane is already open in the current tab, subsequent clicks reuse it in place.
  - Markdown supports a collapsible **Outline** sidebar (H1–H4 headings with click-to-jump navigation), **Preview / Source** toggle, and clickable relative `.md`/image links.

## Install

Copy `mods/quick-preview/` into `~/.config/herdr-app/mods/quick-preview/` and add `"link_handlers": ["quick-preview"]` to your personal layout JSON (or ask your coding agent in Herdr to install `https://github.com/pennymax/herdr-quick-preview`).

Then verify:

```sh
herdr-app check ~/.config/herdr-app/mods/quick-preview
```

See [RECIPE.md](RECIPE.md) for the full agent-buildable specification.

## License

MIT
