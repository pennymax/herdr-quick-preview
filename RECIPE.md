# Remote Quick Preview

Cmd-click (or Ctrl-click) any Markdown, HTML, or image file path in a Herdr terminal—on your local computer or on any remote `herdr-core` (`hc`) machine—to preview it natively inside the Herdr desktop app without leaving your terminal.

![Remote Quick Preview](preview.png)

## What you see

- **Header bar (42px height, `t.chrome` background, 1px bottom `t.border`)**:
  - Left side: a colored file-type pill (`MD`, `PNG`, `JPG`, `WEBP`, `GIF`, `SVG` in `t.accent` over `t.accent + "20"`), an optional remote machine badge (`t.raised` pill with `t.muted` text when viewing a file on a remote `hc` host), and the truncated file name (`12.5px`, `t.foreground`, tooltip shows the full path).
  - Right side:
    - For images: native pixel dimensions (`W×H`, `11px`, `t.dim`).
    - For Markdown: an **`Outline`** toggle button (shown when ≥ 2 headings exist) and a **`Source` / `Preview`** toggle button.
    - When opened as a floating dialog: **`New Tab`** and **`Split →`** buttons to promote the preview into a dedicated tab or right-hand split pane.
    - **`Copy path`**, **`Reload`**, and a close **`×`** button (`mods/pane/close.svg`).
- **Body (`flex_1`, `t.background`)**:
  - **Markdown preview**: padded scrollable `TextView.markdown` with selectable text, disabled raw HTML (`raw_html(false)`), and clickable links.
  - **Markdown source**: padded scrollable raw text view.
  - **Image preview**: centered `image()` element scaled proportionally to fit the available viewport while preserving aspect ratio (with 6px rounded corners).
  - **Loading / Error states**: centered spinner (`mods/workspace-chrome/spinner.svg`) with host indicator, or a `Preview failed` message in `t.blocked` with the underlying reason.

## How it behaves

- **Cmd/Ctrl-click a file path in any terminal**:
  - Matches `.md`, `.markdown`, `.html`, `.htm`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, and `.svg` (including paths with trailing `:line`, `:line:col`, or `#L...` suffixes).
  - For `.html` / `.htm`: opens a new local Herdr tab running `terminal-browser open <path|url>`. On remote `hc` machines, `open-remote-html.sh` resolves the machine's SSH target via `hc machine ls --json`, starts a foreground Python `SimpleHTTPRequestHandler` bound to the remote host's private/mesh IP on an ephemeral port (automatically killed when the tab closes), and records the live URL in `~/.config/herdr-app/data/tb-urls/<HC_TERMINAL_ID>.url` so a pane header can offer an `Open in Browser ↗` action.
  - If the clicked path was wrapped across multiple terminal lines in a narrow pane, `link.js` reads the surrounding terminal rows via `terminalRows()` and reconstructs the complete unbroken path.
  - If the current tab does not already have a `quick-preview` split pane, opens a `960×700` floating dialog (`Esc` closes it).
  - If the current tab already has a `quick-preview` split pane open on the right, updates that existing pane in place via `shared("quick-preview.target")` instead of creating additional splits.
- **Promoting from dialog**:
  - **`New Tab`** closes the dialog and opens the file in a full-width tab named after the file (`tab.new`).
  - **`Split →`** closes the dialog and opens the file in a right-hand split pane beside the source terminal (`pane.split`).
- **In-document navigation**:
  - Clicking a relative `.md` or image link inside a rendered Markdown document navigates directly to that file on the same machine.
  - Clicking an `http://` or `https://` link opens it in the system browser (`open` on macOS, `xdg-open` on Linux).
- **Closing**:
  - Clicking `×` calls `closeOverlay()` when shown as a dialog, or finds its own pane via `panes()` and calls `pane.close` when shown as a split pane or tab.

## Built from

- **Mod folder**: `mods/quick-preview/`
  - `mod.json`: `"place": "none"` and a single `link_handlers` file regex rule matching Markdown and image extensions.
  - `link.js`: exports `handleLink(click)` using `run`, `panes`, `shared`, `setShared`, `terminalRows`, and `openOverlay` from `"herdr"`.
  - `main.js`: default-exports `QuickPreview extends View` using `View`, `div`, `svg`, `image` from `"gpui-kit"`, `h_flex`, `v_flex`, `TextView` from `"gpui-base"`, and `props`, `theme`, `exec`, `readTextFile`, `closeOverlay`, `run`, `checking`, `appHome`, `home`, `shared`, `panes` from `"herdr"`.
- **Layout integration**: add `"link_handlers": ["quick-preview"]` to the root of your personal layout JSON (Herdr also auto-registers it on first load).
- **External programs invoked**:
  - `sh` + `cp` (staging local images into the cache directory and pruning to the 15 most recent files).
  - `hc exec --on <machine> -- sh -c ... cat` (streaming remote images directly into the local cache without base64/argv limits).
  - `sips` on macOS, with a `python3` stdlib fallback on Linux/other OSes, to read native image pixel dimensions.
  - `open` (macOS) / `xdg-open` (Linux) when clicking external `http(s)` links inside Markdown.
- **Shipped art reused**: `mods/pane/close.svg`, `mods/workspace-chrome/spinner.svg`.

## Watch out

- **Image cache location**: `gpui-kit`'s `image()` loads assets relative to `~/.config/herdr-app/`, and writing files under `mods/<name>/` triggers a live mod reload loop. Cache staged images under `~/.config/herdr-app/backgrounds/quick-preview/` instead (outside `mods/`, inside an allowed asset root).
- **Explicit image sizing**: `image()` inside a flex container can collapse to `0×0` unless given explicit `.w(drawW).h(drawH)` dimensions computed from the image's pixel size and the container's `on_size_change` bounds.
- **Never call `cx.notify()` synchronously inside `render()`**: when reacting to `shared("quick-preview.target")` changes in `render(cx)`, defer `this.load(cx)` via `cx.timer.after(0, ...)`.
- **Mod pane close button**: `pane.split` does not inject `props().pane` into the spawned mod pane; resolve the pane ID via `panes().find(...)` before calling `run("pane.close", { pane })`.
- **Remote images**: do not pass base64-encoded images as CLI arguments (`ARG_MAX` fails on images > ~190 KB); stream raw bytes via `hc exec --on <machine> -- cat`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/quick-preview` passes with exit code 0.
- `herdr-app status` reports `"errors": []`.
- Cmd/Ctrl-clicking a local `.md` path opens a floating preview with rendered headings, lists, and code blocks; `Source` toggles raw text; `New Tab` opens a full-width tab; `Split →` docks beside the terminal.
- Cmd/Ctrl-clicking a local or remote `.png` path (including on a remote `hc` machine) displays the full-color image at its true aspect ratio with dimensions in the header, and clicking a second file reuses an open split pane without error.
- Cmd/Ctrl-clicking the tail of a long path wrapped across two lines in a narrow pane reconstructs the full path and opens the preview.
- Clicking `×` closes both floating dialogs and split panes cleanly.
