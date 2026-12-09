import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFileTransfer } from '../webview/transfers';

test('file/image transfers are detected separately from normal plain-text paste', () => {
  assert.equal(isFileTransfer(null), false);
  assert.equal(isFileTransfer({ types: ['text/plain', 'text/html'], items: [{ kind: 'string' }] }), false);
  assert.equal(isFileTransfer({ types: ['Files'], items: [] }), true);
  assert.equal(isFileTransfer({ types: ['image/png'], items: [{ kind: 'file' }] }), true);
  assert.equal(isFileTransfer({ types: [], files: { length: 1 } }), true);
});
