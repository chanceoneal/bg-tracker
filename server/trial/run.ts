/**
 * Tries the photo reader on real photos and compares it with the right scores: see trial/README.md.
 * Each photo goes to Cloudflare Workers AI once per model and uses the account's allowance.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import * as v from 'valibot';
import { getPlatformProxy } from 'wrangler';
import { askModel, checkAnswer, type ReadingModel } from '../src/photos/reader.js';
import { PHOTO_KINDS, readingRequestSchema } from '../src/photos/reading-schemas.js';
import { scoreReading, toRequest, type Expected } from './score.js';

/** US dollars per million tokens, in and out. Checked 2026-12-23. */
const PRICES: Record<ReadingModel, [number, number]> = {
  '@cf/qwen/qwen3.8-27b': [0.45, 3.2],
  '@cf/google/gemma-4-26b-a4b-it': [0.1, 0.3],
};
const DOLLARS_PER_NEURON = 0.011 / 1000;

/** What the app uploads: upright, at most 2000 px, JPEG at 80%. */
async function asUploaded(path: string): Promise<ArrayBuffer> {
  const work = mkdtempSync(join(tmpdir(), 'trial-'));
  try {
    let source = path;
    if (/\.hei[cf]$/i.test(path)) {
      source = join(work, 'photo.jpg');
      execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '95', path, '--out', source], { stdio: 'ignore' });
    }
    const jpeg = await sharp(readFileSync(source)).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    return new Uint8Array(jpeg).buffer;
  } finally {
    rmSync(work, { recursive: true });
  }
}

/** Photos asked about at once, per model. */
const AT_ONCE = 10;

const args = process.argv.slice(2);
const raw = args.includes('--raw');
const folder = resolve(args.find((a) => !a.startsWith('--')) ?? 'trial/photos');
const files = readdirSync(folder);
const photos = files.filter((f) => /\.(jpe?g|png|hei[cf])$/i.test(f)).sort();
const jobs = photos.flatMap((photo) => {
  const answer = photo.replace(/\.\w+$/, '.json');
  if (!files.includes(answer)) {
    console.log(`Skipped ${photo}: no ${answer} with the right scores`);
    return [];
  }
  const expected = JSON.parse(readFileSync(join(folder, answer), 'utf8')) as Expected;
  return [{ photo, expected, request: v.parse(readingRequestSchema, toRequest(expected)) }];
});
if (jobs.length === 0) {
  console.log(`No photos with right scores in ${folder}`);
  process.exit(1);
}

type Totals = { photos: number; expected: number; right: number; wrongMarked: number; wrongUnmarked: number; missed: number; seconds: number; neurons: number };

/** Runs one model over every photo, a few at a time, and returns its report whole so two models don't mix. */
async function tryModel(ai: Ai, model: ReadingModel, images: ArrayBuffer[]): Promise<{ report: string; table: Record<string, object> }> {
  const lines: string[][] = jobs.map(() => []);
  const totals = new Map<string, Totals>();
  const one = async (index: number) => {
    const { photo, expected, request } = jobs[index]!;
    const log = lines[index]!;
    const started = Date.now();
    let result: Awaited<ReturnType<typeof askModel>>;
    try {
      result = await askModel(ai, model, images[index]!, request);
    } catch (err) {
      log.push(`${photo}: failed, not counted: ${err instanceof Error ? err.message : err}`);
      return;
    }
    const seconds = (Date.now() - started) / 1000;
    const [input, output] = PRICES[model];
    const neurons = result.usage ? (result.usage.prompt_tokens * input + result.usage.completion_tokens * output) / 1e6 / DOLLARS_PER_NEURON : NaN;
    const reading = checkAnswer(result.answer, request);
    const score = scoreReading(expected, reading);
    log.push(
      `${photo} (${expected.kind}): ${score.right}/${score.expected} right, ${seconds.toFixed(1)} s, ${Math.round(neurons)} neurons${reading ? '' : ', answer not usable'}${reading?.problem ? `, ${reading.problem}` : ''}`,
      ...score.mistakes.map((mistake) => `    ${mistake}`),
    );
    if (raw) log.push(`    raw answer: ${typeof result.answer === 'string' ? result.answer : JSON.stringify(result.answer)}`);
    const sum = totals.get(expected.kind) ?? { photos: 0, expected: 0, right: 0, wrongMarked: 0, wrongUnmarked: 0, missed: 0, seconds: 0, neurons: 0 };
    sum.photos++;
    sum.seconds += seconds;
    sum.neurons += neurons;
    for (const key of ['expected', 'right', 'wrongMarked', 'wrongUnmarked', 'missed'] as const) sum[key] += score[key];
    totals.set(expected.kind, sum);
  };
  let next = 0;
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (next < jobs.length) await one(next++);
    }),
  );
  const table = Object.fromEntries(
    PHOTO_KINDS.flatMap((kind) => {
      const t = totals.get(kind);
      if (!t) return [];
      return [[kind, {
        photos: t.photos, values: t.expected, 'right %': Math.round((100 * t.right) / t.expected), missed: t.missed, 'wrong, marked': t.wrongMarked,
        'wrong, not marked': t.wrongUnmarked, 's each': +(t.seconds / t.photos).toFixed(1), 'neurons each': Math.round(t.neurons / t.photos),
      }]];
    }),
  );
  return { report: `\n=== ${model}\n${lines.flat().join('\n')}`, table };
}

const images: ArrayBuffer[] = [];
for (const { photo } of jobs) images.push(await asUploaded(join(folder, photo)));

const { env, dispose } = await getPlatformProxy<{ AI: Ai }>({ configPath: 'trial/wrangler.jsonc', persist: false });
try {
  await Promise.all(
    (Object.keys(PRICES) as ReadingModel[]).map(async (model) => {
      const { report, table } = await tryModel(env.AI, model, images);
      console.log(report);
      console.table(table);
    }),
  );
} finally {
  await dispose();
}
