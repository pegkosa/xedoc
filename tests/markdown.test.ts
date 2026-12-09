import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, safeLink } from '../webview/markdown';

test('markdown renders code, lists and tables while escaping HTML', () => {
  const html = renderMarkdown('```js\n<script>alert(1)</script>\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n- item\n\n<img src=x onerror=alert(1)>');
  assert.ok(html.includes('copy-code')); assert.ok(html.includes('<table>')); assert.ok(html.includes('<li>'));
  assert.ok(html.includes('&lt;script&gt;')); assert.ok(!html.includes('<img')); assert.ok(!html.includes('<script'));
});

test('unsafe schemes and remote images cannot become actionable DOM', () => {
  for (const href of ['javascript:alert(1)', 'command:workbench.action.closeWindow', 'data:text/html,evil', '//evil.test/x', 'java\nscript:alert(1)']) assert.equal(safeLink(href), false);
  const html = renderMarkdown('[bad](command:workbench.action.closeWindow)\n\n![remote](https://example.test/tracker.png)\n\n[good](https://example.test)\n\n[file](src/file.ts:12)');
  assert.ok(!html.includes('data-href="command:')); assert.ok(!html.includes('<img'));
  assert.ok(html.includes('data-href="https://example.test"')); assert.ok(html.includes('data-href="src/file.ts:12"'));
  assert.equal(safeLink('README.md:12'), true);
  assert.equal(safeLink('C:\\work\\file.ts:12'), true);
});
