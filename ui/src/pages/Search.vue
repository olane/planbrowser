<template>
  <div :class="$style.page">
    <!-- Search & Download -->
    <section>
      <h2 :class="$style.title">Search PlanIt API</h2>
      <form @submit.prevent="searchPlanIt" :class="$style.form">
        <div :class="$style.row">
          <div :class="$style.colFluid">
            <label :class="$style.label">Postcode</label>
            <input v-model="searchForm.postcode" required type="text" placeholder="e.g. CB1 2JW" :class="ui.input" />
          </div>
          <div :class="$style.colRadius">
            <label :class="$style.label">Radius (km)</label>
            <input v-model="searchForm.radius" required type="number" min="0.1" step="0.1" :class="ui.input" />
          </div>
          <div :class="$style.colType">
            <label :class="$style.label">Application type</label>
            <MultiSelect v-model="searchForm.app_type" :options="APP_TYPES" placeholder="Any type" />
          </div>
          <button type="submit" :disabled="isSearching" :class="[ui.btn, ui.btnPrimary, $style.submit]">
            {{ isSearching ? 'Searching...' : 'Search' }}
          </button>
          <button
            type="button"
            :disabled="!searchForm.postcode || isSaving"
            :class="[ui.btn, ui.btnOutline, $style.submit]"
            @click="saveCurrentSearch"
          >
            {{ isSaving ? 'Saving...' : 'Save search' }}
          </button>
        </div>

        <div :class="$style.sortRow">
          <div>
            <label :class="$style.label">Sort by</label>
            <select v-model="searchForm.sortField" :class="ui.select">
              <option v-for="opt in SORT_OPTIONS" :key="opt.field" :value="opt.field">{{ opt.label }}</option>
            </select>
          </div>
          <div>
            <label :class="$style.label">Order</label>
            <select v-model="searchForm.sortOrder" :class="ui.select">
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </div>
        </div>

        <details :class="$style.details">
          <summary :class="$style.summary">Advanced filters</summary>
          <div :class="$style.filters">
            <div>
              <label :class="$style.label">Keyword</label>
              <input
                v-model="searchForm.search"
                type="text"
                placeholder='e.g. "solar panel" or photovoltaic'
                :class="ui.input"
              />
            </div>
            <div>
              <label :class="$style.label">Developer / Agent</label>
              <input v-model="searchForm.developer" type="text" placeholder="e.g. company name" :class="ui.input" />
            </div>
            <div>
              <label :class="$style.label">Decision status</label>
              <MultiSelect v-model="searchForm.app_state" :options="APP_STATES" placeholder="Any status" />
            </div>
            <div>
              <label :class="$style.label">Development size</label>
              <MultiSelect v-model="searchForm.app_size" :options="APP_SIZES" placeholder="Any size" />
            </div>
            <div :class="$style.dateSection">
              <p :class="$style.dateHeading">Date filters</p>
              <div :class="$style.dateGrid">
                <div v-for="group in timeGroups" :key="group.key" :class="$style.dateCard">
                  <div :class="$style.dateHeader">
                    <label :class="$style.label">{{ group.label }}</label>
                    <select v-model="timeModes[group.key]" :class="[ui.select, $style.dateMode]">
                      <option value="range">Date range</option>
                      <option value="recent">Last N days</option>
                    </select>
                  </div>
                  <div v-if="timeModes[group.key] === 'recent'">
                    <input
                      v-model="searchForm[group.recentKey]"
                      type="number"
                      min="0"
                      placeholder="Days (0 = today)"
                      :class="ui.input"
                    />
                  </div>
                  <div v-else :class="$style.rangeFields">
                    <div>
                      <label :class="$style.subLabel">From</label>
                      <input v-model="searchForm[group.fromKey]" type="date" :class="ui.input" />
                    </div>
                    <div>
                      <label :class="$style.subLabel">To</label>
                      <input v-model="searchForm[group.toKey]" type="date" :class="ui.input" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </details>
      </form>

      <div v-if="saveSearchMessage" :class="$style.successBanner">
        {{ saveSearchMessage }}
      </div>
      <div v-if="saveSearchError" :class="$style.errorBanner">
        {{ saveSearchError }}
      </div>

      <div v-if="searchError" :class="$style.errorBanner">
        {{ searchError }}
      </div>

      <div v-if="searchResults.length > 0">
        <h3 :class="$style.resultsTitle">
          Results
          <span v-if="newUids.size > 0" :class="$style.newCount">{{ newUids.size }} new</span>
          <span v-if="totalResults !== undefined" :class="$style.totalCount">
            {{ totalResults.toLocaleString() }} total
            <template v-if="totalResults > searchResults.length">· showing latest {{ searchResults.length }}</template>
          </span>
        </h3>
        <div ref="mapWrapRef">
          <SearchResultsMap
            v-if="resultsWithLocations.length > 0 || searchArea"
            ref="mapRef"
            :results="searchResults"
            :area="searchArea"
            :class="$style.resultsMap"
            @select="scrollToResult"
          />
        </div>
        <div :class="$style.resultsList">
          <div
            v-for="res in searchResults"
            :key="res.uid"
            :ref="(el) => setResultRef(res.uid, el)"
            :class="$style.resultCard"
          >
            <div :class="$style.resultBody">
              <div :class="$style.resultUid">
                {{ res.uid }}<span v-if="res.app_type" :class="$style.resultType">({{ res.app_type }})</span
                ><span v-if="isNewResult(res.uid)" :class="$style.newBadge">New</span>
              </div>
              <div :class="$style.resultDesc">{{ res.description }}</div>
              <div v-if="res.address" :class="$style.resultAddress">{{ res.address }}</div>
              <div :class="$style.resultStateRow">
                <span>{{ res.app_state }}</span>
                <span v-if="res.start_date">· {{ timeAgo(res.start_date) }}</span>
              </div>
            </div>
            <div :class="$style.resultActions">
              <router-link
                v-if="isDownloaded(res.uid)"
                :to="applicationPath(res.uid, downloadedAuthority(res.uid))"
                :class="$style.viewLink"
              >
                View
              </router-link>
              <button
                v-else-if="canDownload(res)"
                @click="downloadApp(res.uid, res.area_name)"
                :disabled="['pending', 'in_progress'].includes(getQueueStatus(res.uid))"
                :class="[ui.btn, ui.btnSuccess, $style.downloadButton]"
              >
                {{ getQueueStatusText(res.uid) }}
              </button>
              <span
                v-else
                :class="$style.notIdox"
                title="This planning authority does not run an Idox Public Access portal, so planbrowser cannot download its documents."
                >Not on Idox portal</span
              >
              <div v-if="getQueueError(res.uid)" :class="$style.resultError">{{ getQueueError(res.uid) }}</div>
              <div v-else-if="downloadErrors[res.uid]" :class="$style.resultError">{{ downloadErrors[res.uid] }}</div>
              <button v-if="hasLocation(res)" @click="showOnMap(res.uid)" :class="$style.showOnMap">Show on map</button>
            </div>
          </div>
        </div>
      </div>
      <div v-else-if="hasSearched" :class="$style.muted">No results found.</div>
    </section>

    <hr :class="$style.rule" />

    <!-- Saved Searches -->
    <section>
      <h2 :class="$style.title">Saved searches</h2>
      <div v-if="savedSearches.length > 0" :class="$style.savedList">
        <div v-for="saved in savedSearches" :key="saved.id" :class="$style.savedCard">
          <div :class="$style.savedBody">
            <div :class="$style.savedTitle">{{ saved.postcode }} · {{ saved.radius }} km</div>
            <div v-if="summariseFilters(saved.filters)" :class="$style.savedFilters">
              {{ summariseFilters(saved.filters) }}
            </div>
            <div :class="$style.savedMeta">
              {{ saved.lastRunAt ? `Last run ${timeAgo(saved.lastRunAt)}` : 'Never run' }}
            </div>
          </div>
          <div :class="$style.savedActions">
            <button
              type="button"
              :disabled="runningSearchId === saved.id"
              :class="[ui.btn, ui.btnSuccess]"
              @click="runSavedSearch(saved)"
            >
              {{ runningSearchId === saved.id ? 'Running...' : 'Run' }}
            </button>
            <button type="button" :class="$style.savedDelete" @click="deleteSearch(saved.id)">Delete</button>
          </div>
        </div>
      </div>
      <p v-else :class="$style.muted">No saved searches yet. Run a search, then click "Save search".</p>
    </section>

    <hr :class="$style.rule" />

    <!-- Direct Lookup -->
    <section>
      <h2 :class="$style.title">Direct Reference Lookup</h2>
      <form @submit.prevent="lookupReference" :class="$style.lookupForm">
        <div :class="$style.row">
          <div :class="[$style.colFixed]">
            <label :class="$style.label">Application Reference</label>
            <input v-model="directReference" required type="text" placeholder="e.g. 24/02737/FUL" :class="ui.input" />
          </div>
          <div :class="[$style.colFixed]">
            <label :class="$style.label">Authority (default: cambridge)</label>
            <input
              v-model="directAuthority"
              list="authority-list"
              type="text"
              placeholder="cambridge"
              :class="ui.input"
            />
            <datalist id="authority-list">
              <option v-for="a in AUTHORITIES" :key="a.id" :value="a.id">{{ a.name }}</option>
            </datalist>
          </div>
          <button type="submit" :disabled="isLookingUp" :class="[ui.btn, ui.btnPrimary, $style.submit]">
            {{ isLookingUp ? 'Fetching...' : 'Fetch' }}
          </button>
        </div>
        <div v-if="lookupMessage" :class="$style.successBanner">
          {{ lookupMessage }}
        </div>
        <div v-if="lookupError" :class="$style.errorBannerPlain">
          {{ lookupError }}
        </div>
      </form>
    </section>
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted, computed, useCssModule } from 'vue';
import { applicationPath, timeAgo, progressText } from '../utils';
import type { PlanItRecord, SearchFilters, SavedSearch, SortField, SortOrder, SortSpec } from '../../../src/types.js';
import { queueItems, refreshQueue, getQueueStatus } from '../queueStore';
import { useApplications } from '../composables/useApplications';
import { AUTHORITIES, DEFAULT_AUTHORITY_ID, isKnownAuthority } from '../../../src/authorities.js';
import { normalizePostcode } from '../../../src/postcode.js';
import { normalizeRadius } from '../../../src/radius.js';
import * as api from '../api';
import { useRouter } from 'vue-router';
import MultiSelect from '../components/MultiSelect.vue';
import SearchResultsMap from '../components/SearchResultsMap.vue';
import { APP_TYPE_ORDER } from '../mapColours';
import ui from '../styles/primitives.module.css';

const router = useRouter();
const styles = useCssModule();

const APP_TYPES: string[] = [...APP_TYPE_ORDER];
const APP_STATES = ['Undecided', 'Permitted', 'Conditions', 'Rejected', 'Withdrawn', 'Referred', 'Unresolved', 'Other'];
const APP_SIZES = ['Large', 'Medium', 'Small'];

const SORT_OPTIONS: { field: SortField; label: string }[] = [
  { field: 'start_date', label: 'Date submitted' },
  { field: 'decided_date', label: 'Decision date' },
  { field: 'last_changed', label: 'Last changed' },
  { field: 'last_different', label: 'Data changed' },
  { field: 'distance', label: 'Distance' },
  { field: 'address', label: 'Address' },
  { field: 'postcode', label: 'Postcode' },
  { field: 'app_type', label: 'Application type' },
  { field: 'app_state', label: 'Decision status' },
];

const searchError = ref('');
const searchResults = ref<PlanItRecord[]>([]);
const totalResults = ref<number | undefined>(undefined);
const isSearching = ref(false);
const hasSearched = ref(false);
// Snapshot of the search area so editing the radius does not move the circle
// until the next search runs. Null when the postcode could not be geocoded.
const searchArea = ref<{ lat: number; lon: number; radiusKm: number } | null>(null);

// Saved searches, plus the set of references that are new since the last run
// (used to badge freshly-appeared results when re-running a saved search).
const savedSearches = ref<SavedSearch[]>([]);
const isSaving = ref(false);
const saveSearchMessage = ref('');
const saveSearchError = ref('');
const runningSearchId = ref<string | null>(null);
const newUids = ref<Set<string>>(new Set());

const isNewResult = (uid: string) => newUids.value.has(uid);

const fetchSavedSearches = async () => {
  try {
    savedSearches.value = await api.fetchSavedSearches();
  } catch (e) {
    console.error(e);
  }
};

// Track which downloaded applications already exist so results flip between a
// "Download" button and a "View" link.
const { apps: downloadedApps, fetchApps } = useApplications();
const isDownloaded = (reference: string) => downloadedApps.value.some((app) => app.reference === reference);
const downloadedAuthority = (reference: string) =>
  downloadedApps.value.find((app) => app.reference === reference)?.authorityId ?? DEFAULT_AUTHORITY_ID;

// Persist the last search's location across visits.
const LAST_SEARCH_KEY = 'planbrowser.lastSearch';

function loadLastSearch(): { postcode: string; radius: number } | null {
  try {
    const raw = localStorage.getItem(LAST_SEARCH_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw);
    if (typeof parsed?.postcode === 'string') {
      return { postcode: parsed.postcode, radius: normalizeRadius(parsed.radius) };
    }
  } catch {
    // localStorage unavailable or the stored value is malformed; use defaults.
  }
  return null;
}

function saveLastSearch(postcode: string, radius: number) {
  try {
    localStorage.setItem(LAST_SEARCH_KEY, JSON.stringify({ postcode, radius }));
  } catch {
    // Ignore persistence failures.
  }
}

const lastSearch = loadLastSearch();

const searchForm = ref({
  postcode: lastSearch?.postcode ?? '',
  radius: lastSearch?.radius ?? 2,
  search: '',
  developer: '',
  app_type: 'Full,Outline',
  app_state: '',
  app_size: '',
  recent: '365',
  start_date: '',
  end_date: '',
  changed: '',
  changed_start: '',
  changed_end: '',
  decided: '',
  decided_start: '',
  decided_end: '',
  different: '',
  different_start: '',
  different_end: '',
  sortField: 'start_date' as SortField,
  sortOrder: 'desc' as SortOrder,
});

type TimeFieldKey =
  | 'recent'
  | 'start_date'
  | 'end_date'
  | 'changed'
  | 'changed_start'
  | 'changed_end'
  | 'decided'
  | 'decided_start'
  | 'decided_end'
  | 'different'
  | 'different_start'
  | 'different_end';

interface TimeGroup {
  key: string;
  label: string;
  recentKey: TimeFieldKey;
  fromKey: TimeFieldKey;
  toKey: TimeFieldKey;
}

const timeGroups: TimeGroup[] = [
  { key: 'start', label: 'Start date', recentKey: 'recent', fromKey: 'start_date', toKey: 'end_date' },
  { key: 'changed', label: 'Last changed', recentKey: 'changed', fromKey: 'changed_start', toKey: 'changed_end' },
  { key: 'decided', label: 'Decided date', recentKey: 'decided', fromKey: 'decided_start', toKey: 'decided_end' },
  {
    key: 'different',
    label: 'Data changed',
    recentKey: 'different',
    fromKey: 'different_start',
    toKey: 'different_end',
  },
];

const timeModes = ref<Record<string, 'recent' | 'range'>>({
  start: 'recent',
  changed: 'recent',
  decided: 'recent',
  different: 'recent',
});

const simpleFilterKeys: (keyof SearchFilters)[] = ['search', 'developer', 'app_type', 'app_state', 'app_size'];

const buildSort = (): SortSpec => ({ field: searchForm.value.sortField, order: searchForm.value.sortOrder });

const buildFilters = (): SearchFilters => {
  const filters: SearchFilters = {};
  for (const key of simpleFilterKeys) {
    const value = searchForm.value[key];
    if (value) {
      filters[key] = String(value);
    }
  }
  for (const group of timeGroups) {
    if (timeModes.value[group.key] === 'recent') {
      const value = searchForm.value[group.recentKey];
      if (value) {
        filters[group.recentKey] = String(value);
      }
    } else {
      const from = searchForm.value[group.fromKey];
      const to = searchForm.value[group.toKey];
      if (from) {
        filters[group.fromKey] = String(from);
      }
      if (to) {
        filters[group.toKey] = String(to);
      }
    }
  }
  return filters;
};

const resetFilters = () => {
  for (const key of simpleFilterKeys) {
    searchForm.value[key] = '';
  }
  for (const group of timeGroups) {
    timeModes.value[group.key] = 'recent';
    searchForm.value[group.recentKey] = '';
    searchForm.value[group.fromKey] = '';
    searchForm.value[group.toKey] = '';
  }
};

const applyFilters = (filters: SearchFilters) => {
  resetFilters();
  for (const key of simpleFilterKeys) {
    searchForm.value[key] = filters[key] ?? '';
  }
  for (const group of timeGroups) {
    const from = filters[group.fromKey];
    const to = filters[group.toKey];
    if (from || to) {
      timeModes.value[group.key] = 'range';
      searchForm.value[group.fromKey] = from ?? '';
      searchForm.value[group.toKey] = to ?? '';
    } else {
      timeModes.value[group.key] = 'recent';
      searchForm.value[group.recentKey] = filters[group.recentKey] ?? '';
    }
  }
};

const applySearchToForm = (saved: SavedSearch) => {
  searchForm.value.postcode = saved.postcode;
  searchForm.value.radius = saved.radius;
  searchForm.value.sortField = saved.sort?.field ?? 'start_date';
  searchForm.value.sortOrder = saved.sort?.order ?? 'desc';
  applyFilters(saved.filters);
};

const FILTER_LABELS: Partial<Record<keyof SearchFilters, string>> = {
  search: 'keyword',
  developer: 'developer',
  app_type: 'type',
  app_state: 'status',
  app_size: 'size',
  recent: 'started (days)',
  start_date: 'started from',
  end_date: 'started to',
  changed: 'changed (days)',
  changed_start: 'changed from',
  changed_end: 'changed to',
  decided: 'decided (days)',
  decided_start: 'decided from',
  decided_end: 'decided to',
  different: 'data changed (days)',
  different_start: 'data changed from',
  different_end: 'data changed to',
};

const summariseFilters = (filters: SearchFilters): string => {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(filters)) {
    if (!value) {
      continue;
    }
    const label = FILTER_LABELS[key as keyof SearchFilters];
    parts.push(label ? `${label} ${value}` : value);
  }
  return parts.join(' · ');
};

const resultsWithLocations = computed(() => searchResults.value.filter(hasLocation));

const canDownload = (res: PlanItRecord) => isKnownAuthority(res.area_name);

const downloadErrors = ref<Record<string, string>>({});

const hasLocation = (r: PlanItRecord) => {
  const lat = typeof r.location_y === 'number' ? r.location_y : r.location?.coordinates?.[1];
  const lon = typeof r.location_x === 'number' ? r.location_x : r.location?.coordinates?.[0];
  return typeof lat === 'number' && typeof lon === 'number';
};

const mapRef = ref<InstanceType<typeof SearchResultsMap> | null>(null);
const mapWrapRef = ref<HTMLElement | null>(null);
const showOnMap = (uid: string) => {
  mapWrapRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  mapRef.value?.focus(uid);
};

const resultRefs = new Map<string, HTMLElement>();
const setResultRef = (uid: string, el: unknown) => {
  if (el instanceof HTMLElement) {
    resultRefs.set(uid, el);
  } else {
    resultRefs.delete(uid);
  }
};
const scrollToResult = (uid: string) => {
  const el = resultRefs.get(uid);
  if (!el) {
    return;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add(styles.resultHighlight);
  setTimeout(() => el.classList.remove(styles.resultHighlight), 2000);
};

const directReference = ref('');
const directAuthority = ref('');
const isLookingUp = ref(false);
const lookupError = ref('');
const lookupMessage = ref('');

const fetchQueue = async () => {
  await refreshQueue();
};

const getQueueStatusText = (reference: string) => {
  const status = getQueueStatus(reference);
  if (status === 'pending') {
    return 'Queued';
  }
  if (status === 'in_progress') {
    const item = queueItems.value.find((q) => q.reference === reference && q.status === 'in_progress');
    return item?.progress ? progressText(item.progress) : 'Downloading...';
  }
  if (status === 'failed') {
    return 'Failed — retry';
  }
  return 'Download';
};

const getQueueError = (reference: string) => {
  const item = queueItems.value.find((q) => q.reference === reference && q.status === 'failed');
  return item?.error;
};

const lookupReference = async () => {
  if (!directReference.value) {
    return;
  }
  const refValue = directReference.value.trim().toUpperCase();

  if (isDownloaded(refValue)) {
    router.push(applicationPath(refValue, downloadedAuthority(refValue)));
    return;
  }

  isLookingUp.value = true;
  lookupError.value = '';
  lookupMessage.value = '';

  try {
    await api.downloadApplication(refValue, directAuthority.value || DEFAULT_AUTHORITY_ID);
    await fetchQueue();
    lookupMessage.value = `${refValue} queued for download`;
    directReference.value = '';
  } catch (e: any) {
    console.error(e);
    lookupError.value = e.message || 'Failed to fetch application';
  } finally {
    isLookingUp.value = false;
  }
};

const searchPlanIt = async () => {
  if (!searchForm.value.postcode) {
    return;
  }

  const postcode = normalizePostcode(searchForm.value.postcode);
  const radius = normalizeRadius(searchForm.value.radius);
  searchForm.value.postcode = postcode;
  searchForm.value.radius = radius;
  saveLastSearch(postcode, radius);

  isSearching.value = true;
  hasSearched.value = false;
  searchError.value = '';
  newUids.value = new Set();
  searchArea.value = null;

  try {
    const filters = buildFilters();
    const [data, center] = await Promise.all([
      api.searchPlanIt(postcode, radius, filters, buildSort()),
      api.geocodePostcode(postcode).catch(() => null),
    ]);
    searchResults.value = data.records || [];
    totalResults.value = data.total;
    searchArea.value = center && Number(radius) > 0 ? { ...center, radiusKm: Number(radius) } : null;
    hasSearched.value = true;
  } catch (e: any) {
    console.error(e);
    searchError.value = e.message || 'Failed to search';
    searchResults.value = [];
    totalResults.value = undefined;
    searchArea.value = null;
  } finally {
    isSearching.value = false;
  }
};

const saveCurrentSearch = async () => {
  if (!searchForm.value.postcode) {
    return;
  }

  isSaving.value = true;
  saveSearchMessage.value = '';
  saveSearchError.value = '';

  try {
    const radius = normalizeRadius(searchForm.value.radius);
    searchForm.value.radius = radius;
    const saved = await api.saveSavedSearch({
      postcode: searchForm.value.postcode,
      radius,
      filters: buildFilters(),
      sort: buildSort(),
    });
    savedSearches.value = [saved, ...savedSearches.value];
    saveSearchMessage.value = 'Search saved';
  } catch (e: any) {
    console.error(e);
    saveSearchError.value = e.message || 'Failed to save search';
  } finally {
    isSaving.value = false;
  }
};

const runSavedSearch = async (saved: SavedSearch) => {
  runningSearchId.value = saved.id;
  searchError.value = '';
  saveSearchError.value = '';
  searchArea.value = null;

  try {
    applySearchToForm(saved);
    saveLastSearch(saved.postcode, saved.radius);
    const [{ records, previousReferences, total }, center] = await Promise.all([
      api.runSavedSearch(saved.id),
      api.geocodePostcode(saved.postcode).catch(() => null),
    ]);
    searchResults.value = records;
    totalResults.value = total;
    searchArea.value = center && Number(saved.radius) > 0 ? { ...center, radiusKm: Number(saved.radius) } : null;
    hasSearched.value = true;
    const previous = new Set(previousReferences);
    newUids.value = new Set(records.filter((r) => !previous.has(r.uid)).map((r) => r.uid));
    await fetchSavedSearches();
  } catch (e: any) {
    console.error(e);
    searchError.value = e.message || 'Failed to run saved search';
    searchResults.value = [];
    totalResults.value = undefined;
    newUids.value = new Set();
    searchArea.value = null;
  } finally {
    runningSearchId.value = null;
  }
};

const deleteSearch = async (id: string) => {
  try {
    await api.deleteSavedSearch(id);
    savedSearches.value = savedSearches.value.filter((s) => s.id !== id);
  } catch (e) {
    console.error(e);
  }
};

const downloadApp = async (reference: string, authorityId?: string) => {
  try {
    await api.downloadApplication(reference, authorityId);
    delete downloadErrors.value[reference];
    await fetchQueue();
  } catch (e: any) {
    console.error(e);
    downloadErrors.value[reference] = e.message || 'Failed to queue download';
  }
};

onMounted(() => {
  document.title = 'PlanBrowser | Search';
  fetchApps();
  fetchQueue();
  fetchSavedSearches();
});
</script>

<style module>
.page {
  display: flex;
  flex-direction: column;
  gap: 2rem;
}

.title {
  font-size: 1.25rem;
  line-height: 1.75rem;
  font-weight: 600;
  margin-bottom: 1rem;
}

.form {
  margin-bottom: 1.5rem;
}

.row {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

@media (min-width: 640px) {
  .row {
    flex-direction: row;
    align-items: flex-end;
  }
}

.colFluid {
  width: 100%;
}

@media (min-width: 640px) {
  .colFluid {
    flex: 1 1 0%;
  }
}

.colRadius {
  width: 100%;
}

@media (min-width: 640px) {
  .colRadius {
    width: 8rem;
  }
}

.colType {
  width: 100%;
}

@media (min-width: 640px) {
  .colType {
    width: 12rem;
  }
}

.colFixed {
  flex: 1 1 0%;
  max-width: 24rem;
  width: 100%;
}

.label {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 500;
  color: var(--color-gray-700);
}

.subLabel {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
}

.submit {
  flex-shrink: 0;
}

.sortRow {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin-top: 1rem;
}

@media (min-width: 640px) {
  .sortRow {
    flex-direction: row;
    align-items: flex-end;
  }
}

.details {
  margin-top: 1rem;
}

.summary {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-blue-600);
  cursor: pointer;
  user-select: none;
}

.summary:hover {
  text-decoration: underline;
}

.filters {
  display: grid;
  gap: 1rem;
  margin-top: 0.75rem;
  padding: 1rem;
  background: var(--color-gray-50);
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius-md);
}

@media (min-width: 640px) {
  .filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .filters {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.dateSection {
  margin-top: 0.5rem;
}

@media (min-width: 640px) {
  .dateSection {
    grid-column: span 2 / span 2;
  }
}

@media (min-width: 1024px) {
  .dateSection {
    grid-column: span 4 / span 4;
  }
}

.dateHeading {
  margin-bottom: 0.5rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 500;
  color: var(--color-gray-700);
}

.dateGrid {
  display: grid;
  gap: 1rem;
}

@media (min-width: 640px) {
  .dateGrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .dateGrid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.dateCard {
  padding: 0.75rem;
  background: #fff;
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius-md);
}

.dateHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.dateMode {
  font-size: 0.75rem;
  line-height: 1rem;
  padding: 0.25rem 1.5rem 0.25rem 0.375rem;
}

.rangeFields {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.errorBanner {
  margin-bottom: 1.5rem;
  padding: 1rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-red-700);
  background: var(--color-red-50);
  border: 1px solid var(--color-red-200);
  border-radius: var(--radius-md);
}

.errorBannerPlain {
  padding: 1rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-red-700);
  background: var(--color-red-50);
  border: 1px solid var(--color-red-200);
  border-radius: var(--radius-md);
}

.successBanner {
  padding: 1rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-green-700);
  background: var(--color-green-50);
  border: 1px solid var(--color-green-200);
  border-radius: var(--radius-md);
}

.resultsTitle {
  margin-bottom: 0.75rem;
  font-size: 1.125rem;
  line-height: 1.75rem;
  font-weight: 500;
}

.resultsMap {
  margin-bottom: 1.5rem;
}

.resultsList {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.resultCard {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
  padding: 1rem;
  background: #fff;
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.resultHighlight {
  box-shadow: 0 0 0 2px var(--color-blue-500);
}

.resultBody {
  min-width: 0;
}

.resultUid {
  font-weight: 700;
  overflow-wrap: break-word;
}

.resultType {
  margin-left: 0.5rem;
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 400;
  color: var(--color-gray-500);
}

.resultDesc {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-600);
  overflow-wrap: break-word;
}

.resultAddress {
  margin-top: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
}

.resultStateRow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
}

.resultActions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.5rem;
  flex-shrink: 0;
}

.viewLink {
  padding: 0.25rem 0.75rem;
  background: var(--color-blue-100);
  color: var(--color-blue-700);
  border-radius: var(--radius-md);
  font-size: 0.875rem;
  line-height: 1.25rem;
  white-space: nowrap;
}

.viewLink:hover {
  background: var(--color-blue-200);
}

.downloadButton {
  padding: 0.25rem 0.75rem;
  white-space: nowrap;
}

.notIdox {
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-400);
  white-space: nowrap;
}

.resultError {
  max-width: 240px;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-red-600);
  text-align: right;
}

.showOnMap {
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-blue-600);
  cursor: pointer;
  background: none;
  border: none;
  padding: 0;
}

.showOnMap:hover {
  text-decoration: underline;
}

.muted {
  color: var(--color-gray-500);
}

.newCount {
  margin-left: 0.5rem;
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 600;
  color: var(--color-green-700);
}

.totalCount {
  margin-left: 0.5rem;
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 400;
  color: var(--color-gray-500);
}

.newBadge {
  margin-left: 0.5rem;
  padding: 0.125rem 0.5rem;
  border-radius: 9999px;
  background: var(--color-green-100);
  color: var(--color-green-700);
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 600;
  vertical-align: middle;
}

.savedList {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.savedCard {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
  padding: 1rem;
  background: #fff;
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.savedBody {
  min-width: 0;
}

.savedTitle {
  font-weight: 700;
  overflow-wrap: break-word;
}

.savedFilters {
  margin-top: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
  overflow-wrap: break-word;
}

.savedMeta {
  margin-top: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-400);
}

.savedActions {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 0.5rem;
  flex-shrink: 0;
}

.savedDelete {
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-red-600);
  cursor: pointer;
  background: none;
  border: none;
  padding: 0;
}

.savedDelete:hover {
  text-decoration: underline;
}

.rule {
  border-color: var(--color-gray-200);
}

.lookupForm {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin-bottom: 1.5rem;
}
</style>
