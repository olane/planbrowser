import { describe, it, expect } from 'vitest';
import {
  buildSummary,
  extractMetrics,
  extractMetricsFromPages,
  metricAuthority,
  summariseDocuments,
  tallyComments,
} from './summary.js';
import type { ApplicationMeta, Comment } from '../types.js';

function meta(overrides: Partial<ApplicationMeta>): ApplicationMeta {
  return {
    reference: '24/00001/FUL',
    address: '1 Test Street',
    description: '',
    status: 'Awaiting decision',
    dates: {},
    documents: [],
    hasComments: false,
    scrapedAt: new Date(0).toISOString(),
    ...overrides,
  };
}

describe('extractMetrics', () => {
  it('pulls dwellings, storeys and floorspace from prose', () => {
    const metrics = extractMetrics(
      'Demolition of existing buildings and erection of 120 dwellings with 4500 sqm of commercial floorspace in a 5 storey building.',
    );
    expect(metrics['Dwellings']).toEqual({ value: '120' });
    expect(metrics['Storeys']).toEqual({ value: '5' });
    expect(metrics['Floorspace']).toEqual({ value: '4500 m²' });
  });

  it('reports cycle parking separately from car parking', () => {
    const metrics = extractMetrics('The scheme provides twelve cycle parking spaces and 40 car parking spaces.');
    expect(metrics['Cycle parking']).toEqual({ value: '12' });
    expect(metrics['Parking']).toEqual({ value: '40 spaces' });
  });

  it('does not invent metrics from unrelated numbers', () => {
    const metrics = extractMetrics('Erection of a single storey rear extension.');
    expect(metrics['Dwellings']).toBeUndefined();
    expect(metrics['Storeys']).toEqual({ value: '1' });
  });

  it('does not read a landscape cell’s minimum area as the scheme floorspace', () => {
    // 26/01872/OUT: the chip said "Floorspace 4500 m²", which is a Green and
    // Blue Infrastructure parameter-plan cell, not the scheme.
    const metrics = extractMetrics('Landscape character area 12 — min. area 4,500 m².');
    expect(metrics['Floorspace']).toBeUndefined();
  });

  it('does not read an application form threshold question as floorspace', () => {
    // 26/03623/HFUL: the form asks whether the works reach "100 square metres
    // gross internal area or above"; that is a question, not the scheme.
    const metrics = extractMetrics(
      'Does the application include new build development of 100 square metres gross internal area or above?',
    );
    expect(metrics['Floorspace']).toBeUndefined();
  });

  it('keeps the qualifier on the common outline phrasing', () => {
    const metrics = extractMetrics('Outline application for up to 1,000 residential dwellings.');
    expect(metrics['Dwellings']).toEqual({ value: 'up to 1,000' });
  });

  it('keeps both ends of a dwellings range', () => {
    const metrics = extractMetrics('Erection of 1,000–1,200 dwellings.');
    expect(metrics['Dwellings']).toEqual({ value: '1,000–1,200' });
  });

  it('prefers the proposed maximum over the existing baseline it rises from', () => {
    const metrics = extractMetrics(
      'The development would increase the total floorspace from approximately 234,846 m² (GEA) to a maximum of 771,000 m² (GEA).',
    );
    expect(metrics['Floorspace']).toEqual({ value: 'up to 771,000 m²' });
  });

  it('records the document and page a figure came from', () => {
    const metrics = extractMetrics('The development provides 4,500 m² of commercial floorspace.', {
      filename: 'Planning Statement.pdf',
      page: 7,
    });
    expect(metrics['Floorspace']).toEqual({
      value: '4,500 m²',
      source: { filename: 'Planning Statement.pdf', page: 7 },
    });
  });
});

describe('extractMetricsFromPages', () => {
  it('prefers the scheme figure from the report over a plot figure in a drawing', () => {
    const metrics = extractMetricsFromPages([
      {
        filename: 'Parameter Plan.pdf',
        page: 2,
        text: 'Plot A: 12,000 m² of floorspace.',
        authority: metricAuthority({ documentType: 'Drawings', description: 'PARAMETER PLAN' }),
      },
      {
        filename: 'Committee Report.pdf',
        page: 3,
        text: 'The development provides a total of 771,000 m² of floorspace, up from 234,846 m² existing.',
        authority: metricAuthority({ documentType: 'Committee Report', description: 'COMMITTEE REPORT' }),
      },
    ]);
    expect(metrics['Floorspace']).toEqual({
      value: '771,000 m²',
      source: { filename: 'Committee Report.pdf', page: 3 },
    });
  });

  it('leaves a metric out when only a drawing states it', () => {
    const metrics = extractMetricsFromPages([
      {
        filename: 'Parameter Plan.pdf',
        page: 1,
        text: 'Development zone A: maximum 4,500 m² of floorspace.',
        authority: metricAuthority({ documentType: 'Drawings', description: 'PARAMETER PLAN' }),
      },
    ]);
    expect(metrics['Floorspace']).toBeUndefined();
  });
});

describe('summariseDocuments', () => {
  it('reports the document mix rather than restating the description', () => {
    const points = summariseDocuments([
      { documentType: 'Drawings', description: 'PROPOSED SITE PLAN' },
      { documentType: 'Drawings', description: 'PROPOSED ELEVATIONS' },
      { documentType: 'Design and Access Statement', description: 'DESIGN AND ACCESS STATEMENT' },
      { documentType: 'Application Survey - Assessment - Statement', description: 'TRANSPORT ASSESSMENT' },
    ]);
    expect(points).toContain('2 drawings');
    expect(points).toContain('Design & Access Statement');
    expect(points).toContain('Transport Assessment');
  });

  it('returns no points for an application with no documents', () => {
    expect(summariseDocuments([])).toEqual([]);
  });
});

describe('buildSummary', () => {
  it('uses the description as the headline and reports the document mix', () => {
    const summary = buildSummary(
      meta({ description: 'Two storey rear extension.', furtherInformation: { 'Application Type': 'Householder' } }),
      [{ documentType: 'Drawings', description: 'PROPOSED REAR EXTENSION' }],
    );
    expect(summary.headline).toBe('Two storey rear extension.');
    expect(summary.points).toEqual(['1 drawing']);
    expect(summary.metrics['Storeys']).toEqual({ value: '2' });
  });
});

describe('tallyComments', () => {
  it('counts stances', () => {
    const comments: Comment[] = [
      { address: 'a', stance: 'Objection', date: '', text: '' },
      { address: 'b', stance: 'Support', date: '', text: '' },
      { address: 'c', stance: 'Neutral', date: '', text: '' },
      { address: 'd', stance: '', date: '', text: '' },
    ];
    expect(tallyComments(comments)).toEqual({ support: 1, object: 1, neutral: 2, total: 4 });
  });
});
