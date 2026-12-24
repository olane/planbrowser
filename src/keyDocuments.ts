import type { DocumentMeta, KeyDocument, KeyDocumentAlternative } from './types.js';
import { normalise, profileDocument } from './insights/keywords.js';
import { DOC_CATEGORY_RULES } from './insights/summary.js';

// The viewer's Key Documents tab, the MCP tool and the CLI all read this
// ranking. It is deliberately name-and-metadata based: the same evidence has to
// work for an authority we have never downloaded before, and it must not need a
// PDF opened. Page counts come from explicit page ranges in the name, and file
// sizes (when the caller has them) stand in for documents that do not say.
//
// Insights ranks *pages*; this ranks *documents*. They share the document
// profile and the summary's category rules, and cached insight images give a
// small boost so the files holding the best plans and renders also surface here.

interface RankOptions {
  // Filenames holding the images selected by the insights gallery.
  visualDocuments?: Iterable<string>;
  // Filenames holding any image insights found, selected or not.
  foundDocuments?: Iterable<string>;
  // Optional evidence the caller can supply without opening a PDF.
  pages?: Record<string, number>;
  bytes?: Record<string, number>;
  threshold?: number;
  max?: number;
}

const DAY = 24 * 60 * 60 * 1000;
// A revision set is usually uploaded together; a week is wide enough to keep
// the parts of one revision together and narrow enough not to pull in the
// previous revision.
const REVISION_WINDOW_DAYS = 7;
const DEFAULT_THRESHOLD = 42;
const DEFAULT_MAX = 30;

const STORED_NAME_RE = /^\d{1,2}\s+\w{3}\s+\d{4}\s*-\s*[^-]+-\s*/;
const NON_KEY_RE =
  /\b(?:covering letter|fee calculation|site notice|press notice|acknowledgement letter|invalid letter|attachment summary|extension of time|eot request|notification list|application form|user guide|speaker statement|public speaking|agent applicant|third party|photographs?|photosheet|minutes|meeting|metric)\b/;
const SUPERSEDED_RE = /\bsuperseded\b|\bsuperded\b/;
const PART_RE = /\b(?:part|chapter|page|pages|sheet)\s*\d+(?:\s*(?:-|–|to|of)\s*\d+)?\b/;
const VOLUME_RE = /\bvolume\s*([2-9]|\d{2,})\b/;
const SUPPLEMENT_RE = /\b(?:addendum|non technical summary)\b/;
const APPENDIX_RE = /\b(?:appendi(?:x|ces)|figures?|schedules?)\b/;
const PAGE_RANGE_RE = /\bpages?\s*(\d+)\s*[-–]\s*(\d+)\b/i;
const LEADING_NUMBER_RE = /^\d/;

interface Category {
  score: number;
  reason: string;
}

const SUMMARY_CATEGORIES: Record<string, Category> = {
  'Design & Access Statement': {
    score: 82,
    reason: 'Explains the design and how the scheme is accessed',
  },
  'Planning Statement': { score: 78, reason: 'Sets out the planning case' },
  'Heritage Statement': { score: 72, reason: 'Assesses heritage impact' },
  'Transport Assessment': { score: 74, reason: 'Assesses traffic and transport impact' },
  'Landscape & Visual': { score: 60, reason: 'Assesses landscape and visual impact' },
  'Ecology / Biodiversity': { score: 58, reason: 'Assesses ecology and biodiversity' },
  'Arboricultural Report': { score: 54, reason: 'Records the trees on the site' },
  'Drainage & Flood Risk': { score: 62, reason: 'Assesses flood risk and drainage' },
  'Noise Assessment': { score: 50, reason: 'Assesses noise and vibration' },
  'Air Quality': { score: 50, reason: 'Assesses air quality' },
  'Energy & Sustainability': { score: 52, reason: 'Assesses energy and sustainability' },
  'Viability Assessment': { score: 46, reason: 'Assesses viability and economics' },
  'Community Consultation': { score: 44, reason: 'Records community consultation' },
};

// Families that are one document in several files. Keeping these keys canonical
// is what stops a design code in thirteen guises from taking the top of the
// list. Distinct drawings (each parameter plan, each site plan) stay separate.
const FAMILY_OVERRIDES: { re: RegExp; key: string }[] = [
  { re: /\bdesign codes?\b/, key: 'design code' },
  { re: /\bdesign (?:and|&) access\b/, key: 'design and access statement' },
  { re: /\benvironmental statement\b|\benvironmental impact assessment\b/, key: 'environmental statement' },
  { re: /\btransport assessment\b/, key: 'transport assessment' },
  { re: /\bplanning statement\b/, key: 'planning statement' },
  { re: /\bheritage (?:statement|assessment)\b/, key: 'heritage statement' },
  { re: /\bdevelopment specification\b/, key: 'development specification' },
  { re: /\barchaeological desk based assessment\b/, key: 'archaeological assessment' },
  { re: /\bflood risk\b|\bdrainage\b/, key: 'flood risk and drainage' },
  { re: /\becolog|\bbiodiversit/, key: 'ecology and biodiversity' },
  { re: /\blandscape and visual\b|\blvia\b/, key: 'landscape and visual' },
  { re: /\barboricultur|\btree (?:survey|report)\b/, key: 'trees and arboriculture' },
  { re: /\benergy statement\b|\bsustainability statement\b/, key: 'energy and sustainability' },
  { re: /\barchaeolog/, key: 'archaeology' },
  { re: /\beconomic assessment\b|\bviabilit/, key: 'viability and economics' },
  { re: /\bparking management plan\b/, key: 'parking management' },
  { re: /\btravel plan\b/, key: 'travel plan' },
];

function isSuperseded(doc: DocumentMeta): boolean {
  return SUPERSEDED_RE.test(normalise([doc.documentType, doc.description, doc.localFilename].join(' ')));
}

function stripStoredPrefix(filename: string): string {
  return filename.replace(/\.pdf$/i, '').replace(STORED_NAME_RE, '');
}

function cleanText(value: string | undefined): string {
  return normalise((value ?? '').replace(/\.pdf$/i, ''));
}

// The title the document gives itself. A portal description that only says
// "SUPERSEDED ..." is less informative than the uploaded filename, which is
// where a mislabelled design code part usually reveals what it really is.
function titleOf(doc: DocumentMeta): string {
  const description = cleanText(doc.description);
  const filename = cleanText(stripStoredPrefix(doc.localFilename ?? ''));
  const descriptionIsLabel = SUPERSEDED_RE.test(normalise(doc.description ?? ''));
  if (descriptionIsLabel && filename && filename !== description) {
    return filename;
  }
  return description || filename;
}

// The label a reader sees. When the portal only says "SUPERSEDED ...", the
// uploaded filename is usually the more useful name.
function displayTitle(doc: DocumentMeta): string {
  const description = (doc.description ?? '').trim();
  const filename = stripStoredPrefix(doc.localFilename ?? '')
    .replace(/\.pdf$/i, '')
    .trim();
  if (SUPERSEDED_RE.test(normalise(description)) && filename && normalise(filename) !== normalise(description)) {
    return filename;
  }
  return description || filename;
}

function singularise(word: string): string {
  const plurals: Record<string, string> = {
    codes: 'code',
    statements: 'statement',
    assessments: 'assessment',
    reports: 'report',
    responses: 'response',
    notices: 'notice',
    drawings: 'drawing',
    appendices: 'appendix',
    uses: 'use',
    heights: 'height',
  };
  return plurals[word] ?? word;
}

// Remove the parts that change between copies of one document, leaving the
// family key: revision words, volume/part/page markers, versions and trailing
// parentheticals.
function baseTitle(title: string): string {
  let value = ` ${title} `;
  value = value.replace(/\bchapter\s+\d+\b.*$/, ' ');
  value = value.replace(PART_RE, ' ');
  value = value.replaceAll(/\b\d+\s+of\s+\d+\b/g, ' ');
  value = value.replaceAll(/\b(?:superseded|superded|revision|rev|final|amended|revised|updated|maximum|and)\b/g, ' ');
  value = value.replaceAll(/\bversion\s*\d+\b|\bv\d+\b/g, ' ');
  value = value.replaceAll(/\([^)]*\)/g, ' ');
  const words = value
    .split(/\s+/)
    .filter(Boolean)
    .filter((word, index) => !(index === 0 && LEADING_NUMBER_RE.test(word)))
    .map(singularise);
  return words.join(' ');
}

function familyKey(doc: DocumentMeta, title: string): string {
  const type = normalise(doc.documentType ?? '');
  if (/consultee comments?/.test(type)) {
    return `consultee:${baseTitle(title)}`;
  }
  if (/third party comments?/.test(type)) {
    return `comment:${baseTitle(title)}`;
  }
  // An addendum or a non-technical summary supplements a document rather than
  // replacing it, so it stays its own row.
  if (SUPPLEMENT_RE.test(title)) {
    return `supplement:${baseTitle(title)}`;
  }
  for (const override of FAMILY_OVERRIDES) {
    if (override.re.test(title)) {
      return override.key;
    }
  }
  return baseTitle(title);
}

function categoryOf(doc: DocumentMeta): Category {
  const profile = profileDocument(doc);
  const hay = profile.hay;
  const type = profile.type;

  if (NON_KEY_RE.test(hay) || profile.referenceVolume) {
    return { score: 0, reason: '' };
  }

  if (/\bdecision notice\b|\bdecision letter\b/.test(hay)) {
    return { score: 100, reason: 'Decides the application' };
  }
  if (/\bappeal (?:decision|determination)\b/.test(hay)) {
    return { score: 100, reason: 'Decides the appeal' };
  }
  if (/\b(?:committee|delegated|officer|gateway) report\b|\bofficers? report\b|\breport to committee\b/.test(hay)) {
    return { score: 96, reason: "Reports the officer's recommendation" };
  }
  if (/\bamendment sheet\b/.test(hay)) {
    return { score: 92, reason: 'Lists the amendments to the application' };
  }
  if (
    /\bsection 106\b|\bs ?106\b|\bheads? of terms\b|\bunilateral undertaking\b|\bplanning obligation|\blegal agreement\b/.test(
      hay,
    )
  ) {
    return { score: 90, reason: 'Records the planning obligations' };
  }
  if (/\bdesign codes?\b/.test(hay)) {
    return { score: 88, reason: 'Sets the design parameters' };
  }
  if (/\bdevelopment specification\b/.test(hay)) {
    return { score: 86, reason: 'Sets the development parameters' };
  }
  if (/\bparameter plans?\b/.test(hay)) {
    return { score: 80, reason: 'Sets the development parameters' };
  }
  if (/\benvironmental statement\b|\benvironmental impact assessment\b|\beia\b/.test(hay)) {
    if (SUPPLEMENT_RE.test(hay)) {
      return { score: 68, reason: 'Summarises the environmental impact' };
    }
    return { score: 76, reason: 'Assesses environmental impact' };
  }
  if (/\bconsultee comments?\b/.test(type) || /\bconsultation response\b|\bconsultee response\b/.test(hay)) {
    return { score: 68, reason: "A consultee's response to the application" };
  }
  if (/\btravel plan\b/.test(hay)) {
    return { score: 66, reason: 'Sets out how people will travel to the site' };
  }
  if (/\bamendment (?:letter|notice)\b/.test(hay)) {
    return { score: 52, reason: 'Records an amendment to the application' };
  }
  if (/\bcommunity (?:engagement|involvement)\b|\bstatement of consultation\b|\bpublic consultation\b/.test(hay)) {
    return { score: 44, reason: 'Records community consultation' };
  }
  if (/\bparking management plan\b/.test(hay)) {
    return { score: 44, reason: 'Sets out parking management' };
  }

  for (const rule of DOC_CATEGORY_RULES) {
    const category = SUMMARY_CATEGORIES[rule.label];
    if (category && rule.re.test(hay)) {
      return category;
    }
  }

  // Drawings only enter the shortlist when insights found a plan or render in
  // them; otherwise they belong in the Documents tab.
  if (profile.drawing || profile.kinds.length > 0) {
    return { score: 34, reason: 'Shows the proposed development' };
  }
  return { score: 0, reason: '' };
}

function dateValue(datePublished: string | undefined): number {
  const parsed = Date.parse(datePublished ?? '');
  return Number.isNaN(parsed) ? 0 : parsed;
}

function dateMs(doc: DocumentMeta): number {
  return dateValue(doc.datePublished);
}

function pageCountFromName(doc: DocumentMeta): number | undefined {
  const match = PAGE_RANGE_RE.exec(`${doc.description ?? ''} ${doc.localFilename ?? ''}`);
  if (!match) {
    return undefined;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  return end >= start ? end - start + 1 : undefined;
}

function partNumberOf(doc: DocumentMeta): number | undefined {
  const hay = `${doc.description ?? ''} ${stripStoredPrefix(doc.localFilename ?? '')}`;
  const part = /\bpart\s*(\d+)\b/i.exec(hay);
  if (part?.[1]) {
    return Number(part[1]);
  }
  const of = /\b(\d+)\s+of\s+\d+\b/i.exec(hay);
  if (of?.[1]) {
    return Number(of[1]);
  }
  return undefined;
}

function roleOf(doc: DocumentMeta): number {
  const hay = normalise([doc.description, doc.localFilename].filter(Boolean).join(' '));
  if (APPENDIX_RE.test(hay)) {
    return 3;
  }
  if (VOLUME_RE.test(hay) || PART_RE.test(hay) || /\b\d+\s+of\s+\d+\b/.test(hay)) {
    return 2;
  }
  return 0;
}

function substanceBonus(doc: DocumentMeta, opts: RankOptions): number {
  const pages = opts.pages?.[doc.localFilename] ?? pageCountFromName(doc);
  if (pages !== undefined) {
    if (pages >= 100) {
      return 4;
    }
    if (pages >= 30) {
      return 3;
    }
    if (pages >= 10) {
      return 2;
    }
    return 1;
  }
  const bytes = opts.bytes?.[doc.localFilename];
  if (bytes !== undefined) {
    if (bytes >= 20_000_000) {
      return 4;
    }
    if (bytes >= 5_000_000) {
      return 3;
    }
    if (bytes >= 1_000_000) {
      return 2;
    }
    return 1;
  }
  return 0;
}

interface Member {
  doc: DocumentMeta;
  index: number;
  category: Category;
  superseded: boolean;
  role: number;
  dateMs: number;
  pages?: number;
}

function chooseRepresentative(members: Member[]): Member {
  const current = members.filter((member) => !member.superseded);
  const base = current.length ? current : members;
  const currentParts = base.filter((member) => member.role === 2);
  const hasMain = base.some((member) => member.role !== 2);
  // A multipart document can have sibling parts labelled superseded while one
  // part is current. Treat the whole same-date set as the revision, then pick
  // its first part rather than whichever part the portal happened to mark
  // current.
  const partAnchor =
    !hasMain && currentParts.length
      ? [...currentParts].sort(
          (a, b) =>
            b.dateMs - a.dateMs ||
            (partNumberOf(a.doc) ?? Number.MAX_SAFE_INTEGER) - (partNumberOf(b.doc) ?? Number.MAX_SAFE_INTEGER) ||
            a.index - b.index,
        )[0]
      : undefined;
  const pool = partAnchor ? members.filter((member) => member.dateMs === partAnchor.dateMs) : base;
  const newest = Math.max(...pool.map((member) => member.dateMs));
  const recent = pool.filter((member) => newest - member.dateMs <= REVISION_WINDOW_DAYS * DAY);
  const candidates = recent.length ? recent : pool;
  const [representative] = [...candidates].sort(
    (a, b) =>
      a.role - b.role ||
      b.category.score - a.category.score ||
      (b.pages ?? 0) - (a.pages ?? 0) ||
      b.dateMs - a.dateMs ||
      (partNumberOf(a.doc) ?? Number.MAX_SAFE_INTEGER) - (partNumberOf(b.doc) ?? Number.MAX_SAFE_INTEGER) ||
      a.index - b.index,
  );
  if (!representative) {
    throw new Error('Cannot choose a key document from an empty family');
  }
  return representative;
}

function alternativeOf(member: Member): KeyDocumentAlternative {
  return {
    filename: member.doc.localFilename,
    description: displayTitle(member.doc),
    datePublished: member.doc.datePublished,
    superseded: member.superseded,
  };
}

function reasonFor(representative: Member, members: Member[], opts: RankOptions): string {
  const qualifiers: string[] = [];
  const multipart = members.some((member) => member.role === 2);
  let earlierCount = 0;
  let currentRevision = !representative.superseded;

  if (multipart) {
    // For a multipart document, the revision is the set of files uploaded
    // together: the representative's date for a part, or every current file
    // for a whole document. Everything outside it is an earlier version.
    const revision =
      representative.role === 2
        ? members.filter((member) => member.dateMs === representative.dateMs)
        : members.filter((member) => !member.superseded);
    earlierCount = members.filter((member) => !revision.includes(member)).length;
    currentRevision = revision.some((member) => !member.superseded);
    if (representative.role === 2) {
      const part = partNumberOf(representative.doc);
      if (part !== undefined && revision.length > 1) {
        qualifiers.push(`part ${part} of ${revision.length}`);
      } else if (revision.length > 1) {
        qualifiers.push(`in ${revision.length} parts`);
      }
    } else if (revision.length > 1) {
      qualifiers.push(`with ${revision.length - 1} other parts`);
    }
  } else {
    const current = members.filter((member) => !member.superseded);
    earlierCount = members.length - current.length;
    if (current.length > 1) {
      const unit = /consultee comments?/i.test(representative.doc.documentType) ? 'responses' : 'versions';
      qualifiers.push(`${current.length} ${unit}`);
    }
  }

  if (currentRevision && earlierCount > 0) {
    qualifiers.unshift('current revision');
  } else if (!currentRevision) {
    qualifiers.unshift('superseded revision');
  }
  if (earlierCount > 0) {
    qualifiers.push(`${earlierCount} earlier ${earlierCount === 1 ? 'version' : 'versions'}`);
  }

  const selected = opts.visualDocuments ? new Set(opts.visualDocuments) : null;
  const found = opts.foundDocuments ? new Set(opts.foundDocuments) : null;
  if (selected?.has(representative.doc.localFilename)) {
    qualifiers.push('holds selected plans or renders');
  } else if (found?.has(representative.doc.localFilename)) {
    qualifiers.push('holds plans or renders');
  }

  return [representative.category.reason, ...qualifiers].filter(Boolean).join(' · ');
}

// Rank an application's documents as a shortlist of the ones that decide it.
// The result is ordered best first and each row carries the revisions and parts
// collapsed into it.
export function rankKeyDocuments(docs: DocumentMeta[], opts: RankOptions = {}): KeyDocument[] {
  const threshold = opts.threshold ?? DEFAULT_THRESHOLD;
  const max = opts.max ?? DEFAULT_MAX;
  const newest = Math.max(...docs.map(dateMs));
  const selected = opts.visualDocuments ? new Set(opts.visualDocuments) : null;
  const found = opts.foundDocuments ? new Set(opts.foundDocuments) : null;

  const families = new Map<string, Member[]>();
  docs.forEach((doc, index) => {
    const title = titleOf(doc);
    const key = familyKey(doc, title);
    if (!key) {
      return;
    }
    const pages = opts.pages?.[doc.localFilename] ?? pageCountFromName(doc);
    const member: Member = {
      doc,
      index,
      category: categoryOf(doc),
      superseded: isSuperseded(doc),
      role: roleOf(doc),
      dateMs: dateMs(doc),
      ...(pages === undefined ? {} : { pages }),
    };
    const family = families.get(key);
    if (family) {
      family.push(member);
    } else {
      families.set(key, [member]);
    }
  });

  const ranked: KeyDocument[] = [];
  for (const members of families.values()) {
    if (!members.some((member) => member.category.score > 0)) {
      continue;
    }
    const representative = chooseRepresentative(members);
    if (representative.category.score === 0) {
      continue;
    }

    let score = representative.category.score;
    if (representative.superseded) {
      score -= 25;
    } else if (members.some((member) => member.superseded)) {
      score += 4;
    }
    score += substanceBonus(representative.doc, opts);
    if (newest > 0 && representative.dateMs > 0) {
      score += Math.max(0, 3 - (newest - representative.dateMs) / DAY / 120);
    }
    if (selected?.has(representative.doc.localFilename)) {
      score += 6;
    } else if (found?.has(representative.doc.localFilename)) {
      score += 3;
    }
    if (score < threshold) {
      continue;
    }

    const alternatives = members
      .filter((member) => member !== representative)
      .sort(
        (a, b) =>
          b.dateMs - a.dateMs || displayTitle(a.doc).localeCompare(displayTitle(b.doc), 'en', { numeric: true }),
      )
      .map(alternativeOf);

    ranked.push({
      filename: representative.doc.localFilename,
      documentType: representative.doc.documentType,
      description: displayTitle(representative.doc),
      datePublished: representative.doc.datePublished,
      score: Math.round(score * 10) / 10,
      reason: reasonFor(representative, members, opts),
      alternatives,
    });
  }

  return ranked
    .sort(
      (a, b) =>
        b.score - a.score ||
        dateValue(b.datePublished) - dateValue(a.datePublished) ||
        a.filename.localeCompare(b.filename),
    )
    .slice(0, max);
}
