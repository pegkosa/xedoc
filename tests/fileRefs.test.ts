import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileReference, fileSearchGlob, locationLabel, splitLocation } from '../src/ui/fileRefs';
import { renderMarkdown } from '../webview/markdown';

test('0.7.4: file names in inline code are recognised, with an optional line', () => {
  assert.deepEqual(fileReference('src/app.ts'), { path: 'src/app.ts' });
  assert.deepEqual(fileReference('README.md:12'), { path: 'README.md', line: 12 });
  assert.deepEqual(fileReference('main.c:3:7'), { path: 'main.c', line: 3, column: 7 });
  assert.deepEqual(fileReference('/abs/path/app.py#L12C4'), { path: '/abs/path/app.py', line: 12, column: 4 });
  for (const name of ['jn-config.service', 'recipes-core/jn-config/jn-config_1.0.bb', 'Makefile', '.gitignore', 'C:\\work\\a.h', './build', '~/notes', '/etc/hosts', 'core-image.bbappend'])
    assert.ok(fileReference(name), name);
});

test('0.7.4: code that is not a file stays plain text', () => {
  for (const code of ['process.env', 'vscode.window', 'os.path', 'v0.7.3', '1.2.3', 'npm install', 'example.com', 'https://example.com/a.md', 'a.b()', '*.ts', 'foo', '/', '..', '~', '.map', 'e.g.', 'application/json', ''])
    assert.equal(fileReference(code), undefined, code);
});

test('0.7.4: the search glob finds a name or the end of a path anywhere and never breaks on glob characters', () => {
  assert.equal(fileSearchGlob('jn-config.service'), '**/jn-config.service');
  assert.equal(fileSearchGlob('./src\\routes\\books.ts'), '**/src/routes/books.ts');
  assert.equal(fileSearchGlob('a[1].c'), '**/a?1?.c');
});

test('0.7.4: a file name in code renders as a clickable code element; inside a link it stays plain', () => {
  const html = renderMarkdown('Edit `src/app.ts:12`, not `process.env`; see [the `README.md`](README.md).');
  assert.match(html, /<code class="file-ref" role="link" tabindex="0" data-file="src\/app.ts:12" title="Open src\/app.ts">src\/app.ts:12<\/code>/);
  assert.match(html, /<code>process.env<\/code>/);
  assert.match(html, /<a href="#" data-href="README.md">the <code>README.md<\/code><\/a>/, 'no link inside a link');
  assert.match(renderMarkdown('`<b>x</b>.md`'), /<code>&lt;b&gt;x&lt;\/b&gt;.md<\/code>/, 'code text is escaped');
});

test('0.7.5: lines and line ranges are read from paths and shown as :50 or :60-80', () => {
  assert.deepEqual(splitLocation('src/a.ts:60-80'), { path: 'src/a.ts', line: 60, endLine: 80 });
  assert.deepEqual(splitLocation('src/a.ts#L60-L80'), { path: 'src/a.ts', line: 60, endLine: 80 });
  assert.deepEqual(splitLocation('src/a.ts:3:7'), { path: 'src/a.ts', line: 3, column: 7 });
  assert.deepEqual(splitLocation('src/a.ts:80-60'), { path: 'src/a.ts', line: 80 }, 'a reversed range keeps the first line');
  assert.deepEqual(splitLocation('src/a.ts'), { path: 'src/a.ts' });
  assert.deepEqual(fileReference('README.md:60-80'), { path: 'README.md', line: 60, endLine: 80 });
  assert.equal(locationLabel({ line: 50 }), ':50'); assert.equal(locationLabel({ line: 60, endLine: 80 }), ':60-80'); assert.equal(locationLabel({}), '');
});

test('0.7.5: a link to lines of a file shows them in its text, once; web links stay as written', () => {
  assert.match(renderMarkdown('[a.txt](docs/a.txt:50)'), /<a href="#" data-href="docs\/a.txt:50">a.txt:50<\/a>/);
  assert.match(renderMarkdown('[a.txt](docs/a.txt#L60-L80)'), />a.txt:60-80<\/a>/);
  assert.match(renderMarkdown('[a.txt:50](docs/a.txt:50)'), />a.txt:50<\/a>/, 'no second :50');
  assert.match(renderMarkdown('[`a.txt`](docs/a.txt:7)'), />(?:<code>a.txt<\/code>):7<\/a>/);
  assert.match(renderMarkdown('[page](https://example.test/a:50)'), />page<\/a>/);
  assert.match(renderMarkdown('[a.txt](docs/a.txt)'), />a.txt<\/a>/);
});

test('0.8.0: more link styles open: names with %, name:range links, :L lines, defconfig, vscode://file, diff and WSL paths', async () => {
  const { localHref, safeLink } = await import('../src/ui/links');
  const { pathAlternatives } = await import('../src/ui/fileRefs');
  for (const name of ['recipes-kernel/linux/recipe_%.bbappend', 'linker.ld', 'templates/a.j2', 'imx8_defconfig', 'src/app.ts:42:'])
    assert.ok(fileReference(name), name);
  assert.deepEqual(fileReference('src/app.ts:L42'), { path: 'src/app.ts', line: 42 });
  for (const code of ['process.env', 'this.http', 'df.sample', 'nn.fc', 'self.template'])
    assert.equal(fileReference(code), undefined, code);
  for (const href of ['app.ts:10-20', 'Makefile:3', 'README:L4', 'vscode://file/abs/a.c:3']) assert.ok(safeLink(href), href);
  for (const href of ['javascript:1', 'data:1', 'vscode://command/x']) assert.equal(safeLink(href), false, href);
  assert.match(renderMarkdown('[app.ts](app.ts:10-20) [Makefile](Makefile:3)'), /data-href="app.ts:10-20">app.ts:10-20<\/a>.*data-href="Makefile:3">Makefile:3<\/a>/);
  assert.equal(localHref('vscode://file/abs/my%20dir/a.c:3'), '/abs/my dir/a.c:3');
  assert.equal(localHref('vscode://file/c:/x/a.c'), 'c:/x/a.c');
  assert.equal(localHref('https://example.com'), 'https://example.com');
  assert.deepEqual(pathAlternatives('b/src/app.ts', 'linux'), ['src/app.ts']);
  assert.deepEqual(pathAlternatives('D:\\work\\a.c', 'linux'), ['/mnt/d/work/a.c']);
  assert.deepEqual(pathAlternatives('/mnt/d/x/a.c', 'win32'), ['D:\\x\\a.c']);
  assert.deepEqual(pathAlternatives('src/app.ts', 'linux'), []);
});
