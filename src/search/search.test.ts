import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { searchApplicationDocuments } from './search.js';
import { readDocumentText } from './text.js';
import { extractDocumentText } from './extract.js';
import { saveApplicationMeta } from '../storage.js';
import { buildPdf } from '../insights/__fixtures__/pdf.js';
import type { ApplicationMeta } from '../types.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'planbrowser-search-'));
  process.env.DOWNLOADS_DIR = tmpDir;
});

afterEach(() => {
  delete process.env.DOWNLOADS_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function meta(reference: string): ApplicationMeta {
  return {
    reference,
    authorityId: 'cambridge',
    address: '1 High Street',
    description: 'Erection of a shed',
    status: 'Pending',
    dates: {},
    documents: [],
    hasComments: false,
    scrapedAt: '2024-01-01T00:00:00.000Z',
  };
}

// A minimal but valid one-page PDF with the given text, so extraction can be
// exercised without committing a binary fixture.
function minimalPdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const parts = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  parts.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

function writeDoc(reference: string, filename: string, contents: Buffer): void {
  const dir = path.join(tmpDir, 'cambridge', reference.replaceAll('/', '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), contents);
}

describe('extractDocumentText', () => {
  it('returns null for unsupported file types', async () => {
    await expect(extractDocumentText('/tmp/whatever.doc')).resolves.toBeNull();
    await expect(extractDocumentText('/tmp/whatever.jpg')).resolves.toBeNull();
  });

  it('extracts text from a PDF', async () => {
    const file = path.join(tmpDir, 'sample.pdf');
    fs.writeFileSync(file, minimalPdf('Hello searchable world'));
    await expect(extractDocumentText(file)).resolves.toBe('Hello searchable world');
  });
});

describe('searchApplicationDocuments', () => {
  it('returns null for an unknown reference', async () => {
    await expect(searchApplicationDocuments('99/99999/NOPE', 'cambridge', 'foo')).resolves.toBeNull();
  });

  it('returns no hits for a blank query', async () => {
    saveApplicationMeta('24/00123/FUL', meta('24/00123/FUL'), 'cambridge');
    const result = await searchApplicationDocuments('24/00123/FUL', 'cambridge', '   ');
    expect(result?.hits).toEqual([]);
  });

  it('extracts PDFs lazily, caches, and returns ranked hits with snippets', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      { localFilename: 'Plan.pdf', datePublished: '01 Jan 2026', documentType: 'Drawings', description: 'Site Plan' },
      {
        localFilename: 'Report.pdf',
        datePublished: '02 Jan 2026',
        documentType: 'Reports',
        description: 'Ecology Report',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    writeDoc('24/00123/FUL', 'Plan.pdf', minimalPdf('No trees here'));
    writeDoc(
      '24/00123/FUL',
      'Report.pdf',
      minimalPdf('This report discusses trees and more trees and even more trees'),
    );

    const { hits, extraction } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'trees'))!;
    // Ranked by occurrence count: the report (3 matches) precedes the plan (1).
    expect(hits.map((h) => h.filename)).toEqual(['Report.pdf', 'Plan.pdf']);
    expect(hits[0]!.snippet.match).toBe('trees');
    expect(hits[0]!.snippet.before).toBe('This report discusses ');
    expect(hits[0]!.matches).toBe(3);
    expect(hits[0]!.offset).toBe('This report discusses '.length);
    expect(extraction).toEqual({ documents: 2, withText: 2, withoutText: 0 });

    // The cache is now on disk, so a second search does not re-extract.
    const cache = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'cambridge', '24-00123-FUL', 'search-text.json'), 'utf-8'),
    );
    expect(cache.documents['Report.pdf'].text).toContain('trees');
    expect(cache.documents['Plan.pdf'].text).toBe('No trees here');
  });

  it('uses a fresh cache entry instead of re-extracting', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      { localFilename: 'Doc.pdf', datePublished: '01 Jan 2026', documentType: 'Reports', description: 'Doc' },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    const dir = path.join(tmpDir, 'cambridge', '24-00123-FUL');
    const filePath = path.join(dir, 'Doc.pdf');
    fs.writeFileSync(filePath, minimalPdf('actual file text'));
    const stat = fs.statSync(filePath);
    fs.writeFileSync(
      path.join(dir, 'search-text.json'),
      JSON.stringify({
        version: 1,
        documents: { 'Doc.pdf': { text: 'contains the needle right here', mtimeMs: stat.mtimeMs, size: stat.size } },
      }),
    );

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'needle'))!;
    expect(hits).toHaveLength(1);
    expect(hits[0]!.snippet.match).toBe('needle');
    // The on-disk text does not contain the cached text, proving the cache was
    // trusted rather than re-extracting.
    expect((await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'actual'))!.hits).toEqual([]);
  });

  it('re-extracts a file whose contents change after it was cached', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      { localFilename: 'Doc.pdf', datePublished: '01 Jan 2026', documentType: 'Reports', description: 'Doc' },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    writeDoc('24/00123/FUL', 'Doc.pdf', minimalPdf('first version'));

    expect(
      (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'first'))!.hits.map((h) => h.filename),
    ).toEqual(['Doc.pdf']);
    expect((await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'second'))!.hits).toEqual([]);

    // Replace the file with new content under the same filename.
    writeDoc('24/00123/FUL', 'Doc.pdf', minimalPdf('second version'));

    expect(
      (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'second'))!.hits.map((h) => h.filename),
    ).toEqual(['Doc.pdf']);
    expect((await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'first'))!.hits).toEqual([]);
  });

  it('finds a document by its description when the sheet has no text', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      {
        localFilename: '13 Jan 2014 - Drawings - 2014-042 - HIGHWAY IMPROVEMENTS.pdf',
        datePublished: '13 Jan 2014',
        documentType: 'Drawings',
        description: '2014-042 - HIGHWAY IMPROVEMENTS TO WINDSOR ROAD',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    // No file on disk: a scanned sheet extracts no text at all.

    const { hits, extraction } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'Windsor Road'))!;
    expect(extraction).toEqual({ documents: 1, withText: 0, withoutText: 1 });
    expect(hits).toHaveLength(1);
    expect(hits[0]!.matchedIn).toBe('description');
    // The snippet quotes the description as the council filed it.
    expect(hits[0]!.snippet.match).toBe('WINDSOR ROAD');
  });

  it('finds a document by its filename when the description does not name the term', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      {
        localFilename: '02 Feb 2026 - Drawings - CYCLEWAY PROPOSALS - REVISION C.pdf',
        datePublished: '02 Feb 2026',
        documentType: 'Drawings',
        description: 'GENERAL ARRANGEMENTS',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    writeDoc('24/00123/FUL', '02 Feb 2026 - Drawings - CYCLEWAY PROPOSALS - REVISION C.pdf', minimalPdf('Key plan'));

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'cycleway'))!;
    expect(hits.map((h) => [h.filename, h.matchedIn])).toEqual([
      ['02 Feb 2026 - Drawings - CYCLEWAY PROPOSALS - REVISION C.pdf', 'filename'],
    ]);
  });

  it('ranks a document that contains the term above one that only names it', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      {
        localFilename: 'A - Drawings - WINDSOR ROAD CYCLEWAY.pdf',
        datePublished: '01 Feb 2026',
        documentType: 'Drawings',
        description: 'WINDSOR ROAD CYCLEWAY',
      },
      {
        localFilename: 'B - Report.pdf',
        datePublished: '01 Feb 2026',
        documentType: 'Reports',
        description: 'Cover letter',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    writeDoc('24/00123/FUL', 'A - Drawings - WINDSOR ROAD CYCLEWAY.pdf', minimalPdf('Legend only'));
    writeDoc('24/00123/FUL', 'B - Report.pdf', minimalPdf('Works on Windsor Road start in May'));

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'Windsor Road'))!;
    expect(hits.map((h) => h.filename)).toEqual(['B - Report.pdf', 'A - Drawings - WINDSOR ROAD CYCLEWAY.pdf']);
    expect(hits[0]!.matchedIn).toBeUndefined();
    expect(hits[1]!.matchedIn).toBe('description');
  });

  it('does not match the date or type that a generated filename is built from', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      {
        localFilename: '13 Jan 2026 - Drawings - SITE PLAN.pdf',
        datePublished: '13 Jan 2026',
        documentType: 'Drawings',
        description: 'SITE PLAN',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    writeDoc('24/00123/FUL', '13 Jan 2026 - Drawings - SITE PLAN.pdf', minimalPdf('Legend and key'));

    // The date and the document type prefix every filename filed that day or
    // under that type, so matching them would return the whole pack.
    expect((await searchApplicationDocuments('24/00123/FUL', 'cambridge', '2026'))!.hits).toEqual([]);
    expect((await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'drawings'))!.hits).toEqual([]);
    expect((await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'site plan'))!.hits).toHaveLength(1);
  });

  it('reports where a title match sits in the field it matched', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      {
        localFilename: '01 Jan 2026 - Drawings - PRELIMINARY SITE PLAN.pdf',
        datePublished: '01 Jan 2026',
        documentType: 'Drawings',
        description: 'PRELIMINARY SITE PLAN',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'plan'))!;
    expect(hits[0]!.matchedIn).toBe('description');
    expect(hits[0]!.offset).toBe('PRELIMINARY SITE '.length);
  });

  it('does not return a stale cache entry for a document that has gone', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      { localFilename: 'Kept.pdf', datePublished: '01 Jan 2026', documentType: 'Reports', description: 'Kept' },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    const dir = path.join(tmpDir, 'cambridge', '24-00123-FUL');
    writeDoc('24/00123/FUL', 'Kept.pdf', minimalPdf('kept text'));
    // A cache entry left behind by a document that is no longer in the
    // application (or on disk).
    fs.writeFileSync(
      path.join(dir, 'search-text.json'),
      JSON.stringify({
        version: 1,
        documents: { 'Deleted.pdf': { text: 'needle in a deleted file', mtimeMs: 1, size: 1 } },
      }),
    );

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'needle'))!;
    expect(hits).toEqual([]);
  });

  it('skips absent files and caches unsupported types as empty', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      { localFilename: 'Missing.pdf', datePublished: '01 Jan 2026', documentType: 'Drawings', description: 'Gone' },
      { localFilename: 'Letter.doc', datePublished: '02 Jan 2026', documentType: 'Comments', description: 'Legacy' },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    // Only the unsupported .doc is present on disk.
    writeDoc('24/00123/FUL', 'Letter.doc', Buffer.from('whatever'));

    const result = await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'anything');
    expect(result!.hits).toEqual([]);
    expect(result!.extraction).toEqual({ documents: 2, withText: 0, withoutText: 2 });

    const cache = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'cambridge', '24-00123-FUL', 'search-text.json'), 'utf-8'),
    );
    expect(cache.documents['Missing.pdf']).toBeUndefined();
    expect(cache.documents['Letter.doc'].text).toBe('');
  });
});

describe('drawing numbers', () => {
  function setupSheet(text: string): void {
    const app = meta('24/00123/FUL');
    app.documents = [
      { localFilename: 'Sheet.pdf', datePublished: '01 Jan 2026', documentType: 'Drawings', description: 'SHEET' },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    writeDoc('24/00123/FUL', 'Sheet.pdf', minimalPdf(text));
  }

  it('resolves a citation with extra context to the sheet that carries the number', async () => {
    setupSheet('Proposed access. Drawing 23006/002 Rev B.');

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'KMC 23006/002'))!;
    expect(hits).toHaveLength(1);
    expect(hits[0]!.drawingNumber).toBe('23006/002 Rev B');
    expect(hits[0]!.snippet.match).toBe('23006/002 Rev B');
    expect(hits[0]!.offset).toBe('Proposed access. Drawing '.length);
  });

  it('ignores the word a title block puts before the number', async () => {
    setupSheet('SHEET 23006/002 Rev B PROPOSED ACCESS');

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'KMC 23006/002'))!;
    expect(hits.map((hit) => hit.drawingNumber)).toEqual(['23006/002 Rev B']);
  });

  it('matches a coded sheet number regardless of spacing and case', async () => {
    setupSheet('25022-KMC-HGN-XX-DR-CH-0101 Proposed junction');

    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', '25022 kmc hgn xx dr ch 0101'))!;
    expect(hits.map((hit) => hit.drawingNumber)).toEqual(['25022-KMC-HGN-XX-DR-CH-0101']);
  });

  it('does not treat dates, financial years or directives as drawing numbers', async () => {
    setupSheet('Received 2026-01-02. The 2024/25 accounts cite directive 2011/92/EU.');

    for (const query of ['2026 01 02', '2024 25', '2011 92']) {
      const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', query))!;
      expect({ query, hits }).toEqual({ query, hits: [] });
    }
  });
});

describe('readDocumentText', () => {
  function setupStatement(text: string): { dir: string; doc: ApplicationMeta['documents'][number] } {
    const app = meta('24/00123/FUL');
    app.documents = [
      {
        localFilename: 'Statement.pdf',
        datePublished: '01 Jan 2026',
        documentType: 'Reports',
        description: 'Statement',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    writeDoc('24/00123/FUL', 'Statement.pdf', minimalPdf(text));
    return { dir: path.join(tmpDir, 'cambridge', '24-00123-FUL'), doc: app.documents[0]! };
  }

  it('returns the requested window, the total length and the next offset', async () => {
    const { dir, doc } = setupStatement('The proposal includes twelve cycle parking spaces');

    const full = await readDocumentText(dir, doc, 0, 1000);
    expect(full?.text).toBe('The proposal includes twelve cycle parking spaces');

    const first = await readDocumentText(dir, doc, 0, 12);
    expect(first).toEqual({
      text: 'The proposal',
      total: full!.total,
      offset: 0,
      limit: 12,
      nextOffset: 12,
    });

    // Asymmetric window: an off-by-one in either bound shows up here.
    const second = await readDocumentText(dir, doc, 12, 10);
    expect(second).toEqual({
      text: ' includes ',
      total: full!.total,
      offset: 12,
      limit: 10,
      nextOffset: 22,
    });
  });

  it('clamps an offset past the end and omits nextOffset', async () => {
    const { dir, doc } = setupStatement('short statement');
    const total = 15;

    const window = await readDocumentText(dir, doc, total + 5, 10);
    expect(window).toEqual({ text: '', total, offset: total, limit: 10 });
  });

  it('opens a window just before a query match and reports where it is', async () => {
    const app = meta('24/00123/FUL');
    app.documents = [
      {
        localFilename: 'Statement.pdf',
        datePublished: '01 Jan 2026',
        documentType: 'Reports',
        description: 'Statement',
      },
    ];
    saveApplicationMeta('24/00123/FUL', app, 'cambridge');
    const filler = Array.from({ length: 8 }, (_, line) => ({
      x: 50,
      y: 700 - line * 20,
      size: 12,
      str: 'alpha '.repeat(8).trim(),
    }));
    writeDoc(
      '24/00123/FUL',
      'Statement.pdf',
      buildPdf([{ texts: [...filler, { x: 50, y: 500, size: 12, str: 'the Camcycle response' }] }]),
    );

    const dir = path.join(tmpDir, 'cambridge', '24-00123-FUL');
    const window = await readDocumentText(dir, app.documents[0]!, 0, 100, 'camcycle');
    const match = window!.match!;
    expect(match.length).toBe(8);
    expect(match.offset).toBeGreaterThan(25);
    // A 100-character window keeps a quarter of itself as context before the hit.
    expect(window!.offset).toBe(match.offset - 25);
    expect(window!.text).toContain('Camcycle');
  });

  it('reports no match without returning a window', async () => {
    const { dir, doc } = setupStatement('The proposal includes twelve cycle parking spaces');

    const window = await readDocumentText(dir, doc, 0, 100, 'Camcycle');
    expect(window!.match).toBeNull();
    expect(window!.text).toBe('');
    expect(window!.total).toBe('The proposal includes twelve cycle parking spaces'.length);
  });

  it('returns null when the document file is absent', async () => {
    const { dir, doc } = setupStatement('present');
    await expect(readDocumentText(dir, { ...doc, localFilename: 'Gone.pdf' }, 0, 10)).resolves.toBeNull();
  });

  it('writes the shared search cache, so a later search needs no re-extraction', async () => {
    const { dir, doc } = setupStatement('The proposal includes twelve cycle parking spaces');

    await readDocumentText(dir, doc, 0, 10);
    const cache = JSON.parse(fs.readFileSync(path.join(dir, 'search-text.json'), 'utf-8'));
    expect(cache.documents['Statement.pdf'].text).toBe('The proposal includes twelve cycle parking spaces');

    // "twelve" sits beyond the window that was read, proving the whole document
    // was cached rather than just the slice.
    const { hits } = (await searchApplicationDocuments('24/00123/FUL', 'cambridge', 'twelve'))!;
    expect(hits.map((hit) => hit.filename)).toEqual(['Statement.pdf']);
  });
});
