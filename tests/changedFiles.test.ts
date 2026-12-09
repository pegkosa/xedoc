import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathInFolder } from '../src/chat/changedFiles';

test('0.7.3: a changed file inside the chat folder is shown relative to it; other paths stay complete', () => {
  assert.equal(pathInFolder('/work/app/src/validation.ts', '/work/app'), 'src/validation.ts');
  assert.equal(pathInFolder('/work/app/src/validation.ts', '/work/app/'), 'src/validation.ts', 'a trailing slash on the folder');
  assert.equal(pathInFolder('C:\\work\\app\\src\\a.ts', 'C:\\work\\app'), 'src\\a.ts', 'Windows paths');
  assert.equal(pathInFolder('/work/app-two/a.ts', '/work/app'), '/work/app-two/a.ts', 'a folder with the same start is another folder');
  assert.equal(pathInFolder('/etc/hosts', '/work/app'), '/etc/hosts');
  assert.equal(pathInFolder('src/a.ts', '/work/app'), 'src/a.ts', 'already relative');
  assert.equal(pathInFolder('/work/app/a.ts', undefined), '/work/app/a.ts');
  assert.equal(pathInFolder('/work/app/a.ts', '/'), '/work/app/a.ts', 'the root folder keeps full paths');
});
