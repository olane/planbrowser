import fs from 'node:fs';
import path from 'node:path';
import type { ApplicationMeta, ApplicationInventory, Comment, DocumentMeta } from './types.js';
import { DEFAULT_AUTHORITY_ID } from './authorities.js';
import { getFlags, getDocFlags } from './userData.js';
import { getDownloadsDir } from './config.js';
import { safeReference } from './refs.js';

export function getApplicationDir(reference: string, authorityId: string = DEFAULT_AUTHORITY_ID): string {
  return path.join(getDownloadsDir(), authorityId, safeReference(reference));
}

export function getApplications(): ApplicationMeta[] {
  if (!fs.existsSync(getDownloadsDir())) {
    return [];
  }
  const apps: ApplicationMeta[] = [];
  const topLevel = fs.readdirSync(getDownloadsDir());
  for (const dir of topLevel) {
    const appDir = path.join(getDownloadsDir(), dir);
    if (!fs.statSync(appDir).isDirectory()) {
      continue;
    }
    const metaPath = path.join(appDir, 'metadata.json');
    if (fs.existsSync(metaPath)) {
      // Legacy flat layout: downloads/<reference>/
      const meta = readMeta(metaPath);
      if (meta) {
        apps.push(withFlags(meta));
      }
    } else {
      // Namespaced layout: downloads/<authorityId>/<reference>/
      for (const sub of fs.readdirSync(appDir)) {
        const subMeta = path.join(appDir, sub, 'metadata.json');
        if (fs.existsSync(subMeta)) {
          const meta = readMeta(subMeta);
          if (meta) {
            apps.push(withFlags(meta));
          }
        }
      }
    }
  }
  return apps;
}

function readMeta(metaPath: string): ApplicationMeta | null {
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as ApplicationMeta;
    return meta ? dedupeMeta(meta) : null;
  } catch {
    return null;
  }
}

function withFlags(meta: ApplicationMeta): ApplicationMeta {
  const flags = getFlags(meta.reference, meta.authorityId);
  const app: ApplicationMeta = {
    ...meta,
    starred: flags.starred,
    archived: flags.archived,
    documents: (meta.documents || []).map((d) => withDocFlags(d, meta.reference, meta.authorityId)),
  };
  if (flags.customName !== undefined) {
    app.customName = flags.customName;
  } else {
    delete app.customName;
  }
  return app;
}

function withDocFlags(doc: DocumentMeta, reference: string, authorityId?: string): DocumentMeta {
  const flags = getDocFlags(reference, authorityId, doc.localFilename);
  return { ...doc, starred: flags.starred, note: flags.note };
}

// Locates an application's metadata.json, returning it alongside the directory
// it lives in (needed by callers that also want the document files). Mirrors the
// resolution order of getApplication: known authority, legacy flat layout, then
// any namespaced directory.
export function resolveApplicationMeta(
  reference: string,
  authorityId?: string,
): { meta: ApplicationMeta; dir: string } | null {
  const safeRef = safeReference(reference);

  if (authorityId) {
    const dir = getApplicationDir(reference, authorityId);
    const meta = readMeta(path.join(dir, 'metadata.json'));
    if (meta) {
      return { meta, dir };
    }
  }

  // Legacy flat layout fallback
  const legacyDir = path.join(getDownloadsDir(), safeRef);
  const legacyMeta = readMeta(path.join(legacyDir, 'metadata.json'));
  if (legacyMeta) {
    return { meta: legacyMeta, dir: legacyDir };
  }

  // Search any authority namespaced directory for this reference
  if (!authorityId && fs.existsSync(getDownloadsDir())) {
    for (const dir of fs.readdirSync(getDownloadsDir())) {
      const appDir = path.join(getDownloadsDir(), dir);
      if (!fs.statSync(appDir).isDirectory()) {
        continue;
      }
      if (!fs.existsSync(path.join(appDir, 'metadata.json'))) {
        const refDir = path.join(appDir, safeRef);
        const meta = readMeta(path.join(refDir, 'metadata.json'));
        if (meta) {
          return { meta, dir: refDir };
        }
      }
    }
  }
  return null;
}

export function getApplication(reference: string, authorityId?: string): ApplicationMeta | null {
  const found = resolveApplicationMeta(reference, authorityId);
  return found ? withFlags(found.meta) : null;
}

// Metadata is rewritten progressively during a download (and read live by the
// UI while that happens), so write to a temp file and rename to avoid a viewer
// ever reading a half-written JSON file.
function atomicWriteJson(filePath: string, data: unknown): void {
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

export function saveApplicationMeta(
  reference: string,
  meta: ApplicationMeta,
  authorityId: string = DEFAULT_AUTHORITY_ID,
): void {
  const outDir = getApplicationDir(reference, authorityId);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  atomicWriteJson(path.join(outDir, 'metadata.json'), dedupeMeta(meta));
}

// The portal (and older scrapes) can list the same file more than once. Keep
// at most one entry per localFilename so downstream lists never see duplicate
// keys.
function dedupeMeta(meta: ApplicationMeta): ApplicationMeta {
  const seen = new Set<string>();
  return {
    ...meta,
    documents: (meta.documents || []).filter((d) => {
      if (!d.localFilename || seen.has(d.localFilename)) {
        return false;
      }
      seen.add(d.localFilename);
      return true;
    }),
  };
}

// A list-only read stores its result separately from metadata.json: the
// application is not downloaded, so it must not appear in the library or offer
// document links that would 404.
export function saveInventory(inventory: ApplicationInventory): void {
  const outDir = getApplicationDir(inventory.reference, inventory.authorityId);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  atomicWriteJson(path.join(outDir, 'inventory.json'), inventory);
}

export function readInventory(reference: string, authorityId?: string): ApplicationInventory | null {
  const candidates: string[] = [];
  if (authorityId) {
    // A named authority is authoritative: the same reference exists in several
    // authorities, so falling through to another one's directory would answer
    // with the wrong application's list.
    candidates.push(getApplicationDir(reference, authorityId));
  } else {
    const safeRef = safeReference(reference);
    candidates.push(path.join(getDownloadsDir(), safeRef));
    if (fs.existsSync(getDownloadsDir())) {
      for (const entry of fs.readdirSync(getDownloadsDir(), { withFileTypes: true })) {
        if (entry.isDirectory()) {
          candidates.push(path.join(getDownloadsDir(), entry.name, safeRef));
        }
      }
    }
  }

  for (const dir of candidates) {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'inventory.json'), 'utf-8')) as ApplicationInventory;
    } catch {
      // Not listed from this directory; try the next layout.
    }
  }
  return null;
}

// A completed download supersedes its list-only read, so the inventory is
// dropped rather than left to be served as a stale, file-less copy.
export function clearInventory(reference: string, authorityId: string = DEFAULT_AUTHORITY_ID): void {
  fs.rmSync(path.join(getApplicationDir(reference, authorityId), 'inventory.json'), { force: true });
}

export function saveComments(reference: string, comments: Comment[], authorityId: string = DEFAULT_AUTHORITY_ID): void {
  const outDir = getApplicationDir(reference, authorityId);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  atomicWriteJson(path.join(outDir, 'comments.json'), comments);
}
