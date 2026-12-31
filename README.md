# herdr-quick-preview

A native GPUI **Markdown & Image** quick-preview mod for the [Herdr](https://herdr.dev) desktop app (`herdr-app` + `herdr-core`).

![Quick Preview](preview.png)

## Features

- **Markdown & Images in one mod**: `.md`, `.markdown`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.svg`.
- **Local & Remote `hc` machines**: reads Markdown via `readTextFile(..., { on: machine })` and streams remote images over `hc exec --on <machine>` (no base64 / `ARG_MAX` limits).
- **Wrapped-path recovery**: reconstructs long file paths split across lines in narrow terminal panes using `terminalRows()`.
- **Flexible viewing flow**:
  - `Cmd + Click` (macOS) / `Ctrl + Click` (Linux/Windows) opens a fast floating dialog (`Esc` to close).
  - Click **`New Tab`** to keep it full-width in its own tab, or **`Split →`** to dock it beside your terminal.
  - When a split preview pane is already open in the current tab, subsequent clicks reuse it in place.
  - Markdown supports **Preview / Source** toggle and clickable relative `.md`/image links.

## Install

Copy `mods/quick-preview/` into `~/.config/herdr-app/mods/quick-preview/` and add `"link_handlers": ["quick-preview"]` to your personal layout JSON (or ask your coding agent in Herdr to install `https://github.com/pennymax/herdr-quick-preview`).

Then verify:

```sh
herdr-app check ~/.config/herdr-app/mods/quick-preview
```

See [RECIPE.md](RECIPE.md) for the full agent-buildable specification.

## License

MIT
