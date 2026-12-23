import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearInventory,
  getApplicationDir,
  getApplications,
  getApplication,
  readInventory,
  saveApplicationMeta,
  saveInventory,
} from './storage.js';
import { setFlags } from './userData.js';
import type { ApplicationInventory, ApplicationMeta } from './types.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planbrowser-storage-'));
  process.env.DOWNLOADS_DIR = tmpDir;
});

afterEach(() => {
  delete process.env.DOWNLOADS_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function meta(reference: string, authorityId?: string): ApplicationMeta {
  return {
    reference,
    authorityId,
    address: '1 High Street',
    description: 'Erection of a shed',
    status: 'Pending',
    dates: {},
    documents: [],
    hasComments: false,
    scrapedAt: '2024-01-01T00:00:00.000Z',
  };
}

function writeMeta(relDir: string, value: ApplicationMeta): void {
  fs.mkdirSync(path.join(tmpDir, relDir), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, relDir, 'metadata.json'), JSON.stringify(value, null, 2));
}

describe('getApplicationDir', () => {
  it('namespaces by authority and normalises the reference', () => {
    expect(getApplicationDir('24/00123/FUL', 'cambridge')).toBe(path.join(tmpDir, 'cambridge', '24-00123-FUL'));
  });

  it('defaults to the cambridge authority', () => {
    expect(getApplicationDir('24/00123/FUL')).toBe(path.join(tmpDir, 'cambridge', '24-00123-FUL'));
  });
});

describe('saveApplicationMeta / getApplication', () => {
  it('round-trips metadata for a namespaced authority', () => {
    saveApplicationMeta('24/00123/FUL', meta('24/00123/FUL', 'cambridge'), 'cambridge');
    const app = getApplication('24/00123/FUL', 'cambridge');
    expect(app?.reference).toBe('24/00123/FUL');
    expect(app?.address).toBe('1 High Street');
  });

  it('finds an application without a known authority', () => {
    saveApplicationMeta('24/00123/FUL', meta('24/00123/FUL', 'cambridge'), 'cambridge');
    expect(getApplication('24/00123/FUL')?.reference).toBe('24/00123/FUL');
  });

  it('attaches a custom name from the user state', () => {
    saveApplicationMeta('24/00123/FUL', meta('24/00123/FUL', 'cambridge'), 'cambridge');
    setFlags('24/00123/FUL', 'cambridge', { customName: 'Corner plot' });
    expect(getApplication('24/00123/FUL', 'cambridge')?.customName).toBe('Corner plot');
    expect(getApplications()[0]?.customName).toBe('Corner plot');
  });

  it('returns null for an unknown reference', () => {
    expect(getApplication('99/99999/NOPE')).toBeNull();
  });

  it('dedupes documents with the same localFilename when saving', () => {
    const app = meta('24/00123/FUL', 'cambridge');
    app.documents = [
      { localFilename: 'a.pdf', datePublished: '01 Jan 2026', documentType: 'Drawings', description: 'A' },
      { localFilename: 'a.pdf', datePublished: '01 Jan 2026', documentType: 'Drawings', description: 'A' },
      { localFilename: 'b.pdf', datePublished: '02 Jan 2026', documentType: 'Drawings', description: 'B' },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    const stored = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'cambridge', '24-00123-FUL', 'metadata.json'), 'utf-8'),
    );
    expect(stored.documents.map((d: { localFilename: string }) => d.localFilename)).toEqual(['a.pdf', 'b.pdf']);
  });

  it('dedupes documents with the same localFilename when reading', () => {
    const app = meta('24/00123/FUL', 'cambridge');
    app.documents = [
      { localFilename: 'a.pdf', datePublished: '01 Jan 2026', documentType: 'Drawings', description: 'A' },
      { localFilename: 'a.pdf', datePublished: '01 Jan 2026', documentType: 'Drawings', description: 'A' },
    ];
    writeMeta(path.join('cambridge', '24-00123-FUL'), app);
    const got = getApplication('24/00123/FUL', 'cambridge');
    expect(got?.documents.map((d) => d.localFilename)).toEqual(['a.pdf']);
  });
});

describe('getApplications', () => {
  it('lists applications in the legacy flat layout', () => {
    writeMeta('24-0001-FUL', meta('24/0001/FUL'));
    const apps = getApplications();
    expect(apps.map((a) => a.reference)).toEqual(['24/0001/FUL']);
  });

  it('lists applications in the namespaced layout', () => {
    writeMeta(path.join('cambridge', '24-0001-FUL'), meta('24/0001/FUL', 'cambridge'));
    writeMeta(path.join('cambridge', '24-0002-FUL'), meta('24/0002/FUL', 'cambridge'));
    const apps = getApplications();
    expect(apps.map((a) => a.reference).sort()).toEqual(['24/0001/FUL', '24/0002/FUL']);
  });

  it('returns an empty list when there are no downloads', () => {
    expect(getApplications()).toEqual([]);
  });
});

describe('inventory', () => {
  function inventory(reference: string, authorityId: string): ApplicationInventory {
    return {
      reference,
      authorityId,
      address: '1 High Street',
      description: 'Erection of a shed',
      status: 'Pending',
      dates: {},
      listedAt: '2024-01-01T00:00:00.000Z',
      documents: [
        {
          localFilename: '01 Jan 2024 - Drawings - SITE PLAN.pdf',
          datePublished: '01 Jan 2024',
          documentType: 'Drawings',
          description: 'SITE PLAN',
        },
      ],
    };
  }

  it('round-trips a list and leaves the application out of the library', () => {
    saveInventory(inventory('26/03198/FUL', 'cambridge'));

    expect(readInventory('26/03198/FUL', 'cambridge')?.documents).toHaveLength(1);
    // The reference is enough when no authority is named.
    expect(readInventory('26/03198/FUL')?.authorityId).toBe('cambridge');
    // Listing is not downloading: the library still has nothing.
    expect(getApplications()).toEqual([]);
    expect(getApplication('26/03198/FUL')).toBeNull();
  });

  it('does not answer for another authority when one is named', () => {
    saveInventory(inventory('26/03198/FUL', 'cambridge'));

    // The same reference exists in several authorities, so a scoped read must
    // not fall through to another authority's directory.
    expect(readInventory('26/03198/FUL', 'fenland')).toBeNull();
  });

  it('drops the list when a download supersedes it', () => {
    saveInventory(inventory('26/03198/FUL', 'cambridge'));
    clearInventory('26/03198/FUL', 'cambridge');

    expect(readInventory('26/03198/FUL', 'cambridge')).toBeNull();
    // Clearing an absent list is not an error.
    expect(() => clearInventory('26/03999/FUL', 'cambridge')).not.toThrow();
  });
});
