import type {
  ApplicationMeta,
  Comment,
  InsightCommentTally,
  InsightMetric,
  InsightMetricSource,
  InsightSummary,
} from '../types.js';
import { normalise } from './keywords.js';

interface MetricRule {
  label: string;
  // Group 1 is an optional qualifier ("up to ", "a maximum of ") and group 2 the
  // figure. Range rules build their own value with `format`.
  re: RegExp;
  suffix?: string;
  transform?: (value: string) => string;
  format?: (match: RegExpMatchArray) => string;
  // Required near the match. A figure followed by m² is not a floorspace unless
  // the text calls it one: "min. area 4,500 m²" describes a landscape cell.
  context?: RegExp;
  // Rule-specific reason to distrust a candidate ("existing" floorspace is not
  // the proposal's figure).
  penalty?: RegExp;
  // A reason to distrust the figure given what precedes it ("from approximately
  // 234,846 m² ... to a maximum of 771,000 m²": the first is the baseline).
  penaltyBefore?: RegExp;
  // Rule-specific reason to discard a candidate outright: an application form's
  // threshold question ("100 square metres ... or above") is not a figure.
  reject?: RegExp;
}

const WORD_NUMBERS: Record<string, string> = {
  single: '1',
  one: '1',
  two: '2',
  double: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  twelve: '12',
  fifteen: '15',
  twenty: '20',
  thirty: '30',
  forty: '40',
  fifty: '50',
  sixty: '60',
};

const COUNT =
  /(\d[\d,]*|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|fifty|sixty)/i;

// Outline applications state a ceiling rather than a count, so the qualifier is
// part of the figure and must survive into the chip.
const QUALIFIER = 'a maximum of|maximum of|no more than|up to|approximately|approx\\.?|circa|about|around|at least';

const QUALIFIED = `((?:${QUALIFIER})\\s+)?`;
const DWELLING_NOUN = '(?:dwellings?|homes?|apartments?|flats?|residential units?|houses)\\b';
const DWELLING_ADJECTIVE =
  '(?:(?:new|residential|additional|market|affordable|extra care|self[- ]contained|open market|dwelling|housing)\\s+){0,2}';

function countValue(value: string): string {
  return WORD_NUMBERS[value.toLowerCase()] ?? value;
}

// Anchored patterns so we only surface a metric when a number is actually tied
// to the thing being measured (avoids picking up arbitrary numbers from prose).
const METRIC_RULES: MetricRule[] = [
  // Ranges first, so "1,000–1,200 dwellings" keeps both ends rather than
  // collapsing to the last number.
  {
    label: 'Dwellings',
    re: new RegExp(`\\b(\\d[\\d,]*)\\s*(?:-|–|to)\\s*(\\d[\\d,]*)\\s*${DWELLING_ADJECTIVE}${DWELLING_NOUN}`, 'i'),
    format: (m) => `${m[1]}–${m[2]}`,
  },
  {
    label: 'Dwellings',
    re: new RegExp(`\\b${QUALIFIED}(\\d[\\d,]*)\\s*(?:no\\.?\\s*)?${DWELLING_ADJECTIVE}${DWELLING_NOUN}`, 'i'),
  },
  {
    label: 'Storeys',
    re: new RegExp(
      `\\b${QUALIFIED}(\\d+|single|double|one|two|three|four|five|six|seven|eight|nine|ten)[- ]storey`,
      'i',
    ),
    transform: (value) => WORD_NUMBERS[value.toLowerCase()] ?? value,
  },
  {
    label: 'Height',
    re: new RegExp(`\\bheight(?: of| to| reaching| above| is)?\\s*${QUALIFIED}([\\d.]+)\\s*m\\b`, 'i'),
    suffix: ' m',
  },
  { label: 'Height', re: new RegExp(`\\b${QUALIFIED}([\\d.]+)\\s*m\\s*(?:in height|high|tall)`, 'i'), suffix: ' m' },
  {
    label: 'Floorspace',
    re: new RegExp(`\\b${QUALIFIED}([\\d,]+(?:\\.\\d+)?)\\s*(?:sq\\.?\\s?m\\b|m2\\b|m²|square metres?)`, 'i'),
    suffix: ' m²',
    context:
      /floor ?space|gross (?:internal|external) area|\bgia\b|\bgea\b|commercial (?:space|floorspace)|employment (?:space|floorspace)/i,
    // Existing/lost floorspace is not the proposal's figure, and a figure
    // introduced by "from" is the baseline the proposal rises from.
    penalty: /\b(?:existing|lost|demolished|removed)\b/i,
    penaltyBefore: /\bfrom\s+(?:approximately\s+|about\s+|circa\s+)?$/i,
    reject: /\b(?:or (?:above|more|greater|over)|at least)\b/i,
  },
  {
    label: 'Site area',
    re: new RegExp(`\\b${QUALIFIED}([\\d.]+)\\s*(?:ha\\b|hectares?)`, 'i'),
    suffix: ' ha',
    context: /\bsite\b/i,
  },
  {
    label: 'Cycle parking',
    re: new RegExp(
      `\\b${QUALIFIED}${COUNT.source}\\s*(?:cycle|bicycle|bike)\\s*(?:parking\\s*)?(?:spaces|stands|places)`,
      'i',
    ),
    transform: countValue,
  },
  {
    label: 'Parking',
    re: new RegExp(`\\b${QUALIFIED}(\\d+)\\s*(?:car\\s*)?parking\\s*(?:spaces|bays)`, 'i'),
    suffix: ' spaces',
  },
  { label: 'Affordable', re: new RegExp(`\\b${QUALIFIED}(\\d+)\\s*%\\s*affordable`, 'i'), suffix: '%' },
];

// A figure describing the whole scheme ("the development provides", "total",
// "maximum") outranks one describing part of it.
const SCHEME_CUES =
  /\b(?:the|this|proposed) (?:development|scheme|proposal|application)\b|\b(?:total|overall|in total|maximum|max\.?|up to|gross|whole (?:site|scheme))\b/i;
// Figures attached to a plot, cell, room or per-unit measure are not the
// scheme's own parameters.
const PART_CUES =
  /\b(?:plot|sub-?area|character area|landscape character|cell|per (?:dwelling|unit|plot|bedroom)|each (?:dwelling|unit|plot|bedroom))\b|\b(?:min\.?|minimum) (?:area|width|height)\b/i;

const SCHEME_BONUS = 25;
const PART_PENALTY = 30;
// Below this, a candidate is not trustworthy enough to show: a drawing's bare
// figure with nothing tying it to the scheme is better left out.
const MIN_METRIC_SCORE = 0;

// One page of text offered to the extractor, with the document's authority.
export interface MetricPage extends InsightMetricSource {
  text: string;
  authority: number;
}

interface MetricCandidate {
  value: string;
  score: number;
  source: InsightMetricSource | undefined;
}

// How far a document's figures can be trusted as the scheme's own parameters.
// Application forms, development specifications, planning statements and
// officer reports state the scheme; drawings usually measure a plot, room or
// landscape cell, so their figures rank below anything and are dropped unless
// nothing else states the metric.
export function metricAuthority(doc: { documentType?: string; description?: string; localFilename?: string }): number {
  const hay = normalise([doc.documentType, doc.description, doc.localFilename].filter(Boolean).join(' '));
  if (/committee report|officer report|delegat(?:ed|ion) report|case officer/.test(hay)) {
    return 95;
  }
  if (/application form/.test(hay)) {
    return 90;
  }
  if (/development specification|development framework|parameter specification/.test(hay)) {
    return 85;
  }
  if (/planning statement|planning supporting|supporting statement/.test(hay)) {
    return 80;
  }
  if (/design (?:and|access)/.test(hay)) {
    return 60;
  }
  if (/environmental statement|environmental impact|sustainability appraisal/.test(hay)) {
    return 50;
  }
  if (/drawing|\bplans?\b|elevation|section|parameter plan|site plan/.test(hay)) {
    return -40;
  }
  return 20;
}

function candidateValue(rule: MetricRule, match: RegExpMatchArray): string | undefined {
  if (rule.format) {
    return rule.format(match);
  }
  const raw = match[2];
  if (!raw) {
    return undefined;
  }
  const value = rule.transform ? rule.transform(raw) : raw;
  // "a maximum of" is the same ceiling as "up to", and reads better in a chip.
  const qualifier = match[1]?.trim().replace(/^(?:a )?maximum of$/i, 'up to');
  return `${qualifier ? `${qualifier} ` : ''}${value}${rule.suffix ?? ''}`;
}

function collectCandidates(
  into: Map<string, MetricCandidate>,
  text: string,
  source: InsightMetricSource | undefined,
  authority: number,
): void {
  for (const rule of METRIC_RULES) {
    const re = new RegExp(rule.re.source, `${rule.re.flags.replace('g', '')}g`);
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) {
      const value = candidateValue(rule, match);
      if (!value) {
        continue;
      }
      // Score the sentence the figure sits in, not the whole document.
      const window = text.slice(Math.max(0, match.index - 180), match.index + match[0].length + 220);
      if (rule.context && !rule.context.test(window)) {
        continue;
      }
      let score = authority;
      if (SCHEME_CUES.test(window)) {
        score += SCHEME_BONUS;
      }
      // "Existing" only disqualifies a figure when it sits next to it: the same
      // word elsewhere in the sentence ("demolition of existing buildings")
      // says nothing about this figure.
      const before = text.slice(Math.max(0, match.index - 40), match.index);
      const near = text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 30);
      if (rule.reject?.test(near)) {
        continue;
      }
      if (PART_CUES.test(window) || rule.penalty?.test(near) || rule.penaltyBefore?.test(before)) {
        score -= PART_PENALTY;
      }
      if (score < MIN_METRIC_SCORE) {
        continue;
      }
      const current = into.get(rule.label);
      if (!current || score > current.score) {
        into.set(rule.label, { value, score, source });
      }
    }
  }
}

function toMetrics(candidates: Map<string, MetricCandidate>): Record<string, InsightMetric> {
  const metrics: Record<string, InsightMetric> = {};
  for (const [label, candidate] of candidates) {
    metrics[label] = candidate.source
      ? { value: candidate.value, source: candidate.source }
      : { value: candidate.value };
  }
  return metrics;
}

// Metrics from a single block of text (the application description), with no
// document provenance.
export function extractMetrics(text: string, source?: InsightMetricSource): Record<string, InsightMetric> {
  const candidates = new Map<string, MetricCandidate>();
  collectCandidates(candidates, text, source, 0);
  return toMetrics(candidates);
}

// Metrics from the documents the scan read. Each candidate carries the page it
// came from and its document's authority, so a committee report's figure beats
// a drawing's and the winner is reproducible run to run.
export function extractMetricsFromPages(pages: MetricPage[]): Record<string, InsightMetric> {
  const candidates = new Map<string, MetricCandidate>();
  for (const page of pages) {
    collectCandidates(candidates, page.text, { filename: page.filename, page: page.page }, page.authority);
  }
  return toMetrics(candidates);
}

// The old summary repeated the proposal description back as keyword "tags"
// (demolition, extension, ward, …) which the viewer already shows above. These
// rules instead report what the application *contains*, which is the thing you
// cannot see from the metadata: its evidence base.
interface SummaryDocument {
  documentType?: string;
  description?: string;
  localFilename?: string;
}

// The evidence types the summary counts, also used to recognise key documents
// (src/keyDocuments.ts) so the two features agree about what an application
// contains.
export const DOC_CATEGORY_RULES: { label: string; re: RegExp }[] = [
  { label: 'Design & Access Statement', re: /design (and|&) access/ },
  { label: 'Planning Statement', re: /planning statement|planning supporting/ },
  { label: 'Heritage Statement', re: /heritage|historic environment|listed building/ },
  { label: 'Transport Assessment', re: /transport|travel plan|highways|access statement/ },
  { label: 'Landscape & Visual', re: /landscape|visual impact|photomontage|\bavrs?\b/ },
  { label: 'Ecology / Biodiversity', re: /ecolog|biodiversit|protected species|\bbats?\b/ },
  { label: 'Arboricultural Report', re: /arboricultur|tree (report|survey|constraint)/ },
  { label: 'Drainage & Flood Risk', re: /drainage|flood risk|\bsuds?\b/ },
  { label: 'Noise Assessment', re: /noise|acoustic/ },
  { label: 'Air Quality', re: /air quality/ },
  { label: 'Energy & Sustainability', re: /energy statement|sustainab|overheating/ },
  { label: 'Viability Assessment', re: /viabilit/ },
  { label: 'Community Consultation', re: /community involvement|statement of consultation|public consultation/ },
];

const MAX_DOC_POINTS = 6;

// A short inventory of the assessment/statement types present, so an empty-ish
// or well-evidenced application is obvious at a glance.
export function summariseDocuments(docs: SummaryDocument[]): string[] {
  const hay = docs.map((doc) =>
    normalise([doc.documentType, doc.description, doc.localFilename].filter(Boolean).join(' ')),
  );
  const drawingCount = docs.filter((doc) => /drawing/.test(normalise(doc.documentType || ''))).length;

  const points: string[] = [];
  if (drawingCount > 0) {
    points.push(`${drawingCount} drawing${drawingCount === 1 ? '' : 's'}`);
  }
  for (const rule of DOC_CATEGORY_RULES) {
    if (points.length >= MAX_DOC_POINTS) {
      break;
    }
    if (hay.some((h) => rule.re.test(h))) {
      points.push(rule.label);
    }
  }
  return points;
}

export function buildSummary(meta: ApplicationMeta, docs: SummaryDocument[] = []): InsightSummary {
  const text = [meta.description, Object.values(meta.furtherInformation ?? {}).join(' ')].filter(Boolean).join(' ');

  return {
    headline: meta.description || meta.address || meta.reference,
    points: summariseDocuments(docs),
    metrics: extractMetrics(text),
  };
}

function stanceOf(comment: Comment): 'support' | 'object' | 'neutral' {
  const s = (comment.stance || '').toLowerCase();
  if (s.includes('object')) {
    return 'object';
  }
  if (s.includes('support')) {
    return 'support';
  }
  return 'neutral';
}

export function tallyComments(comments: Comment[]): InsightCommentTally {
  const tally: InsightCommentTally = { support: 0, object: 0, neutral: 0, total: comments.length };
  for (const comment of comments) {
    tally[stanceOf(comment)]++;
  }
  return tally;
}
