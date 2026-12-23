import * as cheerio from 'cheerio';
import type { Page } from 'playwright';
import type { RelatedApplication } from './types.js';

// Parse the Related Cases tab. Idox groups related items by case type under
// #relatedItems; only the Planning Applications section links to other
// applications (properties, appeals and enforcements are separate records with
// their own pages and no application reference), so only that section is read.
//
// The portal's links carry previousCaseType/previousCaseNumber/previousKeyVal
// parameters that only work within the browsing session that produced them.
// keyVal identifies the target application and is stable, so rebuild a canonical
// summary URL from it.
export function parseRelatedApplications(html: string, baseUrl: string): RelatedApplication[] {
  const $ = cheerio.load(html);
  const related: RelatedApplication[] = [];
  const seen = new Set<string>();

  $('#relatedItems #Application li').each((_, li) => {
    const link = $(li).find('a[href*="applicationDetails.do"]').first();
    const href = link.attr('href');
    if (!href) {
      return;
    }
    let target: URL;
    try {
      target = new URL(href, baseUrl);
    } catch {
      return;
    }
    const keyVal = target.searchParams.get('keyVal');
    if (!keyVal) {
      return;
    }

    // The portal nests <span class="metaInfo"> inside <p class="metaInfo">, so
    // take the first match: reading every match concatenates the same text
    // twice.
    const metaText = $(li).find('.metaInfo').first().text().replaceAll(/\s+/g, ' ').trim();
    const reference = /Ref\.?\s*No\.?:\s*([^|]+)/i.exec(metaText)?.[1]?.trim();
    if (!reference || seen.has(keyVal)) {
      return;
    }
    seen.add(keyVal);

    const canonical = new URL(target.origin + target.pathname);
    canonical.searchParams.set('activeTab', 'summary');
    canonical.searchParams.set('keyVal', keyVal);

    related.push({
      reference,
      description: link.text().replaceAll(/\s+/g, ' ').trim(),
      status: /Status:\s*([^|]+)/i.exec(metaText)?.[1]?.trim() ?? '',
      portalUrl: canonical.toString(),
    });
  });

  return related;
}

// Best-effort: a missing or broken Related Cases tab must not fail a download.
// The read runs after the documents are saved, so nothing later depends on the
// page it leaves behind. Null means the read failed, which is not the same as a
// tab that lists nothing: the caller keeps links a previous scrape found.
export async function scrapeRelatedApplications(page: Page, tabHref: string): Promise<RelatedApplication[] | null> {
  try {
    await page.goto(tabHref);
    // Resolve relative hrefs against the tab URL, not the authority root: some
    // installs emit "applicationDetails.do?..." without the context path.
    return parseRelatedApplications(await page.content(), tabHref);
  } catch (err) {
    console.error('Failed to scrape related applications (continuing):', err);
    return null;
  }
}
