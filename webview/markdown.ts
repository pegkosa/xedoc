import { Marked, Renderer } from 'marked';
import { localHref, safeLink } from '../src/ui/links';
import { escapeHtml } from '../src/ui/escape';
import { fileReference, locationLabel, splitLocation } from '../src/ui/fileRefs';
export { safeLink } from '../src/ui/links';
export { escapeHtml } from '../src/ui/escape';

const renderer = new Renderer();
renderer.html = ({ text }) => escapeHtml(text);
let insideLink = 0;
renderer.link = function ({ href, tokens }) {
  insideLink++;
  try {
    const body = this.parser.parseInline(tokens); if (!safeLink(href)) return body;
    // 0.7.5: a link to lines of a file shows them in its text: name:50 or name:60-80.
    let target = localHref(href); try { target = decodeURIComponent(target); } catch { /* keep the link as written */ }
    const lines = /^(?:https?:|mailto:)/i.test(href) ? '' : locationLabel(splitLocation(target));
    const text = lines && !body.replace(/<[^>]*>/g, '').endsWith(lines) ? body + escapeHtml(lines) : body;
    return `<a href="#" data-href="${escapeHtml(href)}">${text}</a>`;
  }
  finally { insideLink--; }
};
// A file named in inline code opens on click (not inside a link, which already opens its own target).
renderer.codespan = ({ text }) => {
  const reference = insideLink ? undefined : fileReference(text);
  return reference ? `<code class="file-ref" role="link" tabindex="0" data-file="${escapeHtml(text.trim())}" title="Open ${escapeHtml(reference.path)}">${escapeHtml(text)}</code>` : `<code>${escapeHtml(text)}</code>`;
};
// 0.8.0: task-list boxes in an answer can be ticked; the ticked items can then go into the reply.
renderer.checkbox = ({ checked }) => `<input type="checkbox" class="task-box"${checked ? ' checked' : ''} aria-label="Tick this item"> `;
renderer.image = ({ text }) => `<span>[Image: ${escapeHtml(text)}]</span>`;
renderer.code = ({ text, lang }) => `<div class="code-block"><div class="code-toolbar"><span>${escapeHtml(lang ?? '')}</span><button type="button" class="copy-code">Copy</button></div><pre><code>${escapeHtml(text)}</code></pre></div>`;
const markdown = new Marked({ renderer, gfm: true, breaks: false, async: false });

/** Raw HTML is escaped; remote images and unsafe link schemes never become DOM. */
export function renderMarkdown(text: string): string { return markdown.parse(text, { async: false }); }
