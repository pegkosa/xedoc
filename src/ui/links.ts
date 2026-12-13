/** Shared by the markdown renderer and the native message handler. */
export function safeLink(href: string): boolean {
  const cleaned = href.trim();
  if (!cleaned || /[\u0000-\u001f\u007f]/.test(cleaned) || cleaned.startsWith('//') || cleaned.startsWith('\\\\')) return false;
  if (/^[a-zA-Z]:[\\/]/.test(cleaned)) return true;
  // A line suffix on a basename (README.md:12, Makefile:3, app.ts:10-20) is a local file reference.
  if (!/^(?:javascript|data|vbscript):/i.test(cleaned) && /^[^:/\\]+:L?\d+(?:-L?\d+|:\d+)?$/.test(cleaned)) return true;
  if (/^vscode:\/\/file\//i.test(cleaned)) return true;
  const scheme = /^([a-zA-Z][\w+.-]*):/.exec(cleaned)?.[1]?.toLowerCase();
  return !scheme || ['https', 'http', 'mailto', 'file'].includes(scheme);
}

/** 0.8.0: vscode://file/<path> links open the file itself. Other links are returned unchanged. */
export function localHref(href: string): string {
  const match = /^vscode:\/\/file(\/.*)$/i.exec(href.trim()); if (!match) return href;
  let path = match[1]!; try { path = decodeURIComponent(path); } catch { /* keep it as written */ }
  return /^\/[A-Za-z]:[\\/]/.test(path) ? path.slice(1) : path;
}
