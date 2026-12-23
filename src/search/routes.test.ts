import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app.js';
import { buildPdf } from '../insights/__fixtures__/pdf.js';

const REF = '26/03198/FUL';

let tmpDir: string;
let server: Server;
let baseUrl: string;

function textUrl(filename: string, query = ''): string {
  return `${baseUrl}/api/applications/${encodeURIComponent(REF)}/documents/${encodeURIComponent(filename)}/text${query ? `?${query}` : ''}`;
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planbrowser-text-'));
  process.env.DOWNLOADS_DIR = tmpDir;

  const dir = path.join(tmpDir, 'cambridge', '26-03198-FUL');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'Statement.pdf'),
    buildPdf([
      {
        texts: [{ x: 50, y: 500, size: 12, str: 'The proposal includes twelve cycle parking spaces' }],
      },
    ]),
  );
  fs.writeFileSync(path.join(dir, 'Letter.doc'), Buffer.from('legacy word file'));
  fs.writeFileSync(
    path.join(dir, 'metadata.json'),
    JSON.stringify({
      reference: REF,
      authorityId: 'cambridge',
      address: '1 Mill Road',
      description: 'Redevelopment to provide 42 dwellings',
      status: 'Undecided',
      dates: {},
      hasComments: false,
      scrapedAt: '2026-09-01T00:00:00.000Z',
      documents: [
        {
          localFilename: 'Statement.pdf',
          datePublished: '01 Sep 2026',
          documentType: 'Reports',
          description: 'STATEMENT',
        },
        {
          localFilename: 'Letter.doc',
          datePublished: '01 Sep 2026',
          documentType: 'Comments',
          description: 'LEGACY',
        },
        {
          localFilename: 'Missing.pdf',
          datePublished: '01 Sep 2026',
          documentType: 'Reports',
          description: 'GONE',
        },
      ],
    }),
  );

  const app = createApp();
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  delete process.env.DOWNLOADS_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('GET /api/applications/:ref/documents/:filename/text', () => {
  it('returns a window with the total length and the next offset', async () => {
    const res = await fetch(textUrl('Statement.pdf', 'offset=0&limit=12'));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.text).toBe('The proposal');
    expect(body.offset).toBe(0);
    expect(body.limit).toBe(12);
    expect(body.nextOffset).toBe(12);
    expect(body.textAvailable).toBe(true);
    expect(body.total).toBeGreaterThan(12);
    expect(body.documentType).toBe('Reports');
  });

  it('continues from an offset', async () => {
    const res = await fetch(textUrl('Statement.pdf', 'offset=12&limit=10'));
    const body = await res.json();
    expect(body.text).toBe(' includes ');
    expect(body.nextOffset).toBe(22);
  });

  it('reports an unsupported file as having no text', async () => {
    const res = await fetch(textUrl('Letter.doc'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toBe('');
    expect(body.total).toBe(0);
    expect(body.textAvailable).toBe(false);
  });

  it('rejects a non-numeric or out-of-range limit', async () => {
    for (const query of ['limit=abc', 'limit=0', 'limit=50001', 'offset=-1']) {
      const res = await fetch(textUrl('Statement.pdf', query));
      expect({ query, status: res.status }).toEqual({ query, status: 400 });
    }
  });

  it('does not serve files outside the application directory', async () => {
    const traversal = await fetch(textUrl('..%2F..%2Fmetadata.json'));
    expect(traversal.status).toBe(404);

    const unknown = await fetch(textUrl('Other.pdf'));
    expect(unknown.status).toBe(404);
  });

  it('reports a listed document whose file is not on disk', async () => {
    const res = await fetch(textUrl('Missing.pdf'));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain('not on disk');
  });

  it('returns 404 for an unknown application', async () => {
    const res = await fetch(
      `${baseUrl}/api/applications/${encodeURIComponent('99/99999/NOPE')}/documents/${encodeURIComponent('Statement.pdf')}/text`,
    );
    expect(res.status).toBe(404);
  });

  it('opens the window at a query match', async () => {
    const res = await fetch(textUrl('Statement.pdf', 'limit=40&q=cycle%20parking'));
    const body = await res.json();
    expect(body.match).toEqual({ offset: 'The proposal includes twelve '.length, length: 'cycle parking'.length });
    expect(body.text).toContain('cycle parking');
  });
});

describe('GET /api/applications/:ref/documents/:filename/page/:page', () => {
  function pageUrl(filename: string, page: string, query = ''): string {
    return `${baseUrl}/api/applications/${encodeURIComponent(REF)}/documents/${encodeURIComponent(filename)}/page/${page}${query ? `?${query}` : ''}`;
  }

  it('returns the page as a PNG with the page count', async () => {
    const res = await fetch(pageUrl('Statement.pdf', '1'));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/png');
    expect(res.headers.get('x-page-count')).toBe('1');
    const png = Buffer.from(await res.arrayBuffer());
    expect(png.subarray(0, 4).toString('hex')).toBe('89504e47');
  });

  it('rejects a page the document does not have', async () => {
    const res = await fetch(pageUrl('Statement.pdf', '2'));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain('out of range');
  });

  it('rejects an invalid page or width', async () => {
    for (const url of [
      pageUrl('Statement.pdf', '0'),
      pageUrl('Statement.pdf', 'abc'),
      pageUrl('Statement.pdf', '1', 'width=100'),
      pageUrl('Statement.pdf', '1', 'width=5000'),
    ]) {
      expect({ url, status: (await fetch(url)).status }).toEqual({ url, status: 400 });
    }
  });

  it('rejects a crop that is not a box on the page', async () => {
    for (const crop of ['nope', '0.5,0.5,0.6,0.5', '0,0,0,0.5', '0.5,0.5,0.5', '-0.1,0,0.5,0.5']) {
      const url = pageUrl('Statement.pdf', '1', `crop=${encodeURIComponent(crop)}`);
      expect({ crop, status: (await fetch(url)).status }).toEqual({ crop, status: 400 });
    }
  });

  it('crops a region and keeps the requested width', async () => {
    const pngWidth = (png: Buffer) => png.readUInt32BE(16);
    const pngHeight = (png: Buffer) => png.readUInt32BE(20);

    const full = Buffer.from(await (await fetch(pageUrl('Statement.pdf', '1', 'width=600'))).arrayBuffer());
    // A crop is rendered at the width the region needs to stay 600px wide, so the
    // region keeps its detail instead of shrinking with the page.
    const strip = Buffer.from(
      await (await fetch(pageUrl('Statement.pdf', '1', 'width=600&crop=0,0,1,0.5'))).arrayBuffer(),
    );
    const whole = Buffer.from(
      await (await fetch(pageUrl('Statement.pdf', '1', 'width=600&crop=0,0,1,1'))).arrayBuffer(),
    );

    expect(pngWidth(full)).toBe(600);
    expect(pngWidth(strip)).toBe(600);
    expect(pngWidth(whole)).toBe(600);
    expect(pngHeight(whole)).toBe(pngHeight(full));
    expect(pngHeight(strip)).toBeLessThan(pngHeight(full));
    expect(strip.length).toBeLessThan(full.length);
    expect(strip.equals(full)).toBe(false);
  });

  it('keeps the requested width for a crop narrower than the page', async () => {
    // Rendering at the requested width and then cropping would return 150px here.
    const res = await fetch(pageUrl('Statement.pdf', '1', 'width=600&crop=0.5,0,0.25,1'));
    expect(res.status).toBe(200);
    const png = Buffer.from(await res.arrayBuffer());
    expect(png.readUInt32BE(16)).toBe(600);
  });

  it('refuses a crop too narrow to return at the requested width', async () => {
    const res = await fetch(pageUrl('Statement.pdf', '1', 'width=2400&crop=0,0,0.05,0.05'));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('4000');
  });

  it('only renders PDFs listed in the application', async () => {
    expect((await fetch(pageUrl('Letter.doc', '1'))).status).toBe(400);
    expect((await fetch(pageUrl('Other.pdf', '1'))).status).toBe(404);
  });

  it('reports a listed document whose file is not on disk', async () => {
    const res = await fetch(pageUrl('Missing.pdf', '1'));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain('not on disk');
  });
});

describe('GET /api/applications/:ref/documents/search', () => {
  it('returns 404 for an unknown application', async () => {
    const res = await fetch(
      `${baseUrl}/api/applications/${encodeURIComponent('99/99999/NOPE')}/documents/search?q=anything`,
    );
    expect(res.status).toBe(404);
  });
});
