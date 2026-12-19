import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropIndexChecksum } from './drop-index-checksum.mjs';

const manifest = () => ({
  index: '/index.html',
  assetGroups: [{ name: 'app', urls: ['/index.html', '/main.js'] }],
  hashTable: { '/index.html': 'aaa', '/main.js': 'bbb' },
});

test('drops only the page checksum and keeps the page in the offline files', () => {
  assert.deepEqual(dropIndexChecksum(manifest()), {
    ...manifest(),
    hashTable: { '/main.js': 'bbb' },
  });
});

test('fails the build when the page would not be saved for offline use', () => {
  const missing = { ...manifest(), assetGroups: [{ name: 'app', urls: ['/main.js'] }] };
  assert.throws(() => dropIndexChecksum(missing), /not saved for offline use/);
});
