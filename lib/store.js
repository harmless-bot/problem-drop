import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, '..', 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const STORE_PATH = path.join(DATA_DIR, 'submissions.json');

let writeQueue = Promise.resolve();

function withWriteLock(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

function emptyStore() {
  return { counter: 0, items: [] };
}

async function readStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
      return emptyStore();
    }
    return {
      counter: Number.isInteger(parsed.counter) && parsed.counter >= 0 ? parsed.counter : parsed.items.length,
      items: parsed.items,
    };
  } catch (err) {
    if (err.code === 'ENOENT') return emptyStore();
    throw err;
  }
}

async function writeStoreAtomic(store) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmpPath, STORE_PATH);
}

function formatRefCode(num) {
  return `PRB-${String(num).padStart(3, '0')}`;
}

export async function listSubmissions() {
  const store = await readStore();
  const items = [...store.items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  return { items, total: items.length };
}

export async function addSubmission({ problem, photos = [] }) {
  return withWriteLock(async () => {
    const store = await readStore();
    const now = new Date().toISOString();
    const nextCounter = store.counter + 1;

    const submission = {
      id: crypto.randomUUID(),
      refCode: formatRefCode(nextCounter),
      problem: String(problem || '').trim().slice(0, 5000),
      photos: Array.isArray(photos) ? photos : [],
      createdAt: now,
    };

    store.counter = nextCounter;
    store.items.push(submission);
    await writeStoreAtomic(store);

    return submission;
  });
}

export async function deleteSubmission(id) {
  return withWriteLock(async () => {
    const store = await readStore();
    const target = store.items.find((item) => item.id === id);
    if (!target) return null;

    store.items = store.items.filter((item) => item.id !== id);
    await writeStoreAtomic(store);

    // Clean up uploaded files on disk
    for (const photo of target.photos || []) {
      if (photo?.filename) {
        const filePath = path.join(UPLOADS_DIR, path.basename(photo.filename));
        await fs.unlink(filePath).catch(() => {});
      }
    }

    return target;
  });
}
