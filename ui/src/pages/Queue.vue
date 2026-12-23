<template>
  <div :class="$style.page">
    <section>
      <div :class="$style.header">
        <h2 :class="$style.title">Download Queue</h2>
        <button v-if="queueItems.length > 0" @click="clearCompletedQueue" :class="$style.clear">Clear completed</button>
      </div>

      <div v-if="queueItems.length === 0" :class="$style.muted">No active or pending downloads.</div>

      <div v-else :class="$style.list">
        <div v-for="item in queueItems" :key="item.id" :class="$style.item">
          <div :class="$style.info">
            <router-link
              v-if="item.status === 'completed' || item.status === 'in_progress' || item.status === 'pending'"
              :to="applicationPath(item.reference, item.authorityId ?? DEFAULT_AUTHORITY_ID)"
              :class="$style.refLink"
            >
              {{ item.reference }}
            </router-link>
            <div v-else :class="$style.ref">{{ item.reference }}</div>
            <div :class="$style.meta">
              <span v-if="authorityName(item.authorityId)">{{ authorityName(item.authorityId) }} • </span>
              Enqueued: {{ timeAgo(item.enqueuedAt) }}
              <span v-if="item.completedAt"> • Finished: {{ timeAgo(item.completedAt) }}</span>
            </div>
          </div>
          <div :class="$style.statusCol">
            <span v-if="item.status === 'pending'" :class="[ui.toneYellow, $style.badge]">Pending</span>
            <span v-else-if="item.status === 'in_progress'" :class="[ui.toneBlue, $style.badge]">Downloading...</span>
            <span v-else-if="item.status === 'completed'" :class="[ui.toneGreen, $style.badge]">Completed</span>
            <span v-else-if="item.status === 'failed'" :class="[ui.toneRed, $style.badge]">Failed</span>
            <span v-else-if="item.status === 'cancelled'" :class="[ui.toneGray, $style.badge]">Cancelled</span>
            <div v-if="item.status === 'in_progress' && item.progress" :class="$style.progress">
              {{ progressText(item.progress) }}
            </div>
            <div v-if="item.error" :class="$style.error" :title="item.error">{{ item.error }}</div>
            <button
              v-if="item.status === 'failed'"
              type="button"
              :disabled="busyId === item.id"
              :class="[ui.btn, ui.btnOutline, $style.action]"
              @click="retryItem(item.id)"
            >
              {{ busyId === item.id ? 'Retrying...' : 'Retry' }}
            </button>
            <button
              v-else-if="item.status === 'cancelled'"
              type="button"
              :disabled="busyId === item.id"
              :class="[ui.btn, ui.btnOutline, $style.action]"
              @click="requeueItem(item.id)"
            >
              {{ busyId === item.id ? 'Re-queueing...' : 'Re-queue' }}
            </button>
            <button
              v-else-if="item.status === 'pending' || item.status === 'in_progress'"
              type="button"
              :disabled="busyId === item.id"
              :class="[ui.btn, ui.btnOutline, $style.action]"
              @click="cancelItem(item.id)"
            >
              {{ busyId === item.id ? 'Cancelling...' : 'Cancel' }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <section>
      <div :class="$style.header">
        <h2 :class="$style.title">Insights Queue</h2>
        <button v-if="insightsQueueItems.length > 0" @click="clearInsightsQueueAction" :class="$style.clear">
          Clear finished
        </button>
      </div>

      <div v-if="insightsQueueItems.length === 0" :class="$style.muted">No insights scans active or pending.</div>

      <div v-else :class="$style.list">
        <div v-for="item in insightsQueueItems" :key="item.id" :class="$style.item">
          <div :class="$style.info">
            <router-link
              v-if="item.status !== 'cancelled'"
              :to="applicationPath(item.reference, item.authorityId ?? DEFAULT_AUTHORITY_ID)"
              :class="$style.refLink"
            >
              {{ item.reference }}
            </router-link>
            <div v-else :class="$style.ref">{{ item.reference }}</div>
            <div :class="$style.meta">
              <span v-if="authorityName(item.authorityId)">{{ authorityName(item.authorityId) }} • </span>
              {{ item.depth === 'deep' ? 'Deep scan' : 'Quick scan' }} • Enqueued: {{ timeAgo(item.enqueuedAt) }}
              <span v-if="item.completedAt"> • Finished: {{ timeAgo(item.completedAt) }}</span>
            </div>
          </div>
          <div :class="$style.statusCol">
            <span v-if="item.status === 'pending'" :class="[ui.toneYellow, $style.badge]">Pending</span>
            <span v-else-if="item.status === 'in_progress'" :class="[ui.toneBlue, $style.badge]">Scanning...</span>
            <span v-else-if="item.status === 'completed'" :class="[ui.toneGreen, $style.badge]">Completed</span>
            <span v-else-if="item.status === 'failed'" :class="[ui.toneRed, $style.badge]">Failed</span>
            <span v-else-if="item.status === 'cancelled'" :class="[ui.toneGray, $style.badge]">Cancelled</span>
            <div v-if="item.status === 'in_progress' && item.progress" :class="$style.progress">
              {{ insightsProgressText(item.progress) }}
            </div>
            <div v-if="item.error" :class="$style.error" :title="item.error">{{ item.error }}</div>
            <button
              v-if="item.status === 'failed'"
              type="button"
              :disabled="insightsBusyId === item.id"
              :class="[ui.btn, ui.btnOutline, $style.action]"
              @click="retryInsightsItem(item.id)"
            >
              {{ insightsBusyId === item.id ? 'Retrying...' : 'Retry' }}
            </button>
            <button
              v-else-if="item.status === 'cancelled'"
              type="button"
              :disabled="insightsBusyId === item.id"
              :class="[ui.btn, ui.btnOutline, $style.action]"
              @click="requeueInsightsItem(item.id)"
            >
              {{ insightsBusyId === item.id ? 'Re-queueing...' : 'Re-queue' }}
            </button>
            <button
              v-else-if="item.status === 'pending' || item.status === 'in_progress'"
              type="button"
              :disabled="insightsBusyId === item.id"
              :class="[ui.btn, ui.btnOutline, $style.action]"
              @click="cancelInsightsItem(item.id)"
            >
              {{ insightsBusyId === item.id ? 'Cancelling...' : 'Cancel' }}
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { DEFAULT_AUTHORITY_ID, authorityName } from '../../../src/authorities.js';
import { onMounted, ref } from 'vue';
import { applicationPath, timeAgo, progressText, insightsProgressText } from '../utils';
import * as api from '../api';
import { queueItems, insightsQueueItems, refreshQueue } from '../queueStore';
import ui from '../styles/primitives.module.css';

const busyId = ref('');
const insightsBusyId = ref('');

const clearCompletedQueue = async () => {
  try {
    await api.clearQueue();
    await refreshQueue();
  } catch (e) {
    console.error(e);
  }
};

const clearInsightsQueueAction = async () => {
  try {
    await api.clearInsightsQueue();
    await refreshQueue();
  } catch (e) {
    console.error(e);
  }
};

const runAction = async (id: string, action: (id: string) => Promise<void>) => {
  busyId.value = id;
  try {
    await action(id);
    await refreshQueue();
  } catch (e) {
    console.error(e);
  } finally {
    busyId.value = '';
  }
};

const retryItem = (id: string) => runAction(id, api.retryQueueItem);
const cancelItem = (id: string) => runAction(id, api.cancelQueueItem);
const requeueItem = (id: string) => runAction(id, api.requeueQueueItem);

const runInsightsAction = async (id: string, action: (id: string) => Promise<void>) => {
  insightsBusyId.value = id;
  try {
    await action(id);
    await refreshQueue();
  } catch (e) {
    console.error(e);
  } finally {
    insightsBusyId.value = '';
  }
};

const retryInsightsItem = (id: string) => runInsightsAction(id, api.retryInsightsQueueItem);
const cancelInsightsItem = (id: string) => runInsightsAction(id, api.cancelInsightsQueueItem);
const requeueInsightsItem = (id: string) => runInsightsAction(id, api.requeueInsightsQueueItem);

onMounted(() => {
  document.title = 'PlanBrowser | Queue';
  refreshQueue();
});
</script>

<style module>
.page {
  display: flex;
  flex-direction: column;
  gap: 2rem;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 1rem;
}

.title {
  font-size: 1.25rem;
  line-height: 1.75rem;
  font-weight: 600;
}

.clear {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-500);
  cursor: pointer;
  background: none;
  border: none;
}

.clear:hover {
  color: var(--color-gray-700);
}

.muted {
  color: var(--color-gray-500);
}

.list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.item {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  column-gap: 1rem;
  row-gap: 0.5rem;
  padding: 0.75rem;
  background: #fff;
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius);
  box-shadow: var(--shadow-sm);
}

.info {
  min-width: 0;
}

.refLink {
  font-weight: 500;
  color: var(--color-blue-600);
}

.refLink:hover {
  text-decoration: underline;
}

.ref {
  font-weight: 500;
}

.meta {
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
}

.statusCol {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 0.25rem 0.5rem;
  border-radius: var(--radius-md);
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 500;
}

.progress {
  margin-top: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
}

.error {
  margin-top: 0.25rem;
  max-width: 20rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-red-600);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action {
  margin-top: 0.5rem;
}
</style>
