import {test} from 'node:test';
import assert from 'node:assert/strict';
import {maskedLoginHint,readMaskedLoginStatus} from '../src/backend/loginStatus';
import {resolve} from 'node:path';
test('login status accepts only an already masked key and never forwards full status text',()=>{
 assert.equal(maskedLoginHint('API key configured - sk-demo******AbC12\n'),'sk-demo••••AbC12');
 assert.equal(maskedLoginHint('API key configured - sk-abcdef1234567890'),undefined);
 assert.equal(maskedLoginHint('Not logged in'),undefined);assert.equal(maskedLoginHint('sk-pro*INVALID'),undefined);
});
test('masked login status runs the installed CLI safely and failure yields a neutral fallback',async()=>{
 assert.equal(await readMaskedLoginStatus(resolve('tests/fake-codex.mjs'),'/tmp'),'sk-demo••••AbC12');
 assert.equal(await readMaskedLoginStatus('/not/a/cli','/tmp'),undefined);
});
