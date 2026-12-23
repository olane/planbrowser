import { describe, it, expect } from 'vitest';
import type { Page } from 'playwright';
import { parseRelatedApplications, scrapeRelatedApplications } from './related.js';

const BASE = 'https://applications.greatercambridgeplanning.org/online-applications';

const section = (title: string, items: string) => `
  <div id="Application">
    <h1>${title} <span>(${items ? 1 : 0})</span></h1>
    ${items ? `<ul>${items}</ul>` : ''}
  </div>`;

const item = (href: string, description: string, meta: string) => `
  <li>
    <a href="${href}">${description}</a>
    <p class="metaInfo"><span class="metaInfo">${meta}</span></p>
  </li>`;

const page = (applications: string, properties = '') => `
  <div id="relatedItems">
    ${section('Planning Applications', applications)}
    <div id="Appeal"><h1>Planning Appeals <span>(0)</span></h1></div>
    <div id="Enforcement"><h1>Planning Enforcements <span>(0)</span></h1></div>
    <div id="Property"><h1>Properties <span>(1)</span></h1><ul>${properties}</ul></div>
  </div>`;

describe('parseRelatedApplications', () => {
  it('reads the planning application and rebuilds a session-independent portal URL', () => {
    const html = page(
      item(
        '/online-applications/applicationDetails.do?previousCaseType=Application&keyVal=R41XHFDX0HK00&previousCaseNumber=21%2F05434%2FCOND29&activeTab=summary&previousKeyVal=SS1K0HDXHHV00',
        'Reserved Matters application for third housing phase',
        'Ref. No: 21/05434/REM <span class="divider">|</span> Status: Decided',
      ),
      '<li><a href="/online-applications/propertyDetails.do?keyVal=QYSYW1DX0DH00">Darwin Green One</a></li>',
    );

    expect(parseRelatedApplications(html, BASE)).toEqual([
      {
        reference: '21/05434/REM',
        description: 'Reserved Matters application for third housing phase',
        status: 'Decided',
        portalUrl: `${BASE}/applicationDetails.do?activeTab=summary&keyVal=R41XHFDX0HK00`,
      },
    ]);
  });

  it('keeps every application when there is more than one', () => {
    const html = page(
      [
        item(
          '/online-applications/applicationDetails.do?keyVal=AAA111&activeTab=summary',
          'Outline application',
          'Ref. No: 07/0003/OUT | Status: Decided',
        ),
        item(
          '/online-applications/applicationDetails.do?keyVal=BBB222&activeTab=summary',
          'Condition discharge',
          'Ref. No: 21/05434/COND1 | Status: Pending Consideration',
        ),
      ].join(''),
    );

    expect(parseRelatedApplications(html, BASE).map((r) => [r.reference, r.status])).toEqual([
      ['07/0003/OUT', 'Decided'],
      ['21/05434/COND1', 'Pending Consideration'],
    ]);
  });

  it('ignores properties, appeals and enforcements', () => {
    const html = `
      <div id="relatedItems">
        ${section('Planning Applications', '')}
        <div id="Appeal"><h1>Planning Appeals <span>(1)</span></h1>
          <ul><li><a href="/online-applications/appealDetails.do?keyVal=AP1">An appeal</a></li></ul>
        </div>
        <div id="Enforcement"><h1>Planning Enforcements <span>(1)</span></h1>
          <ul><li><a href="/online-applications/enforcementDetails.do?keyVal=EN1">An enforcement</a></li></ul>
        </div>
        <div id="Property"><h1>Properties <span>(1)</span></h1>
          <ul><li><a href="/online-applications/propertyDetails.do?keyVal=PR1">Street Record Windsor Road</a></li></ul>
        </div>
      </div>`;

    expect(parseRelatedApplications(html, BASE)).toEqual([]);
  });

  it('does not repeat an application listed twice', () => {
    const duplicate = item(
      '/online-applications/applicationDetails.do?keyVal=R41XHFDX0HK00&activeTab=summary',
      'Reserved Matters',
      'Ref. No: 21/05434/REM | Status: Decided',
    );

    expect(parseRelatedApplications(page(duplicate + duplicate), BASE)).toHaveLength(1);
  });

  it('ignores an Application block outside the related-items container', () => {
    const html = `<div id="Application"><ul>${item(
      '/online-applications/applicationDetails.do?keyVal=OUTSIDE1',
      'Not a related case',
      'Ref. No: 99/0001/FUL | Status: Decided',
    )}</ul></div>${page('')}`;

    expect(parseRelatedApplications(html, BASE)).toEqual([]);
  });

  it('drops an item with no reference metadata', () => {
    const html = page('<li><a href="/online-applications/applicationDetails.do?keyVal=NOMETA1">No metadata</a></li>');

    expect(parseRelatedApplications(html, BASE)).toEqual([]);
  });

  it('resolves a relative href against the tab URL', () => {
    const tabUrl = `${BASE}/applicationDetails.do?activeTab=relatedCases&keyVal=SS1K0HDXHHV00`;
    const html = page(
      item(
        'applicationDetails.do?keyVal=CCC333&activeTab=summary',
        'Condition discharge',
        'Ref. No: 21/05434/COND1 | Status: Decided',
      ),
    );

    expect(parseRelatedApplications(html, tabUrl)[0]?.portalUrl).toBe(
      `${BASE}/applicationDetails.do?activeTab=summary&keyVal=CCC333`,
    );
  });
});

describe('scrapeRelatedApplications', () => {
  it('reports a failed read as null, not as an empty tab', async () => {
    const failing = {
      goto: async () => {
        throw new Error('portal unavailable');
      },
      content: async () => '',
    } as unknown as Page;

    // Null keeps a previous scrape's links; an empty array would drop them.
    await expect(
      scrapeRelatedApplications(failing, `${BASE}/applicationDetails.do?activeTab=relatedCases`),
    ).resolves.toBeNull();
  });
});
