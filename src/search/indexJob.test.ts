import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startIndexJob, type DocumentIndexJob } from './indexJob.js';
import { saveApplicationMeta } from '../storage.js';
import { buildPdf } from '../insights/__fixtures__/pdf.js';
import type { ApplicationMeta } from '../types.js';

const REF = '24/00123/FUL';
let root: string;
let dir: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'planbrowser-index-'));
  process.env.DOWNLOADS_DIR = root;
  dir = path.join(root, 'cambridge', '24-00123-FUL');
  fs.mkdirSync(dir, { recursive: true });

  const app: ApplicationMeta = {
    reference: REF,
    authorityId: 'cambridge',
    address: '1 High Street',
    description: 'Erection of a shed',
    status: 'Pending',
    dates: {},
    documents: [
      { localFilename: 'Present.pdf', datePublished: '01 Jan 2026', documentType: 'Reports', description: 'PRESENT' },
      // Listed but not on disk, with text left in the cache from when it was.
      { localFilename: 'Gone.pdf', datePublished: '01 Jan 2026', documentType: 'Reports', description: 'GONE' },
    ],
    hasComments: false,
    scrapedAt: '2026-01-01T00:00:00.000Z',
  };
  saveApplicationMeta(REF, app, 'cambridge');
  fs.writeFileSync(
    path.join(dir, 'Present.pdf'),
    buildPdf([{ texts: [{ x: 50, y: 400, size: 12, str: 'The proposal includes twelve cycle parking spaces' }] }]),
  );
  fs.writeFileSync(
    path.join(dir, 'search-text.json'),
    JSON.stringify({
      version: 1,
      documents: { 'Gone.pdf': { text: 'text from a file that has since been removed', mtimeMs: 1, size: 1 } },
    }),
  );
});

afterEach(() => {
  delete process.env.DOWNLOADS_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

async function settled(job: DocumentIndexJob): Promise<DocumentIndexJob> {
  for (let attempt = 0; attempt < 200 && job.status === 'running'; attempt++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  return job;
}

describe('startIndexJob', () => {
  it('counts only documents whose text is still readable', async () => {
    const job = await settled(startIndexJob(REF, 'cambridge'));
    expect(job.status).toBe('done');
    expect(job.extraction).toEqual({ documents: 2, withText: 1, withoutText: 1 });
  });

  it('settles on done instead of restarting while the cache matches', async () => {
    const first = await settled(startIndexJob(REF, 'cambridge'));

    // A second call is the poll an agent makes; it must see the finished pass,
    // not a fresh run, even though the cache holds text for a missing file.
    const second = startIndexJob(REF, 'cambridge');
    expect(second).toBe(first);
    expect(second.status).toBe('done');
  });

  it('runs again when the cache no longer matches the finished pass', async () => {
    const first = await settled(startIndexJob(REF, 'cambridge'));
    fs.unlinkSync(path.join(dir, 'Present.pdf'));

    const restarted = startIndexJob(REF, 'cambridge');
    expect(restarted).not.toBe(first);
    const done = await settled(restarted);
    expect(done.extraction).toEqual({ documents: 2, withText: 0, withoutText: 2 });
  });
});
