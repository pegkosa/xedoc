import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mentionGlob } from '../src/chat/mentionSearch';

test('P7: the @ picker glob finds the typed text anywhere in the path, without case', () => {
  assert.equal(mentionGlob(''), '**/*');
  assert.equal(mentionGlob('   '), '**/*');
  assert.equal(mentionGlob('Main.c'), '**/*[mM][aA][iI][nN].[cC]*');
  assert.equal(mentionGlob('src/app'), '**/*[sS][rR][cC]/[aA][pP][pP]*');
  assert.equal(mentionGlob('src\\app'), '**/*[sS][rR][cC]/[aA][pP][pP]*');
  // The longest word is searched; VS Code filters by the other words.
  assert.equal(mentionGlob('io service'), '**/*[sS][eE][rR][vV][iI][cC][eE]*');
  // Glob characters never break the pattern: each one matches any single character.
  assert.equal(mentionGlob('a*b?[c]{d}!'), '**/*[aA]?[bB]??[cC]??[dD]??*');
  assert.equal(mentionGlob('v2_x-1'), '**/*[vV]2_[xX]-1*');
});
