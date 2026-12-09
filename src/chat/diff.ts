import type { FileUpdateChange } from '../protocol/v2/FileUpdateChange';

interface Hunk { before: number; after: number; oldLines: string[]; newLines: string[] }
function hunks(diff: string): Hunk[] {
  const result: Hunk[] = []; let hunk: Hunk | undefined;
  for (const line of diff.replace(/\r\n/g, '\n').split('\n')) {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (match) { hunk = { before: Math.max(0, Number(match[1]) - 1), after: Math.max(0, Number(match[2]) - 1), oldLines: [], newLines: [] }; result.push(hunk); }
    else if (hunk && /^[ +\-]/.test(line)) {
      if (line[0] !== '+') hunk.oldLines.push(line.slice(1));
      if (line[0] !== '-') hunk.newLines.push(line.slice(1));
    }
  }
  return result;
}
function apply(content: string, patch: Hunk[], reverse: boolean): string | undefined {
  const crlf = content.includes('\r\n'); const newline = content.endsWith('\n');
  const lines = content.replace(/\r\n/g, '\n').split('\n'); if (newline) lines.pop();
  for (const hunk of [...patch].reverse()) {
    const position = reverse ? hunk.after : hunk.before;
    const from = reverse ? hunk.newLines : hunk.oldLines; const to = reverse ? hunk.oldLines : hunk.newLines;
    if (position > lines.length || !from.every((line, index) => lines[position + index] === line)) return undefined;
    lines.splice(position, from.length, ...to);
  }
  return lines.join(crlf ? '\r\n' : '\n') + (newline && lines.length ? crlf ? '\r\n' : '\n' : '');
}
export interface PatchDiff { before: string; after: string; excerpt: boolean }
/** Reconstruct only when patch context matches the actual file. Never writes. */
export function patchDiff(change: FileUpdateChange, current: string | undefined, completed: boolean): PatchDiff {
  const patch = hunks(change.diff);
  if (patch.length && current !== undefined && !change.diff.includes('\\ No newline at end of file')) {
    const opposite = apply(current, patch, completed);
    if (opposite !== undefined) return completed ? { before: opposite, after: current, excerpt: false } : { before: current, after: opposite, excerpt: false };
  }
  // Older turns or changed local files may no longer match. Label these as
  // recorded patch excerpts instead of claiming to have original file versions.
  if (patch.length) return { before: patch.map(hunk => hunk.oldLines.join('\n')).join('\n⋯\n'), after: patch.map(hunk => hunk.newLines.join('\n')).join('\n⋯\n'), excerpt: true };
  return { before: change.kind.type === 'delete' ? change.diff : '', after: change.kind.type === 'delete' ? '' : change.diff, excerpt: true };
}
