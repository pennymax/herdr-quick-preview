import { run, panes, shared, setShared, terminalRows, openOverlay } from "herdr";

const MD_RE = /\.(md|markdown)$/i;
const IMG_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const FULL_PATH_RE = /(?:file:\/\/(?:localhost)?|\/|~\/|\.\.?\/)[^\s"'`<>()[\]]+\.(?:md|markdown|png|jpe?g|webp|gif|svg)(?:[:#][^\s"'`<>()[\]]*)?/gi;

function cleanPath(raw) {
  let s = (raw ?? "").trim();
  if (s.startsWith("file://")) {
    try { s = decodeURIComponent(s.slice(7)); } catch { s = s.slice(7); }
    if (s.startsWith("localhost/")) s = s.slice(9);
  }
  // Strip trailing :line, :line:col, :line-end, or #L... anchor
  s = s.replace(/(?::\d+(?::\d+|-\d+)?|#L?\d+(?:-L?\d+)?)$/i, "");
  return s;
}

function rowText(row) {
  return row.cells.map((c) => c.text || " ").join("").replace(/\s+$/, "");
}

function reconstructWrappedPath(terminal, raw) {
  if (!terminal || !raw) return null;
  const probe = terminalRows(terminal, 0, 1);
  if (!probe || !probe.total) return null;
  const count = Math.min(80, probe.total);
  const start = Math.max(0, probe.total - count);
  const snap = terminalRows(terminal, start, count);
  if (!snap || !snap.rows?.length) return null;

  const lines = snap.rows.map(rowText);
  // Search bottom-up for the row containing the clicked fragment
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(raw)) continue;

    // Expand upward across soft-wrapped rows or TUI hard-wrapped path continuations
    let top = i;
    while (top > 0) {
      const prevRow = snap.rows[top - 1];
      const prevText = lines[top - 1];
      const curTrim = lines[top].trimStart();
      const looksLikeContinuation =
        prevRow.wrapped ||
        (!curTrim.startsWith("/") &&
          !curTrim.startsWith("~/") &&
          /[\/A-Za-z0-9._-]$/.test(prevText) &&
          /(?:\/|~\/)/.test(prevText));
      if (!looksLikeContinuation) break;
      top--;
    }

    // Expand downward across soft-wrapped rows
    let bot = i;
    while (bot < snap.rows.length - 1 && snap.rows[bot].wrapped) {
      bot++;
    }

    let joined = lines[top];
    for (let k = top + 1; k <= bot; k++) {
      joined += snap.rows[k - 1].wrapped ? lines[k] : lines[k].trimStart();
    }

    const matches = joined.match(FULL_PATH_RE);
    if (matches) {
      const hit = matches.find((m) => m.includes(raw));
      if (hit) return cleanPath(hit);
    }
  }
  return null;
}

export async function handleLink(click) {
  const machine = click?.source?.machine ?? null;
  const cwd = click?.source?.cwd ?? null;
  const sourcePane = click?.source?.pane ?? null;
  const tabId = click?.source?.tab ?? null;
  const terminal = click?.source?.terminal ?? null;

  let path = click?.link?.path || null;
  if (!path) {
    const raw = cleanPath(click?.link?.raw);
    const rebuilt = reconstructWrappedPath(terminal, click?.link?.raw) || reconstructWrappedPath(terminal, raw);
    path = rebuilt || raw;
  }
  if (!path) return "pass";

  // Resolve relative path against source terminal's cwd
  if (!path.startsWith("/") && !path.startsWith("~/") && cwd) {
    const base = cwd.endsWith("/") ? cwd.slice(0, -1) : cwd;
    const rel = path.startsWith("./") ? path.slice(2) : path;
    path = `${base}/${rel}`;
  }

  let kind = null;
  if (MD_RE.test(path)) kind = "markdown";
  else if (IMG_RE.test(path)) kind = "image";
  else return "pass";

  const existing = tabId
    ? panes().find((p) => p.tab === tabId && p.mod === "quick-preview")
    : null;

  if (existing) {
    const cur = shared("quick-preview.target") ?? {};
    setShared("quick-preview.target", {
      ...cur,
      [tabId]: { path, machine, kind, seq: Date.now() },
    });
  } else {
    openOverlay({
      mod: "quick-preview",
      kind: "dialog",
      width: 960,
      height: 700,
      props: { path, machine, kind, tab: tabId, sourcePane },
    });
  }
  return "handled";
}
