import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import {
  UPLOADS_DIR,
  addSubmission,
  deleteSubmission,
  listSubmissions,
} from './lib/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') {
    console.warn('Warning: failed to load .env:', err.message);
  }
}

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || 'admin123';
const WEBHOOK_URL = (process.env.WEBHOOK_URL || '').trim();

await fs.mkdir(UPLOADS_DIR, { recursive: true });

const ALLOWED_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = ALLOWED_MIME_EXT[file.mimetype] || path.extname(file.originalname || '').slice(0, 8) || '.img';
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    files: 5,
    fileSize: 10 * 1024 * 1024, // 10MB per photo
  },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      const err = new Error('Only image files are allowed.');
      err.statusCode = 400;
      cb(err);
    }
  },
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

// Simple rate limiter for public submissions
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_REQUESTS = 20;
const rateBuckets = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  const timestamps = (rateBuckets.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    rateBuckets.set(ip, timestamps);
    return false;
  }
  timestamps.push(now);
  rateBuckets.set(ip, timestamps);
  return true;
}

function safeComparePasscode(candidate) {
  if (typeof candidate !== 'string' || !candidate) return false;
  const expectedBuf = Buffer.from(ADMIN_PASSCODE, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (expectedBuf.length !== candidateBuf.length) {
    crypto.timingSafeEqual(expectedBuf, expectedBuf);
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

function getPasscodeFromReq(req) {
  return req.get('x-admin-passcode') || (typeof req.query.passcode === 'string' ? req.query.passcode : '') || '';
}

function requireAdmin(req, res, next) {
  if (!safeComparePasscode(getPasscodeFromReq(req))) {
    return res.status(401).json({ error: 'Invalid or missing admin passcode.' });
  }
  return next();
}

function notifyWebhook(submission) {
  if (!WEBHOOK_URL) return;
  const summary = [
    `New Problem [${submission.refCode}]`,
    `Photos: ${submission.photos.length}`,
    submission.problem.slice(0, 600),
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  fetch(WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: summary, text: summary }),
    signal: controller.signal,
  })
    .catch(() => {})
    .finally(() => clearTimeout(timer));
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function cleanupUploadedFiles(files) {
  for (const file of files || []) {
    if (file?.path) {
      await fs.unlink(file.path).catch(() => {});
    }
  }
}

// Public routes
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/submissions', (req, res, next) => {
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({ error: 'Too many submissions. Please wait a few minutes.' });
  }

  upload.array('photos', 5)(req, res, async (uploadErr) => {
    if (uploadErr) {
      await cleanupUploadedFiles(req.files);
      if (uploadErr.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: 'Each photo must be 10MB or smaller.' });
      }
      if (uploadErr.code === 'LIMIT_FILE_COUNT' || uploadErr.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({ error: 'You can attach up to 5 photos.' });
      }
      return res.status(uploadErr.statusCode || 400).json({ error: uploadErr.message || 'Invalid upload.' });
    }

    try {
      const body = req.body || {};

      // Silent honeypot
      if (typeof body.website === 'string' && body.website.trim().length > 0) {
        await cleanupUploadedFiles(req.files);
        return res.status(201).json({
          id: crypto.randomUUID(),
          refCode: 'PRB-000',
          createdAt: new Date().toISOString(),
        });
      }

      const problem = typeof body.problem === 'string' ? body.problem.trim() : '';
      if (problem.length < 3) {
        await cleanupUploadedFiles(req.files);
        return res.status(400).json({ error: 'Please describe your problem before submitting.' });
      }
      if (problem.length > 5000) {
        await cleanupUploadedFiles(req.files);
        return res.status(400).json({ error: 'Please keep your description under 5000 characters.' });
      }

      const photos = (req.files || []).map((f) => ({
        filename: f.filename,
        originalName: (f.originalname || 'photo').slice(0, 120),
        mimeType: f.mimetype,
        size: f.size,
      }));

      const submission = await addSubmission({ problem, photos });
      notifyWebhook(submission);

      return res.status(201).json({
        id: submission.id,
        refCode: submission.refCode,
        createdAt: submission.createdAt,
      });
    } catch (err) {
      await cleanupUploadedFiles(req.files);
      return next(err);
    }
  });
});

// Admin routes
app.post('/api/admin/login', (req, res) => {
  const candidate =
    (req.body && typeof req.body.passcode === 'string' ? req.body.passcode : '') ||
    req.get('x-admin-passcode') ||
    '';
  if (!safeComparePasscode(candidate)) {
    return res.status(401).json({ error: 'Incorrect passcode.' });
  }
  return res.json({ ok: true });
});

app.get('/api/admin/submissions', requireAdmin, async (_req, res, next) => {
  try {
    const data = await listSubmissions();
    res.json(data);
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/uploads/:filename', requireAdmin, (req, res) => {
  const safeName = path.basename(req.params.filename || '');
  if (!safeName || safeName !== req.params.filename) {
    return res.status(400).json({ error: 'Invalid filename.' });
  }
  const fullPath = path.join(UPLOADS_DIR, safeName);
  return res.sendFile(fullPath, (err) => {
    if (err && !res.headersSent) {
      res.status(404).json({ error: 'Photo not found.' });
    }
  });
});

app.delete('/api/admin/submissions/:id', requireAdmin, async (req, res, next) => {
  try {
    const deleted = await deleteSubmission(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Submission not found.' });
    }
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/admin/export.csv', requireAdmin, async (_req, res, next) => {
  try {
    const { items } = await listSubmissions();
    const headers = ['refCode', 'problem', 'photoCount', 'createdAt'];
    const lines = [headers.join(',')];
    for (const item of items) {
      lines.push(
        [item.refCode, item.problem, (item.photos || []).length, item.createdAt]
          .map(escapeCsvCell)
          .join(',')
      );
    }
    const csv = `\uFEFF${lines.join('\r\n')}\r\n`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="problems.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

app.get('/inbox', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'inbox.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

app.use((err, _req, res, _next) => {
  const status = err?.statusCode || 500;
  if (status >= 500) console.error('Server error:', err);
  res.status(status).json({ error: status >= 500 ? 'Internal server error.' : err.message });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
