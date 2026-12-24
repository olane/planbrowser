import { describe, it, expect } from 'vitest';
import type { DocumentMeta } from './types.js';
import { rankKeyDocuments } from './keyDocuments.js';

function doc(description: string, overrides: Partial<DocumentMeta> = {}): DocumentMeta {
  return {
    localFilename: `${description}.pdf`,
    datePublished: '18 May 2026',
    documentType: 'Application Information',
    description,
    ...overrides,
  };
}

describe('rankKeyDocuments', () => {
  it('puts a current revision above a superseded copy, even when the superseded copy is newer', () => {
    const ranked = rankKeyDocuments([
      doc('SUPERSEDED DESIGN CODE', { datePublished: '01 Sep 2026' }),
      doc('DESIGN CODE', { datePublished: '01 Aug 2026' }),
      doc('DECISION NOTICE', {
        documentType: 'Application Decision Notice',
        datePublished: '01 Jul 2026',
      }),
    ]);

    expect(ranked.map((entry) => entry.filename)).toEqual(['DECISION NOTICE.pdf', 'DESIGN CODE.pdf']);
    expect(ranked[1].reason).toContain('current revision');
    expect(ranked[1].alternatives.map((alt) => alt.filename)).toEqual(['SUPERSEDED DESIGN CODE.pdf']);
  });

  it('collapses three parts of one document into one row and keeps the parts reachable', () => {
    const ranked = rankKeyDocuments([
      doc('DESIGN AND ACCESS STATEMENT PART 1', { documentType: 'Design and Access Statement' }),
      doc('DESIGN AND ACCESS STATEMENT PART 2', { documentType: 'Design and Access Statement' }),
      doc('DESIGN AND ACCESS STATEMENT PART 3', { documentType: 'Design and Access Statement' }),
      doc('COMMITTEE REPORT', { documentType: 'Application Committee / Delegated Report' }),
    ]);

    expect(ranked.map((entry) => entry.filename)).toEqual([
      'COMMITTEE REPORT.pdf',
      'DESIGN AND ACCESS STATEMENT PART 1.pdf',
    ]);
    expect(ranked[1].reason).toContain('part 1 of 3');
    expect(ranked[1].alternatives.map((alt) => alt.filename)).toEqual([
      'DESIGN AND ACCESS STATEMENT PART 2.pdf',
      'DESIGN AND ACCESS STATEMENT PART 3.pdf',
    ]);
  });

  it('treats same-date parts as one revision and picks the first part', () => {
    const ranked = rankKeyDocuments([
      doc('SUPERSEDED DESIGN AND ACCESS STATEMENT', {
        localFilename: '18 May 2026 - Design and Access Statement - DESIGN AND ACCESS STATEMENT PART 1.pdf',
        documentType: 'Design and Access Statement',
      }),
      doc('SUPERSEDED DESIGN AND ACCESS STATEMENT', {
        localFilename: '18 May 2026 - Design and Access Statement - DESIGN AND ACCESS STATEMENT PART 2.pdf',
        documentType: 'Design and Access Statement',
      }),
      doc('DESIGN AND ACCESS STATEMENT PART 3', {
        localFilename: '18 May 2026 - Design and Access Statement - DESIGN AND ACCESS STATEMENT PART 3.pdf',
        documentType: 'Design and Access Statement',
      }),
      doc('SUPERSEDED DESIGN AND ACCESS STATEMENT', {
        localFilename: '08 Sep 2026 - Design and Access Statement - DESIGN AND ACCESS STATEMENT.pdf',
        datePublished: '08 Sep 2026',
        documentType: 'Design and Access Statement',
      }),
    ]);

    expect(ranked[0].filename).toContain('PART 1');
    expect(ranked[0].description).toBe('DESIGN AND ACCESS STATEMENT PART 1');
    expect(ranked[0].reason).toContain('part 1 of 3');
    expect(ranked[0].reason).toContain('1 earlier version');
    expect(ranked[0].alternatives).toHaveLength(3);
  });

  it('counts every older document, not only the ones the portal marks superseded', () => {
    const ranked = rankKeyDocuments([
      doc('DESIGN CODE PART 1', { datePublished: '28 Sep 2026' }),
      doc('DESIGN CODE PART 2', { datePublished: '28 Sep 2026' }),
      doc('DESIGN CODES', { datePublished: '08 Sep 2026' }),
      doc('SUPERSEDED DESIGN CODE', {
        localFilename: '18 May 2026 - Application Information - DESIGN CODES PART 1.pdf',
      }),
      doc('SUPERSEDED DESIGN CODE', {
        localFilename: '18 May 2026 - Application Information - DESIGN CODES PART 2.pdf',
      }),
    ]);

    expect(ranked[0].filename).toBe('DESIGN CODE PART 1.pdf');
    expect(ranked[0].reason).toContain('part 1 of 2');
    expect(ranked[0].reason).toContain('3 earlier versions');
    expect(ranked[0].alternatives).toHaveLength(4);
  });

  it('includes the transport assessment and environmental statement, ordered above a heritage statement', () => {
    const ranked = rankKeyDocuments([
      doc('HERITAGE STATEMENT'),
      doc('TRANSPORT ASSESSMENT (PART 1 OF 2)'),
      doc('TRANSPORT ASSESSMENT (PART 2 OF 2)'),
      doc('ENVIRONMENTAL STATEMENT VOLUME 1'),
      doc('FEE CALCULATION'),
    ]);

    expect(ranked.map((entry) => entry.filename)).toEqual([
      'ENVIRONMENTAL STATEMENT VOLUME 1.pdf',
      'TRANSPORT ASSESSMENT (PART 1 OF 2).pdf',
      'HERITAGE STATEMENT.pdf',
    ]);
    expect(ranked[0].reason).toContain('environmental impact');
    expect(ranked[1].reason).toContain('transport');
    expect(ranked[2].reason).toContain('heritage');
  });

  it('includes a section 106 heads of terms agreement', () => {
    const ranked = rankKeyDocuments([doc('SECTION 106 HEADS OF TERMS'), doc('FEE CALCULATION')]);

    expect(ranked.map((entry) => entry.filename)).toEqual(['SECTION 106 HEADS OF TERMS.pdf']);
    expect(ranked[0].reason).toContain('planning obligations');
  });

  it('keeps distinct parameter plans apart while collapsing a newer revision of one plan', () => {
    const ranked = rankKeyDocuments([
      doc('MAXIMUM HEIGHTS PARAMETER PLAN', { documentType: 'Drawings', datePublished: '07 Sep 2026' }),
      doc('AMENDED HEIGHTS PARAMETER PLAN', { documentType: 'Drawings', datePublished: '28 Sep 2026' }),
      doc('LAYOUT PARAMETER PLAN', { documentType: 'Drawings', datePublished: '07 Sep 2026' }),
    ]);

    expect(ranked.map((entry) => entry.filename)).toEqual([
      'AMENDED HEIGHTS PARAMETER PLAN.pdf',
      'LAYOUT PARAMETER PLAN.pdf',
    ]);
    expect(ranked[0].alternatives.map((alt) => alt.filename)).toEqual(['MAXIMUM HEIGHTS PARAMETER PLAN.pdf']);
  });

  it('promotes a drawing that holds a selected insight image, and leaves other drawings out', () => {
    const docs = [
      doc('PROPOSED SITE PLAN', { documentType: 'Drawings' }),
      doc('SIDE ELEVATION', { documentType: 'Drawings' }),
    ];

    expect(rankKeyDocuments(docs)).toEqual([]);
    const ranked = rankKeyDocuments(docs, { visualDocuments: new Set(['PROPOSED SITE PLAN.pdf']) });
    expect(ranked.map((entry) => entry.filename)).toEqual(['PROPOSED SITE PLAN.pdf']);
    expect(ranked[0].reason).toContain('selected plans or renders');
  });
});
