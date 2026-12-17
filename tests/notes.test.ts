import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstHeading, frontMatterSkip, resolveLink, titleOf } from '../src/notes.ts';

test('front matter is not the note title', () => {
  const text = '---\ntitle: Hidden\ntags: [yaml]\n---\n# Real title\n';
  assert.equal(frontMatterSkip(text) > 0, true);
  assert.equal(firstHeading(text)?.title, 'Real title');
  assert.equal(frontMatterSkip('---\nno closing fence\n'), 0);
  assert.equal(firstHeading('---\n\n# After a rule\n')?.title, 'After a rule');
});

test('the title drops inline marks', () => {
  assert.equal(firstHeading('# **Plan**\n')?.title, 'Plan');
  assert.equal(titleOf({ path: 'notes/Bare.md', content: 'No heading\n', mtime: 0 }), 'Bare');
});

test('a link resolves to a note before a web address', () => {
  const exists = (p: string) => p === 'Ideas/Nested.md';
  assert.equal(resolveLink('Ideas/Nested.md', '../Welcome.md', exists), null);
  assert.equal(resolveLink('Today.md', 'Ideas/Nested.md', exists), 'Ideas/Nested.md');
  assert.equal(resolveLink('Today.md', 'https://example.com', exists), null);
});
