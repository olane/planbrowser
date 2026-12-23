import { indexApplicationDocuments, readExtractionState, type DocumentExtraction } from './search.js';

// Text extraction over a large pack takes a minute or more, which is too long
// for one request to sit on silently. This tracks a background pass per
// application so a caller can start it, then come back for the result.
export interface DocumentIndexJob {
  reference: string;
  authorityId?: string;
  status: 'running' | 'done' | 'error';
  progress: { done: number; total: number; current?: string };
  extraction?: DocumentExtraction;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

// In memory only: the job is a cache warm-up, so losing it on restart costs a
// re-run, not data.
const jobs = new Map<string, DocumentIndexJob>();

function jobKey(reference: string, authorityId: string | undefined): string {
  return `${authorityId ?? ''}/${reference}`;
}

export function getIndexJob(reference: string, authorityId: string | undefined): DocumentIndexJob | undefined {
  return jobs.get(jobKey(reference, authorityId));
}

function sameExtraction(a: DocumentExtraction, b: DocumentExtraction): boolean {
  return a.documents === b.documents && a.withText === b.withText;
}

// Starts a pass, or returns the one already running for this application. A
// finished pass is returned while the cache still matches it, so polling settles
// on `done` instead of starting the work again on every call.
export function startIndexJob(reference: string, authorityId: string | undefined): DocumentIndexJob {
  const key = jobKey(reference, authorityId);
  const existing = jobs.get(key);
  if (existing?.status === 'running') {
    return existing;
  }
  const state = readExtractionState(reference, authorityId);
  if (existing?.status === 'done' && existing.extraction && state && sameExtraction(existing.extraction, state)) {
    return existing;
  }

  const job: DocumentIndexJob = {
    reference,
    ...(authorityId ? { authorityId } : {}),
    status: 'running',
    progress: { done: 0, total: 0 },
    startedAt: new Date().toISOString(),
  };
  jobs.set(key, job);

  void (async () => {
    try {
      const extraction = await indexApplicationDocuments(reference, authorityId, (progress) => {
        job.progress = {
          done: progress.done,
          total: progress.total,
          ...(progress.current ? { current: progress.current } : {}),
        };
      });
      if (!extraction) {
        job.status = 'error';
        job.error = 'Application not found';
        return;
      }
      job.status = 'done';
      job.extraction = extraction;
    } catch (err) {
      job.status = 'error';
      job.error = (err as Error).message;
    } finally {
      job.finishedAt = new Date().toISOString();
    }
  })();

  return job;
}
