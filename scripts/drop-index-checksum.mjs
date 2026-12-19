// Cloudflare adds its own scripts to index.html as it serves the page, so the page never matches
// the checksum Angular recorded at build time. The service worker then refuses to install that
// version, and the app doesn't open offline. Without a checksum it saves the page as served.
// Every other file keeps its checksum.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const MANIFEST = new URL('../dist/bg-tracker/browser/ngsw.json', import.meta.url);

export function dropIndexChecksum(manifest) {
  if (!manifest.assetGroups.some((group) => group.urls.includes(manifest.index))) {
    throw new Error(`${manifest.index} is not saved for offline use; check ngsw-config.json.`);
  }
  const { [manifest.index]: _, ...hashTable } = manifest.hashTable;
  return { ...manifest, hashTable };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  await writeFile(MANIFEST, JSON.stringify(dropIndexChecksum(manifest), null, 2));
}
