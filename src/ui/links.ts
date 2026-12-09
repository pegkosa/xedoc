/** Shared by the markdown renderer and the native message handler. */
export function safeLink(href: string): boolean {
  const cleaned = href.trim();
  if (!cleaned || /[\u0000-\u001f\u007f]/.test(cleaned) || cleaned.startsWith('//') || cleaned.startsWith('\\\\')) return false;
  if (/^[a-zA-Z]:[\\/]/.test(cleaned)) return true;
  // A line suffix on a basename (README.md:12) is a local file reference.
  if (/^[^:/\\]+\.[^:/\\]+:\d+(?::\d+)?$/.test(cleaned)) return true;
  const scheme = /^([a-zA-Z][\w+.-]*):/.exec(cleaned)?.[1]?.toLowerCase();
  return !scheme || ['https', 'http', 'mailto', 'file'].includes(scheme);
}
