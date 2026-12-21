// Saves BoardGameGeek's raw answers for one collection, to check how its API behaves.
// Run in server/, with BGG_TOKEN in .dev.vars and a folder outside the repo, since the answers are personal:
//   node --env-file=.dev.vars scripts/fetch-collection.mjs <username> <outDir>
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WAIT_MS = 5000;
const GIVE_UP_MS = 2 * 60 * 1000;

const [username, outDir] = process.argv.slice(2);
const token = process.env.BGG_TOKEN;
if (!username || !outDir) fail('Usage: node --env-file=.dev.vars scripts/fetch-collection.mjs <username> <outDir>');
if (!token) fail('BGG_TOKEN is not set in .dev.vars.');
const repo = fileURLToPath(new URL('../..', import.meta.url));
if (!relative(repo, resolve(outDir)).startsWith('..')) fail('Choose a folder outside the repo.');

const base = { username, excludesubtype: 'boardgameexpansion' };
const expansions = { username, subtype: 'boardgameexpansion' };
const requests = [
  ['base', base],
  ['expansions', expansions],
  ['base-brief', { ...base, brief: '1' }],
  ['expansions-brief', { ...expansions, brief: '1' }],
  ['unknown-user', { username: `no-such-user-${crypto.randomUUID().slice(0, 8)}` }],
];

const wait = () => new Promise(done => setTimeout(done, WAIT_MS));

await mkdir(outDir, { recursive: true });
for (const [i, [name, params]] of requests.entries()) {
  if (i > 0) await wait();
  const { status, body } = await ask(params);
  await writeFile(join(outDir, `${name}.xml`), body);
  console.log(`${name}: ${status}, ${Buffer.byteLength(body)} bytes, ${body.match(/<item\s/g)?.length ?? 0} items`);
}

/** Asks again while BGG prepares the collection (202). */
async function ask(params) {
  const giveUpAt = Date.now() + GIVE_UP_MS;
  for (;;) {
    const response = await fetch(`https://boardgamegeek.com/xmlapi2/collection?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'BgTracker/1.0' },
    });
    const body = await response.text();
    if (response.status !== 202 || Date.now() >= giveUpAt) return { status: response.status, body };
    await wait();
  }
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
