import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { del, list, put } from '@vercel/blob';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const USE_BLOB = Boolean(process.env.BLOB_READ_WRITE_TOKEN);

export const DATA_DIR = process.env.VERCEL
  ? '/tmp/problem-drop-data'
  : path.join(__dirname, '..', 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const STORE_PATH = path.join(DATA_DIR, 'submissions.json');

const ALLOWED_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

let writeQueue = Promise.resolve();

function withWriteLock(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

function emptyStore() {
  return { counter: 0, items: [] };
}

async function readLocalStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) {
      return emptyStore();
    }
    return {
      counter:
        Number.isInteger(parsed.counter) && parsed.counter >= 0
          ? parsed.counter
          : parsed.items.length,
      items: parsed.items,
    };
  } catch (err) {
    if (err.code === 'ENOENT') return emptyStore();
    throw err;
  }
}

async function writeLocalStoreAtomic(store) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmpPath, STORE_PATH);
}

function makePhotoFilename(file) {
  const ext =
    ALLOWED_MIME_EXT[file.mimetype] ||
    path.extname(file.originalname || '').slice(0, 8) ||
    '.img';
  return `${Date.now()}-${crypto.randomUUID()}${ext}`;
}

export async function listSubmissions() {
  if (USE_BLOB) {
    const { blobs } = await list({ prefix: 'submissions/' });
    const items = await Promise.all(
      blobs.map(async (blob) => {
        const res = await fetch(blob.url);
        if (!res.ok) return null;
        return res.json();
      })
    );
    const valid = items
      .filter(Boolean)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return { items: valid, total: valid.length, storage: 'vercel-blob' };
  }

  const store = await readLocalStore();
  const items = [...store.items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  return {
    items,
    total: items.length,
    storage: process.env.VERCEL ? 'ephemeral-tmp' : 'local-disk',
  };
}

export async function addSubmission({ problem, name = '', contact = '', files = [] }) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const cleanName = String(name || '').trim().slice(0, 100);
  const cleanContact = String(contact || '').trim().slice(0, 150);

  if (USE_BLOB) {
    const photos = [];
    for (const file of files) {
      const filename = makePhotoFilename(file);
      const uploaded = await put(`uploads/${filename}`, file.buffer, {
        access: 'public',
        contentType: file.mimetype || 'application/octet-stream',
        addRandomSuffix: false,
      });
      photos.push({
        filename,
        url: uploaded.url,
        originalName: (file.originalname || 'photo').slice(0, 120),
        mimeType: file.mimetype,
        size: file.size,
      });
    }

    const refCode = `PRB-${id.slice(0, 6).toUpperCase()}`;
    const submission = {
      id,
      refCode,
      name: cleanName,
      contact: cleanContact,
      problem: String(problem || '').trim().slice(0, 5000),
      photos,
      createdAt: now,
    };

    const blob = await put(`submissions/${id}.json`, JSON.stringify(submission), {
      access: 'public',
      contentType: 'application/json',
      addRandomSuffix: false,
    });
    submission._blobUrl = blob.url;
    return submission;
  }

  return withWriteLock(async () => {
    const store = await readLocalStore();
    await fs.mkdir(UPLOADS_DIR, { recursive: true });

    const photos = [];
    for (const file of files) {
      const filename = makePhotoFilename(file);
      await fs.writeFile(path.join(UPLOADS_DIR, filename), file.buffer);
      photos.push({
        filename,
        originalName: (file.originalname || 'photo').slice(0, 120),
        mimeType: file.mimetype,
        size: file.size,
      });
    }

    const nextCounter = store.counter + 1;
    const submission = {
      id,
      refCode: `PRB-${String(nextCounter).padStart(3, '0')}`,
      name: cleanName,
      contact: cleanContact,
      problem: String(problem || '').trim().slice(0, 5000),
      photos,
      createdAt: now,
    };

    store.counter = nextCounter;
    store.items.push(submission);
    await writeLocalStoreAtomic(store);
    return submission;
  });
}

export async function deleteSubmission(id) {
  if (USE_BLOB) {
    const { blobs } = await list({ prefix: `submissions/${id}.json` });
    const targetBlob = blobs.find((b) => b.pathname === `submissions/${id}.json`);
    if (!targetBlob) return null;

    const res = await fetch(targetBlob.url);
    const submission = res.ok ? await res.json() : null;

    const urlsToDelete = [targetBlob.url];
    for (const photo of submission?.photos || []) {
      if (photo?.url) urlsToDelete.push(photo.url);
    }
    await del(urlsToDelete);
    return submission || { id };
  }

  return withWriteLock(async () => {
    const store = await readLocalStore();
    const target = store.items.find((item) => item.id === id);
    if (!target) return null;

    store.items = store.items.filter((item) => item.id !== id);
    await writeLocalStoreAtomic(store);

    for (const photo of target.photos || []) {
      if (photo?.filename) {
        const filePath = path.join(UPLOADS_DIR, path.basename(photo.filename));
        await fs.unlink(filePath).catch(() => {});
      }
    }

    return target;
  });
}

export async function getPhotoPathOrUrl(filename) {
  const safeName = path.basename(filename || '');
  if (!safeName || safeName !== filename) return null;

  if (USE_BLOB) {
    const { blobs } = await list({ prefix: `uploads/${safeName}` });
    const match = blobs.find((b) => b.pathname === `uploads/${safeName}`);
    return match ? { type: 'url', value: match.url } : null;
  }

  return { type: 'file', value: path.join(UPLOADS_DIR, safeName) };
}
