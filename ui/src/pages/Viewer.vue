<template>
  <div>
    <div :class="$style.topBar">
      <router-link to="/" :class="$style.backLink">&larr; Back to all applications</router-link>
      <div :class="$style.topActions">
        <span v-if="app" :class="$style.synced">Last Synced: {{ timeAgo(app.scrapedAt) }}</span>
        <button
          v-if="app"
          @click="toggleStar"
          :disabled="savingFlags"
          :title="app.starred ? 'Remove from favourites' : 'Add to favourites'"
          :class="$style.starButton"
        >
          <svg v-if="app.starred" :class="[$style.starIcon, $style.starActive]" fill="currentColor" viewBox="0 0 20 20">
            <path
              d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"
            ></path>
          </svg>
          <svg v-else :class="$style.starIcon" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.563.563 0 00-.182-.557l-4.204-3.602a.563.563 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"
            ></path>
          </svg>
        </button>
        <button v-if="app" @click="toggleArchive" :disabled="savingFlags" :class="[ui.btn, ui.btnOutline]">
          {{ app.archived ? 'Restore' : 'Archive' }}
        </button>
        <button v-if="app" @click="syncApp" :disabled="syncing" :class="[ui.btn, ui.btnOutline]">
          {{ syncing ? 'Syncing...' : 'Sync / Update' }}
        </button>
        <a v-if="app?.portalUrl" :href="app.portalUrl" target="_blank" rel="noopener" :class="[ui.btn, ui.btnOutline]">
          View on portal
        </a>
      </div>
    </div>

    <div v-if="loading" :class="$style.muted">Loading...</div>
    <template v-else>
      <div v-if="isDownloading" :class="$style.downloadBanner">
        <svg :class="$style.downloadSpinner" viewBox="0 0 24 24" fill="none">
          <circle :class="$style.spinnerTrack" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path :class="$style.spinnerHead" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
        </svg>
        <span>
          Download in progress — details, comments and documents appear here as they're saved.
          <span v-if="downloadProgress" :class="$style.progressStrong">({{ progressText(downloadProgress) }})</span>
        </span>
      </div>
      <div v-if="waitingForDownload" :class="$style.waiting">
        Waiting for the download to start — this page will populate automatically as details are saved.
      </div>
      <div v-else-if="error" :class="$style.errorText">{{ error }}</div>
      <div v-if="syncError" :class="$style.errorBanner">
        {{ syncError }}
      </div>
      <div v-if="syncMessage" :class="$style.successBanner">
        {{ syncMessage }}
      </div>
      <div v-if="app" :class="$style.card">
        <div :class="$style.summaryGrid">
          <div>
            <div v-if="editingName" :class="$style.nameEditor">
              <input
                ref="nameInputEl"
                v-model="nameDraft"
                type="text"
                maxlength="120"
                placeholder="Custom name"
                :class="$style.nameInput"
                @keyup.enter="saveName"
                @keyup.esc="cancelEditingName"
              />
              <button @click="saveName" :disabled="savingName" :class="[ui.btn, ui.btnPrimary]">
                {{ savingName ? 'Saving…' : 'Save' }}
              </button>
              <button @click="cancelEditingName" :disabled="savingName" :class="[ui.btn, ui.btnOutline]">Cancel</button>
            </div>
            <div v-else :class="$style.titleRow">
              <h2 :class="$style.appTitle">{{ app.customName || app.reference }}</h2>
              <button
                @click="startEditingName"
                :title="app.customName ? 'Rename application' : 'Give this application a custom name'"
                :class="$style.renameButton"
              >
                <svg fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z"
                  />
                </svg>
              </button>
            </div>
            <p v-if="app.customName && !editingName" :class="$style.appReference">{{ app.reference }}</p>
            <p v-if="nameError" :class="$style.errorText">{{ nameError }}</p>
            <p :class="$style.appAddress">{{ app.address }}</p>
            <p :class="$style.appDesc">{{ app.description }}</p>
            <div :class="$style.statusWrap">
              <span :class="[ui.toneBlue, $style.statusBadge]">{{ app.status }}</span>
            </div>
            <div v-if="relatedApplications.length" :class="$style.related">
              <span :class="$style.relatedLabel">{{ relatedLabel }}</span>
              <template v-for="(rel, index) in relatedApplications" :key="rel.reference">
                <span v-if="index > 0">, </span>
                <router-link
                  v-if="rel.downloaded"
                  :to="applicationPath(rel.reference, app.authorityId ?? authorityParam)"
                  :title="relatedTitle(rel)"
                  :class="$style.relatedLink"
                  >{{ rel.reference }}</router-link
                >
                <template v-else>
                  <a
                    :href="rel.portalUrl"
                    target="_blank"
                    rel="noopener"
                    :title="relatedTitle(rel)"
                    :class="$style.relatedLink"
                    >{{ rel.reference }} ↗</a
                  >
                  <button
                    type="button"
                    @click="downloadRelated(rel)"
                    :disabled="['pending', 'in_progress'].includes(relatedDownloadStatus(rel.reference))"
                    :title="relatedDownloadError(rel.reference) || 'Download this application'"
                    :class="$style.relatedDownload"
                  >
                    {{ relatedDownloadLabel(rel.reference) }}
                  </button>
                  <span v-if="relatedDownloadError(rel.reference)" :class="$style.relatedError">
                    {{ relatedDownloadError(rel.reference) }}
                  </span>
                </template>
              </template>
            </div>
          </div>

          <div>
            <h3 :class="$style.sectionTitleBorder">Key Dates</h3>
            <dl :class="$style.datesList">
              <div v-for="(value, key) in app.dates" :key="key" :class="$style.dateRow">
                <dt :class="$style.dateTerm">{{ key }}</dt>
                <dd :class="$style.dateValue">{{ value }}</dd>
              </div>
            </dl>
          </div>
        </div>

        <div v-if="app.furtherInformation" :class="$style.furtherBox">
          <h3 :class="$style.furtherTitle">Additional Details</h3>
          <div :class="$style.furtherGrid">
            <div v-if="app.furtherInformation?.['Application Type']">
              <dt :class="$style.furtherTerm">Application Type</dt>
              <dd :class="$style.furtherValue">{{ app.furtherInformation['Application Type'] }}</dd>
            </div>
            <div v-if="app.furtherInformation?.['Case Officer']">
              <dt :class="$style.furtherTerm">Case Officer</dt>
              <dd :class="$style.furtherValue">{{ app.furtherInformation['Case Officer'] }}</dd>
            </div>
            <div v-if="app.furtherInformation?.['Ward']">
              <dt :class="$style.furtherTerm">Ward</dt>
              <dd :class="$style.furtherValue">{{ app.furtherInformation['Ward'] }}</dd>
            </div>
            <div v-if="app.importantDates?.['Determination Deadline']">
              <dt :class="$style.furtherTerm">Determination Deadline</dt>
              <dd :class="$style.furtherValue">{{ app.importantDates['Determination Deadline'] }}</dd>
            </div>
            <div v-if="app.importantDates?.['Actual Committee Date']">
              <dt :class="$style.furtherTerm">Meeting Date</dt>
              <dd :class="$style.furtherValue">
                {{ app.importantDates['Actual Committee Date'] }}
              </dd>
            </div>
            <div v-if="app.furtherInformation?.['Decision']">
              <dt :class="$style.furtherTerm">Decision</dt>
              <dd :class="$style.furtherValue">{{ app.furtherInformation['Decision'] }}</dd>
            </div>
            <div v-if="app.importantDates?.['Decision Issued Date']">
              <dt :class="$style.furtherTerm">Decision Date</dt>
              <dd :class="$style.furtherValue">{{ app.importantDates['Decision Issued Date'] }}</dd>
            </div>
          </div>
        </div>

        <div :class="$style.tabsWrap">
          <div :class="$style.tabBar">
            <nav :class="$style.tabs" aria-label="Tabs">
              <button
                v-if="keyDocs.length > 0"
                @click="activeTab = 'key-documents'"
                :class="[tabClass('key-documents'), $style.tab]"
              >
                Key Documents ({{ keyDocs.length }})
              </button>
              <button @click="activeTab = 'favourites'" :class="[tabClass('favourites'), $style.tab]">
                Favourites ({{ favouriteDocs.length }})
              </button>
              <button @click="activeTab = 'documents'" :class="[tabClass('documents'), $style.tab]">
                Documents ({{ enhancedAppDocuments.length }})
              </button>
              <button
                v-if="app.hasComments"
                @click="activeTab = 'comments'"
                :class="[tabClass('comments'), $style.tab]"
              >
                Comments ({{ commentsList.length > 0 ? commentsList.length : commentsError ? '!' : '...' }})
              </button>
              <button v-if="app.location" @click="activeTab = 'location'" :class="[tabClass('location'), $style.tab]">
                Location
              </button>
              <button @click="activeTab = 'insights'" :class="[tabClass('insights'), $style.tab]">
                Insights (beta)
              </button>
            </nav>
          </div>

          <div :class="$style.tabContent">
            <div v-show="activeTab === 'insights'">
              <div v-if="insightsStatus === 'loading'" :class="$style.muted">Loading insights…</div>
              <div v-else-if="insightsStatus === 'error' && !insights">
                <p :class="$style.errorText">{{ insightsError }}</p>
                <button @click="generateInsights()" :class="[ui.btn, ui.btnOutline]">Retry</button>
              </div>
              <template v-else-if="insights">
                <div v-if="insightsStatus === 'running'" :class="$style.insightsRunning">
                  <svg :class="$style.downloadSpinner" viewBox="0 0 24 24" fill="none">
                    <circle
                      :class="$style.spinnerTrack"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      stroke-width="4"
                    ></circle>
                    <path
                      :class="$style.spinnerHead"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    ></path>
                  </svg>
                  <div :class="$style.insightsProgress">
                    <span>{{ insightsProgressLabel || 'Updating insights…' }}</span>
                    <div v-if="insightsProgressPercent !== null" :class="$style.insightsProgressTrack">
                      <div :class="$style.insightsProgressBar" :style="{ width: insightsProgressPercent + '%' }"></div>
                    </div>
                  </div>
                </div>
                <p v-else-if="insightsStatus === 'error'" :class="$style.errorText">
                  {{ insightsError }}
                  <button @click="generateInsights()" :class="$style.insightLinkButton">Retry</button>
                </p>
                <div :class="$style.insightsSummary">
                  <p
                    v-if="insights.summary.headline && insights.summary.headline !== app.description"
                    :class="$style.insightsHeadline"
                  >
                    {{ insights.summary.headline }}
                  </p>
                  <div v-if="Object.keys(insights.summary.metrics).length" :class="$style.metricChips">
                    <span v-for="(metric, key) in insights.summary.metrics" :key="key" :class="$style.metricChip">
                      <span :class="$style.metricKey">{{ key }}</span> {{ metric.value }}
                      <a
                        v-if="metric.source"
                        :href="
                          api.documentPageUrl(
                            app.reference,
                            app.authorityId,
                            metric.source.filename,
                            metric.source.page,
                          )
                        "
                        target="_blank"
                        rel="noopener"
                        :class="$style.metricSource"
                        :title="`Open ${metric.source.filename} at page ${metric.source.page}`"
                      >
                        {{ shortDocumentName(metric.source.filename) }} p.{{ metric.source.page }}
                      </a>
                    </span>
                  </div>
                  <div v-if="insights.summary.points.length" :class="$style.insightPointsWrap">
                    <span :class="$style.insightPointsLabel">Included</span>
                    <ul :class="$style.insightPoints">
                      <li v-for="point in insights.summary.points" :key="point">{{ point }}</li>
                    </ul>
                  </div>
                  <p v-if="insights.comments.total > 0" :class="$style.commentTally">
                    Comments: {{ insights.comments.support }} support · {{ insights.comments.object }} object ·
                    {{ insights.comments.neutral }} neutral ({{ insights.comments.total }} total)
                  </p>
                  <div :class="$style.insightsActions">
                    <button @click="generateInsights()" :class="[ui.btn, ui.btnOutline]">Regenerate</button>
                    <button
                      v-if="insights.depth !== 'deep'"
                      @click="scanMoreInsights()"
                      :class="[ui.btn, ui.btnOutline]"
                      title="Scan more documents and pages — slower, but finds more visuals"
                    >
                      Scan more documents
                    </button>
                    <span v-if="insightsJustFinished" :class="$style.insightsFinished">Insights up to date</span>
                  </div>
                </div>

                <p v-if="insights.coverage || insightsGeneratedLabel" :class="$style.insightsCoverage">
                  <span v-if="insightsGeneratedLabel">Generated {{ insightsGeneratedLabel }}.</span>
                  <span v-if="insights.coverage">
                    Scanned {{ insights.coverage.documentsAnalysed }} of
                    {{ insights.coverage.documentsTotal }} documents.
                  </span>
                </p>

                <p v-if="insightsStale" :class="$style.insightsStale">
                  <span>This analysis predates the latest document changes, so its figures may be out of date.</span>
                  <button @click="generateInsights()" :class="$style.insightLinkButton">Refresh now</button>
                </p>

                <p v-if="insights.coverage?.partial" :class="$style.insightsPartial">
                  <span>Analysis was capped, so some documents weren't scanned.</span>
                  <span :class="$style.insightsPartialActions">
                    <button
                      v-if="insights.depth !== 'deep'"
                      @click="scanMoreInsights()"
                      :class="$style.insightLinkButton"
                    >
                      Scan more
                    </button>
                    <button @click="activeTab = 'documents'" :class="$style.insightLinkButton">
                      Browse all documents
                    </button>
                  </span>
                </p>

                <div v-if="insights.found?.length" :class="$style.insightToolbar">
                  <div :class="$style.insightViewToggle">
                    <button
                      :class="[insightView === 'highlights' ? $style.viewActive : $style.viewInactive]"
                      @click="insightView = 'highlights'"
                    >
                      Highlights ({{ insights.images.length }})
                    </button>
                    <button
                      v-if="hasAllFound"
                      :class="[insightView === 'all' ? $style.viewActive : $style.viewInactive]"
                      @click="insightView = 'all'"
                    >
                      All found ({{ insights.found.length }})
                    </button>
                  </div>
                  <span v-if="insights.depth === 'deep'" :class="$style.insightDepth">Deep scan</span>
                </div>

                <div v-if="insightSourceImages.length" :class="$style.insightGroups">
                  <section v-for="group in insightGroups" :key="group.kind" :class="$style.insightGroup">
                    <h3 :class="$style.insightGroupTitle">
                      {{ group.label }} <span :class="$style.insightGroupCount">{{ group.images.length }}</span>
                      <span v-if="group.truncated" :class="$style.insightGroupNote">
                        showing {{ group.selected }} of {{ group.available }} found ·
                        <button @click="activeTab = 'documents'" :class="$style.insightLinkButton">
                          view documents
                        </button>
                      </span>
                    </h3>
                    <div :class="$style.insightsGrid">
                      <figure v-for="image in group.images" :key="image.id" :class="$style.insightFigure">
                        <a
                          :href="api.documentPageUrl(app.reference, app.authorityId, image.localFilename, image.page)"
                          target="_blank"
                          rel="noopener"
                          :class="$style.insightLink"
                          :title="`Open ${image.localFilename} at page ${image.page}`"
                        >
                          <img
                            :src="api.insightImageUrl(app.reference, app.authorityId, image.imageFile)"
                            :alt="image.label"
                            loading="lazy"
                            :class="$style.insightImage"
                          />
                        </a>
                        <figcaption :class="$style.insightCaption">
                          <span :class="$style.insightKind">{{ kindLabel(image.kind) }}</span>
                          <span :class="$style.insightLabel">{{ image.label }}</span>
                          <a
                            :href="api.documentPageUrl(app.reference, app.authorityId, image.localFilename, image.page)"
                            target="_blank"
                            rel="noopener"
                            :class="$style.insightSource"
                          >
                            Page {{ image.page }} · {{ shortDocumentName(image.localFilename) }}
                          </a>
                        </figcaption>
                      </figure>
                    </div>
                  </section>
                </div>
                <p v-else :class="$style.muted">No relevant images, plans or renders were found.</p>
              </template>
              <div v-else-if="insightsStatus === 'running'" :class="$style.insightsRunning">
                <svg :class="$style.downloadSpinner" viewBox="0 0 24 24" fill="none">
                  <circle
                    :class="$style.spinnerTrack"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    stroke-width="4"
                  ></circle>
                  <path
                    :class="$style.spinnerHead"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  ></path>
                </svg>
                <div :class="$style.insightsProgress">
                  <span>{{
                    insightsProgressLabel
                      ? `${insightsProgressLabel} — this can take a minute for large applications.`
                      : 'Generating insights — this can take a minute for large applications.'
                  }}</span>
                  <div v-if="insightsProgressPercent !== null" :class="$style.insightsProgressTrack">
                    <div :class="$style.insightsProgressBar" :style="{ width: insightsProgressPercent + '%' }"></div>
                  </div>
                </div>
              </div>
              <div v-else-if="insightsStatus === 'none'">
                <p :class="$style.muted">No insights have been generated for this application yet.</p>
                <button @click="generateInsights()" :class="[ui.btn, ui.btnOutline]">Generate insights</button>
              </div>
            </div>

            <div v-show="activeTab === 'key-documents'" v-if="keyDocs.length > 0">
              <p :class="$style.keyDocsIntro">
                Ranked by what decides the application. Revisions and parts are collapsed into the newest or most
                complete copy; open a row to reach the others.
              </p>
              <DocumentList
                :docs="keyDocs"
                :reference="app.reference"
                :authority-id="app.authorityId"
                @changed="onDocChanged"
              />
            </div>

            <div v-show="activeTab === 'favourites'">
              <div v-if="favouriteDocs.length > 0">
                <DocumentList
                  :docs="favouriteDocs"
                  :reference="app.reference"
                  :authority-id="app.authorityId"
                  @changed="onDocChanged"
                />
              </div>
              <div v-else :class="$style.emptyCentre">No favourite documents. Star a document to collect it here.</div>
            </div>

            <div v-show="activeTab === 'documents'">
              <div :class="$style.docsToolbar">
                <div :class="$style.docsToolbarLeft">
                  <div :class="$style.searchWrap">
                    <svg
                      :class="$style.searchIcon"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      viewBox="0 0 24 24"
                    >
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z"
                      ></path>
                    </svg>
                    <input
                      v-model="docSearch"
                      type="text"
                      placeholder="Search documents..."
                      :class="$style.docSearch"
                    />
                    <button
                      v-if="docSearch"
                      @click="docSearch = ''"
                      :aria-label="'Clear document search'"
                      :class="$style.clearSearch"
                      title="Clear search"
                    >
                      <svg
                        :class="$style.clearIcon"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        viewBox="0 0 24 24"
                      >
                        <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"></path>
                      </svg>
                    </button>
                  </div>
                  <label
                    :class="$style.contentsLabel"
                    title="Also search inside document contents (PDFs, Word files), not just names and metadata"
                  >
                    <input v-model="searchContents" type="checkbox" :class="$style.checkbox" />
                    <span>Contents</span>
                  </label>
                </div>
                <select
                  v-if="docTypesWithCounts.length > 1"
                  v-model="selectedDocType"
                  :class="[ui.select, $style.filterSelect]"
                >
                  <option v-for="t in docTypesWithCounts" :key="t.value" :value="t.value">
                    {{ t.label }} ({{ t.count }})
                  </option>
                </select>
              </div>

              <div v-if="searchingContent" :class="$style.searchingNote">Searching document contents…</div>

              <DocumentList
                v-if="filteredDocs.length > 0"
                :docs="filteredDocs"
                :reference="app.reference"
                :authority-id="app.authorityId"
                :expand-all="docFilterActive"
                :snippets="contentSnippets"
                @changed="onDocChanged"
              />
              <div v-else-if="!searchingContent" :class="$style.emptyCentre">No documents match your search.</div>
            </div>

            <div v-if="activeTab === 'location' && app.location">
              <div :class="$style.mapFrame">
                <div ref="locationMapEl" :class="$style.locationMap" title="Application location map"></div>
              </div>
              <p :class="$style.locationNote">
                {{ locationNote }}
                &middot;
                <a :href="osmLinkUrl" target="_blank" rel="noopener" :class="$style.link">Open in OpenStreetMap</a>
              </p>
            </div>

            <div v-show="activeTab === 'comments'" v-if="app.hasComments">
              <div v-if="commentsList.length > 0">
                <div :class="$style.docsToolbar">
                  <div :class="$style.searchWrap">
                    <svg
                      :class="$style.searchIcon"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      viewBox="0 0 24 24"
                    >
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        d="M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z"
                      ></path>
                    </svg>
                    <input
                      v-model="commentSearch"
                      type="text"
                      placeholder="Search comments..."
                      :class="$style.docSearch"
                    />
                    <button
                      v-if="commentSearch"
                      @click="commentSearch = ''"
                      :aria-label="'Clear comment search'"
                      :class="$style.clearSearch"
                      title="Clear search"
                    >
                      <svg
                        :class="$style.clearIcon"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                        viewBox="0 0 24 24"
                      >
                        <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"></path>
                      </svg>
                    </button>
                  </div>
                  <select
                    v-if="commentStancesWithCounts.length > 1"
                    v-model="selectedStance"
                    :class="[ui.select, $style.filterSelect]"
                  >
                    <option v-for="t in commentStancesWithCounts" :key="t.value" :value="t.value">
                      {{ t.label }} ({{ t.count }})
                    </option>
                  </select>
                </div>
                <div v-if="filteredComments.length > 0" :class="$style.commentsWrap">
                  <ul :class="$style.commentsList">
                    <li v-for="(comment, idx) in filteredComments" :key="idx" :class="$style.comment">
                      <div :class="$style.commentHeader">
                        <div :class="$style.commentBody">
                          <div :class="$style.commentToggle" @click="comment.expanded = !comment.expanded">
                            <p :class="$style.commentTitle">
                              <span :class="$style.commentAddress"
                                ><Highlight :text="comment.address" :query="commentSearch"
                              /></span>
                              <span v-if="comment.stance" :class="[getStanceClass(comment.stance), $style.stanceBadge]"
                                ><Highlight :text="comment.stance" :query="commentSearch"
                              /></span>
                            </p>
                            <p :class="$style.commentMeta">
                              <span :class="$style.commentMetaItem"
                                ><Highlight :text="comment.date" :query="commentSearch"
                              /></span>
                            </p>
                          </div>
                          <div v-show="comment.expanded || hasCommentSearch" :class="$style.commentTextWrap">
                            <div :class="$style.commentText">
                              <Highlight :text="comment.text" :query="commentSearch" />
                            </div>
                          </div>
                        </div>
                        <div :class="$style.commentActions">
                          <button
                            type="button"
                            :class="$style.commentChevronButton"
                            :aria-expanded="comment.expanded || hasCommentSearch"
                            @click="comment.expanded = !comment.expanded"
                          >
                            <svg
                              :class="[
                                $style.commentChevron,
                                comment.expanded || hasCommentSearch ? '' : $style.commentChevronCollapsed,
                              ]"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M19 9l-7 7-7-7"
                              ></path>
                            </svg>
                          </button>
                        </div>
                      </div>
                    </li>
                  </ul>
                </div>
                <div v-else :class="$style.emptyCentre">No comments match your search.</div>
              </div>
              <div v-else-if="commentsError" :class="$style.commentsError">{{ commentsError }}</div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, computed, watch, nextTick, useCssModule } from 'vue';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  applicationPath,
  timeAgo,
  progressText,
  insightsProgressText,
  insightsProgressPercent as insightsPercent,
  shortDocumentName,
} from '../utils';
import { rankKeyDocuments } from '../../../src/keyDocuments.js';
import type {
  ApplicationMeta,
  ApplicationInsights,
  ApplicationLocation,
  Comment,
  EnhancedDocument,
  DocumentSearchHit,
  DocumentSnippet,
  InsightImageKind,
  KeyDocument,
  RelatedApplication,
} from '../../../src/types.js';
import { KIND_ORDER, KIND_GROUP_LABELS, kindLabel } from '../../../src/insights/kinds.js';
import { createMap } from '../map';
import * as api from '../api';
import { useInsights } from '../composables/useInsights';
import DocumentList from '../components/DocumentList.vue';
import Highlight from '../components/Highlight.vue';
import { useRoute } from 'vue-router';
import { getQueueStatus, queueItems, refreshQueue } from '../queueStore';
import ui from '../styles/primitives.module.css';

const route = useRoute();
const styles = useCssModule();
const refParam = computed(() => route.params.ref as string);
// References are only unique within an authority, so the viewer route carries it.
const authorityParam = computed(() => {
  const value = route.params.authority;
  return typeof value === 'string' ? value : '';
});
const app = ref<ApplicationMeta | null>(null);
const loading = ref(true);
const syncError = ref('');

// Automatically-derived summary and the most relevant images/plans/renders.
// State and polling live in the shared composable (also used by the review tool).
const {
  insights,
  progress: insightsProgress,
  status: insightsStatus,
  stale: insightsStale,
  error: insightsError,
  justFinished: insightsJustFinished,
  load: loadInsights,
  generate: generateInsights,
  reset: resetInsights,
} = useInsights(
  () => app.value?.reference ?? '',
  () => app.value?.authorityId,
);
// 'highlights' = the curated, capped set; 'all' = every distinct candidate found.
const insightView = ref<'highlights' | 'all'>('highlights');
const syncMessage = ref('');
const error = ref('');
const syncing = ref(false);
const selectedStance = ref('All');

// While the application is queued or being downloaded, its metadata is written
// to disk progressively (details, then comments, then documents), so poll the
// API while the queue item is live to stream content into this page.
const downloadingItem = computed(() =>
  queueItems.value.find(
    (q) => q.reference === refParam.value && (q.status === 'pending' || q.status === 'in_progress'),
  ),
);
const isDownloading = computed(() => !!downloadingItem.value);
const downloadProgress = computed(() => downloadingItem.value?.progress);
const waitingForDownload = computed(() => !app.value && isDownloading.value);

const commentsList = ref<Comment[]>([]);
const activeTab = ref('documents');

// References of applications already downloaded here, so a related application
// can link into its own viewer page instead of out to the portal. References are
// only unique within one authority, so match on both; an application with no
// recorded authority (legacy layout) matches on the reference alone.
const referenceKey = (authorityId: string | undefined, reference: string) =>
  `${authorityId ?? ''}|${reference.toUpperCase()}`;
const downloadedReferences = ref<{ exact: Set<string>; legacy: Set<string>; all: Set<string> }>({
  exact: new Set(),
  legacy: new Set(),
  all: new Set(),
});
const isRelatedDownloaded = (rel: RelatedApplication) => {
  const reference = rel.reference.toUpperCase();
  const authorityId = app.value?.authorityId;
  if (!authorityId) {
    return downloadedReferences.value.all.has(reference);
  }
  return (
    downloadedReferences.value.exact.has(referenceKey(authorityId, reference)) ||
    downloadedReferences.value.legacy.has(reference)
  );
};
const relatedApplications = computed(() => {
  const related = app.value?.relatedApplications ?? [];
  return related.map((rel) => ({
    ...rel,
    downloaded: isRelatedDownloaded(rel),
  }));
});
const relatedTitle = (rel: RelatedApplication & { downloaded: boolean }) =>
  [rel.description, rel.status, rel.downloaded ? undefined : 'Opens on the portal'].filter(Boolean).join(' — ');
const relatedLabel = computed(() =>
  relatedApplications.value.length === 1 ? 'Related application:' : 'Related applications:',
);

const relatedDownloadErrors = ref<Record<string, string>>({});
const relatedDownloadStatus = (reference: string) => getQueueStatus(reference);
const relatedDownloadLabel = (reference: string) => {
  const status = relatedDownloadStatus(reference);
  if (status === 'pending') {
    return 'Queued';
  }
  if (status === 'in_progress') {
    return 'Downloading…';
  }
  if (status === 'failed') {
    return 'Retry download';
  }
  return 'Download';
};
const relatedDownloadError = (reference: string) => relatedDownloadErrors.value[reference] ?? '';
const downloadRelated = async (rel: RelatedApplication) => {
  relatedDownloadErrors.value = { ...relatedDownloadErrors.value, [rel.reference]: '' };
  try {
    await api.downloadApplication(rel.reference, app.value?.authorityId ?? authorityParam.value);
    await refreshQueue();
  } catch (err: any) {
    relatedDownloadErrors.value = {
      ...relatedDownloadErrors.value,
      [rel.reference]: err.message || 'Failed to download',
    };
  }
};

async function loadDownloadedReferences() {
  try {
    const apps = await api.fetchApplications();
    const exact = new Set<string>();
    const legacy = new Set<string>();
    const all = new Set<string>();
    for (const downloaded of apps) {
      const reference = downloaded.reference.toUpperCase();
      all.add(reference);
      if (downloaded.authorityId) {
        exact.add(referenceKey(downloaded.authorityId, reference));
      } else {
        legacy.add(reference);
      }
    }
    downloadedReferences.value = { exact, legacy, all };
  } catch (e) {
    console.error(e);
  }
}
const commentsError = ref('');
const docSearch = ref('');
const commentSearch = ref('');
// Matched content context per localFilename, populated by the debounced content
// search and shown on matching document rows.
const contentSnippets = ref<Record<string, DocumentSnippet>>({});
const searchingContent = ref(false);
const searchContents = ref(true);
const getStanceClass = (stance?: string) => {
  if (!stance) {
    return ui.toneGray;
  }
  const lower = stance.toLowerCase();
  if (lower.includes('object')) {
    return ui.toneRed;
  }
  if (lower.includes('support')) {
    return ui.toneGreen;
  }
  if (lower.includes('neutral')) {
    return ui.toneYellow;
  }
  return ui.toneGray;
};
const selectedDocType = ref('All');

const docFilterActive = computed(() => docSearch.value.trim() !== '' || selectedDocType.value !== 'All');

const tabClass = (tab: string) => (activeTab.value === tab ? styles.tabActive : styles.tabInactive);

// Live progress text and bar while a scan runs, from the streamed counters.
const insightsProgressLabel = computed(() => {
  const p = insightsProgress.value;
  return p ? insightsProgressText(p) : '';
});
const insightsProgressPercent = computed<number | null>(() => {
  const p = insightsProgress.value;
  return p ? insightsPercent(p) : null;
});

// The image list currently on show: the curated highlights, or every distinct
// candidate found before the selection caps.
const insightSourceImages = computed<ApplicationInsights['images']>(() => {
  if (!insights.value) {
    return [];
  }
  if (insightView.value === 'all') {
    return insights.value.found ?? insights.value.images;
  }
  return insights.value.images;
});

// Group the flat insights image list by kind for a clearer gallery, in a stable
// order rather than by score. `available` is how many of that kind were found
// before the selection caps, so we can flag when the group is truncated.
const insightGroups = computed(() => {
  if (!insights.value) {
    return [];
  }
  const availableByKind: Record<string, number> = {};
  for (const entry of insights.value.coverage?.images ?? []) {
    availableByKind[entry.kind] = entry.available;
  }
  const groups = new Map<InsightImageKind, ApplicationInsights['images']>();
  for (const image of insightSourceImages.value) {
    const list = groups.get(image.kind) ?? [];
    list.push(image);
    groups.set(image.kind, list);
  }
  return [...groups.entries()]
    .map(([kind, images]) => {
      const available = availableByKind[kind] ?? images.length;
      return {
        kind,
        label: KIND_GROUP_LABELS[kind],
        images,
        selected: images.length,
        available,
        truncated: images.length < available,
      };
    })
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
});

const hasAllFound = computed(() => (insights.value?.found?.length ?? 0) > (insights.value?.images.length ?? 0));

// When the analysis was generated, so a cached result is never mistaken for a
// fresh one. Absolute date: "3 weeks ago" hides which report came afterwards.
const insightsGeneratedLabel = computed(() => {
  const iso = insights.value?.generatedAt;
  if (!iso) {
    return '';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
});

const locationNote = computed(() => {
  const loc = app.value?.location;
  if (!loc) {
    return '';
  }
  const kind = loc.polygons?.length
    ? 'Site boundary'
    : loc.source === 'wfs'
      ? 'Site location'
      : 'Approximate location (postcode centroid)';
  return `${kind}. Coordinates: ${loc.center.lat.toFixed(6)}, ${loc.center.lon.toFixed(6)}`;
});

const locationMapEl = ref<HTMLDivElement | null>(null);
let locationMap: L.Map | null = null;

// Convert stored [lon, lat] rings into Leaflet's [lat, lon] nested arrays.
const locationPolygons = (loc: ApplicationLocation): L.LatLngExpression[][][] =>
  (loc.polygons ?? []).map((poly) => poly.map((ring) => ring.map(([lon, lat]) => [lat, lon] as [number, number])));

const destroyLocationMap = () => {
  locationMap?.remove();
  locationMap = null;
};

const buildLocationMap = () => {
  destroyLocationMap();
  const loc = app.value?.location;
  if (!locationMapEl.value || !loc) {
    return;
  }
  const map = createMap(locationMapEl.value);
  const bounds = L.latLngBounds([]);
  for (const rings of locationPolygons(loc)) {
    L.polygon(rings, { color: '#2563eb', weight: 2, fillColor: '#2563eb', fillOpacity: 0.2 }).addTo(map);
    for (const ring of rings) {
      for (const latlng of ring) {
        bounds.extend(latlng);
      }
    }
  }
  L.marker([loc.center.lat, loc.center.lon]).addTo(map);
  bounds.extend([loc.center.lat, loc.center.lon] as L.LatLngExpression);
  map.fitBounds(bounds, { padding: [30, 30], maxZoom: 17 });
  locationMap = map;
};

const osmLinkUrl = computed(() => {
  const loc = app.value?.location;
  if (!loc) {
    return '';
  }
  return `https://www.openstreetmap.org/?mlat=${encodeURIComponent(loc.center.lat)}&mlon=${encodeURIComponent(loc.center.lon)}#map=17/${encodeURIComponent(loc.center.lat)}/${encodeURIComponent(loc.center.lon)}`;
});

// Leaflet needs a sized, mounted container, so build only while the Location
// tab is showing and tear the map down when it is hidden or the app changes.
watch(
  () => [activeTab.value, app.value?.reference] as const,
  async ([tab]) => {
    if (tab !== 'location' || !app.value?.location) {
      destroyLocationMap();
      return;
    }
    await nextTick();
    buildLocationMap();
  },
);

onBeforeUnmount(destroyLocationMap);
const syncApp = async () => {
  if (!app.value) {
    return;
  }
  syncing.value = true;
  syncError.value = '';
  syncMessage.value = '';
  try {
    await api.downloadApplication(app.value.reference, app.value.authorityId);
    syncMessage.value = 'Sync queued. Check the Queue page for progress.';
  } catch (err: any) {
    syncError.value = err.message || 'Failed to sync';
  } finally {
    syncing.value = false;
  }
};

const savingFlags = ref(false);
const editingName = ref(false);
const nameDraft = ref('');
const nameError = ref('');
const savingName = ref(false);
const nameInputEl = ref<HTMLInputElement | null>(null);

const startEditingName = async () => {
  nameDraft.value = app.value?.customName ?? '';
  nameError.value = '';
  editingName.value = true;
  await nextTick();
  nameInputEl.value?.focus();
  nameInputEl.value?.select();
};

const cancelEditingName = () => {
  editingName.value = false;
  nameError.value = '';
};

const saveName = async () => {
  if (!app.value) {
    return;
  }
  const name = nameDraft.value.trim();
  if (name.length > 120) {
    nameError.value = 'Name must be 120 characters or fewer.';
    return;
  }
  savingName.value = true;
  try {
    const flags = await api.setApplicationFlags(app.value.reference, { customName: name }, app.value.authorityId);
    app.value.customName = flags.customName;
    document.title = `PlanBrowser | ${app.value.customName || app.value.reference}`;
    editingName.value = false;
    nameError.value = '';
  } catch (e: any) {
    nameError.value = e.message || 'Failed to rename application';
  } finally {
    savingName.value = false;
  }
};

const toggleStar = async () => {
  if (!app.value) {
    return;
  }
  savingFlags.value = true;
  try {
    const flags = await api.setApplicationFlags(
      app.value.reference,
      { starred: !app.value.starred },
      app.value.authorityId,
    );
    app.value.starred = flags.starred;
  } catch (e) {
    console.error(e);
  } finally {
    savingFlags.value = false;
  }
};

const toggleArchive = async () => {
  if (!app.value) {
    return;
  }
  if (!app.value.archived) {
    const ok = window.confirm(`Archive "${app.value.reference}"? It will be hidden from the main list.`);
    if (!ok) {
      return;
    }
  }
  savingFlags.value = true;
  try {
    const flags = await api.setApplicationFlags(
      app.value.reference,
      { archived: !app.value.archived },
      app.value.authorityId,
    );
    app.value.archived = flags.archived;
  } catch (e) {
    console.error(e);
  } finally {
    savingFlags.value = false;
  }
};

const enhancedAppDocuments = computed<EnhancedDocument[]>(() => {
  if (!app.value?.documents) {
    return [];
  }
  // The portal (and therefore metadata.json) can list the same file more than
  // once. Collapse duplicates by filename so every rendered row has a unique
  // key — duplicate keys in a v-for break Vue's diffing and leave stale rows.
  const seen = new Set<string>();
  const unique = app.value.documents.filter((d) => {
    if (!d.localFilename || seen.has(d.localFilename)) {
      return false;
    }
    seen.add(d.localFilename);
    return true;
  });
  const docs: EnhancedDocument[] = unique.map((d) => ({
    ...d,
    url: api.documentUrl(app.value!.reference, app.value!.authorityId, d.localFilename),
    isSuperseded: d.documentType.toLowerCase().includes('superseded'),
    supersededBy: null,
    replaces: [],
  }));

  // Find relationships based on matching descriptions
  docs.forEach((doc) => {
    if (doc.isSuperseded && doc.description) {
      // Find newer active document with same description
      const active = docs.find(
        (d) => !d.isSuperseded && d.description?.toLowerCase() === doc.description.toLowerCase(),
      );
      if (active) {
        doc.supersededBy = active;
        active.replaces.push(doc);
      }
    }
  });
  return docs;
});

// The server ranking includes cached-insights evidence, so it is preferred;
// the local call keeps the tab populated while that request is in flight or if
// the endpoint is unavailable.
const keyDocRanking = ref<KeyDocument[] | null>(null);

const keyDocs = computed(() => {
  const docs = enhancedAppDocuments.value;
  if (!docs.length || !app.value) {
    return [];
  }
  const byFilename = new Map(docs.map((doc) => [doc.localFilename, doc]));
  const ranked = keyDocRanking.value ?? rankKeyDocuments(app.value.documents ?? []);
  return ranked
    .map((entry): EnhancedDocument | null => {
      const doc = byFilename.get(entry.filename);
      if (!doc) {
        return null;
      }
      return {
        ...doc,
        description: entry.description,
        keyReason: entry.reason,
        keyAlternatives: entry.alternatives.map((alt) => ({
          ...alt,
          url: api.documentUrl(app.value!.reference, app.value!.authorityId, alt.filename),
        })),
      };
    })
    .filter((doc): doc is EnhancedDocument => doc !== null);
});

const favouriteDocs = computed(() => {
  if (!enhancedAppDocuments.value.length) {
    return [];
  }
  return enhancedAppDocuments.value.filter((d) => d.starred);
});

const onDocChanged = (doc: EnhancedDocument, payload: { starred: boolean; note: string }) => {
  if (!app.value) {
    return;
  }
  const raw = app.value.documents.find((d) => d.localFilename === doc.localFilename);
  if (raw) {
    raw.starred = payload.starred;
    raw.note = payload.note;
  }
};

const docTypesWithCounts = computed(() => {
  if (!enhancedAppDocuments.value.length) {
    return [];
  }
  const counts: Record<string, number> = { All: enhancedAppDocuments.value.length };
  enhancedAppDocuments.value.forEach((d) => {
    const type = d.documentType;
    if (type) {
      counts[type] = (counts[type] || 0) + 1;
    }
  });
  const types = Array.from(
    new Set(enhancedAppDocuments.value.map((d) => d.documentType).filter(Boolean)),
  ).sort() as string[];

  return [
    { value: 'All', label: 'All', count: counts['All'] },
    ...types.map((t) => ({ value: t, label: t, count: counts[t] })),
  ];
});

const commentStancesWithCounts = computed(() => {
  if (!commentsList.value.length) {
    return [];
  }
  const counts: Record<string, number> = { All: commentsList.value.length };
  commentsList.value.forEach((c) => {
    const stance = c.stance || 'None';
    counts[stance] = (counts[stance] || 0) + 1;
  });

  const stances = Array.from(new Set(commentsList.value.map((c) => c.stance || 'None'))).sort() as string[];
  return [
    { value: 'All', label: 'All', count: counts['All'] },
    ...stances.map((s) => ({ value: s, label: s, count: counts[s] })),
  ];
});

const hasCommentSearch = computed(() => commentSearch.value.trim() !== '');

const filteredComments = computed(() => {
  let list = commentsList.value;
  if (selectedStance.value !== 'All') {
    list = list.filter((c) => (c.stance || 'None') === selectedStance.value);
  }
  const q = commentSearch.value.trim().toLowerCase();
  if (q) {
    list = list.filter((c) => {
      const haystack = `${c.address} ${c.date} ${c.stance} ${c.text}`.toLowerCase();
      return haystack.includes(q);
    });
  }
  return list;
});

const filteredDocs = computed(() => {
  if (!enhancedAppDocuments.value.length) {
    return [];
  }
  let docs = enhancedAppDocuments.value;
  if (selectedDocType.value !== 'All') {
    docs = docs.filter((d) => d.documentType === selectedDocType.value);
  }
  const q = docSearch.value.trim().toLowerCase();
  if (q) {
    docs = docs.filter((d) => {
      const haystack =
        `${d.description || ''} ${d.documentType || ''} ${d.localFilename || ''} ${d.datePublished || ''} ${d.note || ''}`.toLowerCase();
      return haystack.includes(q) || Object.hasOwn(contentSnippets.value, d.localFilename);
    });
  }
  return docs;
});

// Content search is debounced and server-side (PDFs are extracted on first
// search), so it runs after the instant metadata filter and merges its results
// into the same list.
let contentSearchTimer: ReturnType<typeof setTimeout> | null = null;
const runContentSearch = async (query: string) => {
  if (!app.value || !searchContents.value) {
    return;
  }
  searchingContent.value = true;
  try {
    const hits: DocumentSearchHit[] = await api.searchDocuments(app.value.reference, query, app.value.authorityId);
    // Ignore stale responses if the user has since changed the query or toggled
    // content search off.
    if (!searchContents.value || docSearch.value.trim() !== query) {
      return;
    }
    const snippets: Record<string, DocumentSnippet> = {};
    for (const hit of hits) {
      snippets[hit.filename] = hit.snippet;
    }
    contentSnippets.value = snippets;
  } catch (e) {
    console.error(e);
  } finally {
    searchingContent.value = false;
  }
};

watch([docSearch, searchContents], () => {
  if (contentSearchTimer) {
    clearTimeout(contentSearchTimer);
  }
  const query = docSearch.value.trim();
  if (!query || !searchContents.value) {
    contentSnippets.value = {};
    searchingContent.value = false;
    return;
  }
  contentSearchTimer = setTimeout(() => runContentSearch(query), 300);
});

const commentKey = (c: { address: string; date: string; stance: string }) => `${c.address}|${c.date}|${c.stance}`;

const loadComments = async () => {
  if (!app.value?.hasComments) {
    commentsList.value = [];
    commentsError.value = '';
    return;
  }
  try {
    const data = await api.fetchComments(app.value.reference, app.value.authorityId);
    // Re-fetching comments (while a download streams in) must not collapse
    // comments the user has already expanded, so keep their state by content.
    const expandedByKey = new Map<string, boolean>();
    for (const c of commentsList.value) {
      expandedByKey.set(commentKey(c), !!c.expanded);
    }
    commentsList.value = data.map((c: Comment) => ({
      ...c,
      expanded: expandedByKey.get(commentKey(c)) ?? false,
    }));
    commentsError.value = '';
  } catch (err) {
    commentsError.value = 'Failed to load comments.';
  }
};

let fetchInFlight = false;

const scanMoreInsights = () => {
  insightView.value = 'highlights';
  return generateInsights(true);
};

const loadKeyDocuments = async () => {
  if (!app.value) {
    return;
  }
  try {
    keyDocRanking.value = await api.fetchKeyDocuments(app.value.reference, app.value.authorityId);
  } catch {
    // Keep the local ranking; the endpoint only adds insights evidence.
  }
};

const fetchApp = async () => {
  const refNow = refParam.value;
  if (fetchInFlight || !refNow) {
    return;
  }
  fetchInFlight = true;
  try {
    const fresh = await api.fetchApplication(refNow, authorityParam.value);
    const firstLoad = app.value === null;
    app.value = fresh;
    error.value = '';
    document.title = `PlanBrowser | ${fresh.customName || fresh.reference}`;
    await loadComments();
    await loadInsights();
    await loadKeyDocuments();
    if (firstLoad && keyDocs.value.length > 0 && activeTab.value === 'documents') {
      activeTab.value = 'key-documents';
    }
  } catch (e: any) {
    console.error(e);
    // While the app is queued/downloading the metadata may simply not be on
    // disk yet; leave the error blank and let the next poll retry.
    if (!isDownloading.value) {
      error.value = e.message || 'Failed to load';
    }
  } finally {
    loading.value = false;
    fetchInFlight = false;
  }
};

// The queue is polled globally, so watch it and re-fetch this application
// whenever it is (or has just been) downloaded — that streams the progressively
// committed metadata into the page and grabs the final state on completion.
let lastWasDownloading = false;
watch(queueItems, async (items, oldItems) => {
  const nowDownloading = isDownloading.value;
  if (nowDownloading || lastWasDownloading) {
    lastWasDownloading = nowDownloading;
    await fetchApp();
  } else {
    lastWasDownloading = nowDownloading;
  }

  // A related download finishing elsewhere in the queue should turn its portal
  // link into an internal one and remove its download button.
  const relatedReferences = new Set((app.value?.relatedApplications ?? []).map((rel) => rel.reference));
  const relatedCompleted = items.some(
    (item) =>
      item.status === 'completed' &&
      relatedReferences.has(item.reference) &&
      !(oldItems ?? []).some((old) => old.id === item.id && old.status === 'completed'),
  );
  if (relatedCompleted) {
    await loadDownloadedReferences();
  }
});

// If the user navigates from one application to another without leaving the
// viewer, reset and load the new reference rather than showing stale content.
watch([refParam, authorityParam], () => {
  if (!refParam.value) {
    return;
  }
  resetInsights();
  app.value = null;
  keyDocRanking.value = null;
  insightView.value = 'highlights';
  error.value = '';
  commentsList.value = [];
  commentsError.value = '';
  docSearch.value = '';
  contentSnippets.value = {};
  searchingContent.value = false;
  editingName.value = false;
  nameError.value = '';
  lastWasDownloading = false;
  loading.value = true;
  loadDownloadedReferences();
  fetchApp();
});

onMounted(async () => {
  document.title = 'PlanBrowser';
  await Promise.all([fetchApp(), loadDownloadedReferences()]);
  lastWasDownloading = isDownloading.value;
});
</script>

<style module>
.muted {
  color: var(--color-gray-500);
}

.keyDocsIntro {
  margin: 0 0 0.75rem;
  font-size: 0.8125rem;
  line-height: 1.25rem;
  color: var(--color-gray-500);
}

.topBar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  column-gap: 1rem;
  row-gap: 0.5rem;
  margin-bottom: 1rem;
}

.backLink {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-blue-600);
}

.backLink:hover {
  text-decoration: underline;
}

.topActions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 1rem;
}

.synced {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-500);
}

.starButton {
  cursor: pointer;
  color: var(--color-gray-400);
  background: none;
  border: none;
  padding: 0;
}

.starButton:hover {
  color: var(--color-yellow-500);
}

.starButton:disabled {
  opacity: 0.5;
}

.starIcon {
  width: 1.5rem;
  height: 1.5rem;
}

.starActive {
  color: var(--color-yellow-400);
}

.downloadBanner {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1rem;
  padding: 1rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-blue-700);
  background: var(--color-blue-50);
  border: 1px solid var(--color-blue-200);
  border-radius: var(--radius-md);
}

.downloadSpinner {
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  animation: spin 1s linear infinite;
}

.spinnerTrack {
  opacity: 0.25;
}

.spinnerHead {
  opacity: 0.75;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.progressStrong {
  font-weight: 500;
}

.waiting {
  margin-bottom: 1rem;
  color: var(--color-gray-500);
}

.errorText {
  color: var(--color-red-600);
}

.errorBanner {
  margin-bottom: 1rem;
  padding: 1rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-red-700);
  background: var(--color-red-50);
  border: 1px solid var(--color-red-200);
  border-radius: var(--radius-md);
}

.successBanner {
  margin-bottom: 1rem;
  padding: 1rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-green-700);
  background: var(--color-green-50);
  border: 1px solid var(--color-green-200);
  border-radius: var(--radius-md);
}

.card {
  padding: 1.5rem;
  background: #fff;
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}

.summaryGrid {
  display: grid;
  gap: 2rem;
  margin-bottom: 2rem;
}

@media (min-width: 768px) {
  .summaryGrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.titleRow {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.titleRow .appTitle {
  margin-bottom: 0;
}

.appTitle {
  margin-bottom: 0.5rem;
  font-size: 1.5rem;
  line-height: 2rem;
  font-weight: 700;
}

.renameButton {
  flex-shrink: 0;
  cursor: pointer;
  padding: 0.25rem;
  color: var(--color-gray-400);
  background: none;
  border: none;
  border-radius: var(--radius-md);
}

.renameButton:hover {
  color: var(--color-blue-600);
  background: var(--color-gray-100);
}

.renameButton svg {
  width: 1.125rem;
  height: 1.125rem;
}

.nameEditor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.nameInput {
  flex: 1 1 16rem;
  min-width: 0;
  padding: 0.375rem 0.5rem;
  font-size: 1.125rem;
  line-height: 1.75rem;
  font-weight: 600;
  border: 1px solid var(--color-gray-300);
  border-radius: var(--radius-md);
}

.nameInput:focus {
  border-color: var(--color-blue-500);
}

.appReference {
  margin-bottom: 0.5rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-500);
}

.appAddress {
  margin-bottom: 0.5rem;
  font-size: 1.125rem;
  line-height: 1.75rem;
  color: var(--color-gray-700);
}

.appDesc {
  color: var(--color-gray-600);
}

.statusWrap {
  margin-top: 1rem;
}

.statusBadge {
  display: inline-flex;
  align-items: center;
  padding: 0.25rem 0.5rem;
  border-radius: var(--radius-md);
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 500;
}

.related {
  margin-top: 0.75rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-600);
}

.relatedLabel {
  margin-right: 0.25rem;
}

.relatedLink {
  font-weight: 500;
  color: var(--color-blue-600);
}

.relatedLink:hover {
  text-decoration: underline;
}

.relatedDownload {
  margin-left: 0.5rem;
  padding: 0.125rem 0.5rem;
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 500;
  color: var(--color-blue-700);
  background: #fff;
  border: 1px solid var(--color-blue-200);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.relatedDownload:hover:not(:disabled) {
  background: var(--color-blue-50);
}

.relatedDownload:disabled {
  opacity: 0.6;
  cursor: default;
}

.relatedError {
  margin-left: 0.5rem;
  font-size: 0.75rem;
  color: var(--color-red-600);
}

.sectionTitleBorder {
  margin-bottom: 0.75rem;
  padding-bottom: 0.5rem;
  font-size: 1.125rem;
  line-height: 1.75rem;
  font-weight: 600;
  border-bottom: 1px solid var(--color-gray-200);
}

.datesList > div + div {
  border-top: 1px solid var(--color-gray-100);
}

.dateRow {
  padding: 0.75rem 0.5rem;
}

@media (min-width: 640px) {
  .dateRow {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1rem;
  }
}

.dateTerm {
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 500;
  color: var(--color-gray-900);
}

.dateValue {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-700);
}

@media (min-width: 640px) {
  .dateValue {
    grid-column: span 2 / span 2;
    margin-top: 0;
  }
}

.furtherBox {
  margin-bottom: 2rem;
  padding: 1rem;
  background: var(--color-gray-50);
  border: 1px solid var(--color-gray-100);
  border-radius: var(--radius);
}

.furtherTitle {
  margin-bottom: 0.75rem;
  padding-bottom: 0.5rem;
  font-size: 1.125rem;
  line-height: 1.75rem;
  font-weight: 600;
  color: var(--color-gray-800);
  border-bottom: 1px solid var(--color-gray-200);
}

.furtherGrid {
  display: grid;
  gap: 1rem;
}

@media (min-width: 768px) {
  .furtherGrid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (min-width: 1024px) {
  .furtherGrid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.furtherTerm {
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 500;
  color: var(--color-gray-500);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.furtherValue {
  margin-top: 0.25rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-900);
}

.tabsWrap {
  margin-top: 2rem;
}

.tabBar {
  border-bottom: 1px solid var(--color-gray-200);
}

.tabs {
  display: flex;
  gap: 2rem;
  margin-bottom: -1px;
  overflow-x: auto;
}

.tab {
  padding: 1rem 0.25rem;
  border-bottom: 2px solid transparent;
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  background: none;
}

.tabActive {
  border-bottom-color: var(--color-blue-500);
  color: var(--color-blue-600);
}

.tabInactive {
  color: var(--color-gray-500);
}

.tabInactive:hover {
  color: var(--color-gray-700);
  border-bottom-color: var(--color-gray-300);
}

.tabContent {
  padding-top: 1.5rem;
}

.emptyCentre {
  padding: 1rem 0;
  text-align: center;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-500);
}

.docsToolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  column-gap: 1rem;
  row-gap: 0.5rem;
  margin-bottom: 0.75rem;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--color-gray-200);
}

.docsToolbarLeft {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.searchWrap {
  position: relative;
}

.searchIcon {
  position: absolute;
  left: 0.625rem;
  top: 50%;
  transform: translateY(-50%);
  width: 1rem;
  height: 1rem;
  color: var(--color-gray-400);
  pointer-events: none;
}

.docSearch {
  width: 100%;
  padding: 0.375rem 2rem 0.375rem 2rem;
  border: 1px solid var(--color-gray-300);
  border-radius: var(--radius-md);
  font-size: 0.875rem;
  line-height: 1.25rem;
}

@media (min-width: 640px) {
  .docSearch {
    width: 18rem;
  }
}

.docSearch:focus {
  border-color: var(--color-blue-500);
}

.clearSearch {
  position: absolute;
  right: 0.5rem;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-gray-400);
  cursor: pointer;
  background: none;
  border: none;
  padding: 0;
}

.clearSearch:hover {
  color: var(--color-gray-600);
}

.clearIcon {
  height: 1rem;
  width: 1rem;
}

.contentsLabel {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-700);
  cursor: pointer;
  user-select: none;
}

.checkbox {
  border: 1px solid var(--color-gray-300);
  border-radius: var(--radius);
  accent-color: var(--color-blue-600);
}

.filterSelect {
  padding-top: 0.25rem;
  padding-bottom: 0.25rem;
  padding-left: 0.5rem;
}

.searchingNote {
  margin-bottom: 0.5rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-400);
}

.mapFrame {
  overflow: hidden;
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius-md);
}

.locationMap {
  width: 100%;
  height: 480px;
  z-index: 0;
}

.locationNote {
  margin-top: 0.75rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
}

.link {
  color: var(--color-blue-600);
}

.link:hover {
  text-decoration: underline;
}

.commentsWrap {
  margin-top: 0.5rem;
}

.commentsList > li + li {
  border-top: 1px solid var(--color-gray-100);
}

.comment {
  padding: 0.75rem 0;
}

.commentHeader {
  display: flex;
  justify-content: space-between;
  column-gap: 1.5rem;
}

.commentBody {
  min-width: 0;
  flex: 1 1 auto;
}

.commentToggle {
  cursor: pointer;
}

.commentTitle {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: 500;
  color: var(--color-gray-900);
}

.commentAddress {
  min-width: 0;
}

.stanceBadge {
  flex-shrink: 0;
  margin-top: 0.125rem;
  display: inline-flex;
  align-items: center;
  padding: 0.125rem 0.375rem;
  border-radius: var(--radius-md);
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: 500;
}

.commentMeta {
  display: flex;
  margin-top: 0.25rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--color-gray-500);
}

.commentMetaItem {
  margin-right: 0.5rem;
}

.commentTextWrap {
  margin-top: 0.75rem;
  margin-left: 1rem;
  padding-left: 0.75rem;
  border-left: 2px solid var(--color-gray-200);
}

.commentText {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-gray-700);
  font-style: italic;
  white-space: pre-wrap;
}

.commentActions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-shrink: 0;
}

.commentChevronButton {
  cursor: pointer;
  color: var(--color-gray-400);
  background: none;
  border: none;
  padding: 0;
}

.commentChevronButton:hover {
  color: var(--color-gray-700);
}

.commentChevron {
  width: 1rem;
  height: 1rem;
  transition: transform 150ms;
}

.commentChevronCollapsed {
  transform: rotate(-90deg);
}

.commentsError {
  font-size: 0.875rem;
  line-height: 1.25rem;
  color: var(--color-red-600);
}

.insightsRunning {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--color-gray-600);
  font-size: 0.875rem;
}

.insightsProgress {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  flex: 1;
  min-width: 0;
}

.insightsProgressTrack {
  width: 100%;
  max-width: 22rem;
  height: 0.25rem;
  border-radius: 999px;
  background: var(--color-gray-200);
  overflow: hidden;
}

.insightsProgressBar {
  height: 100%;
  border-radius: 999px;
  background: var(--color-blue-500, #3b82f6);
  transition: width 0.3s ease;
}

.insightsSummary {
  margin-bottom: 1.5rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--color-gray-200);
}

.insightsHeadline {
  max-width: 70ch;
  color: var(--color-gray-800);
}

.metricChips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-top: 0.75rem;
}

.metricChip {
  display: inline-flex;
  gap: 0.3rem;
  padding: 0.125rem 0.5rem;
  border-radius: var(--radius-md);
  background: var(--color-blue-50);
  border: 1px solid var(--color-blue-200);
  color: var(--color-blue-700);
  font-size: 0.75rem;
}

.metricKey {
  color: var(--color-blue-500);
}

/* The document and page a figure came from, so the chip can be checked. */
.metricSource {
  color: var(--color-blue-500);
  text-decoration: none;
  border-bottom: 1px dotted currentColor;
}

.metricSource:hover {
  color: var(--color-blue-700);
}

.insightPointsWrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.75rem;
}

.insightPointsLabel {
  color: var(--color-gray-500);
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.insightPoints {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  list-style: none;
  padding: 0;
  margin: 0;
}

.insightPoints li {
  padding: 0.125rem 0.5rem;
  border-radius: var(--radius-md);
  background: var(--color-gray-100);
  color: var(--color-gray-700);
  font-size: 0.75rem;
}

.commentTally {
  margin-top: 0.75rem;
  font-size: 0.8125rem;
  color: var(--color-gray-600);
}

.regenerateButton {
  margin-top: 1rem;
  font-size: 0.75rem;
  padding-top: 0.25rem;
  padding-bottom: 0.25rem;
}

.insightsActions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-top: 1rem;
}

.insightsFinished {
  color: var(--color-green-700);
  font-size: 0.8125rem;
}

.insightsActions button {
  font-size: 0.75rem;
  padding-top: 0.25rem;
  padding-bottom: 0.25rem;
}

.insightToolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1.25rem;
}

.insightViewToggle {
  display: inline-flex;
  border: 1px solid var(--color-gray-300);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.insightViewToggle button {
  padding: 0.25rem 0.75rem;
  border: none;
  background: #fff;
  color: var(--color-gray-600);
  font-size: 0.8125rem;
  cursor: pointer;
}

.viewActive {
  background: var(--color-blue-600) !important;
  color: #fff !important;
}

.viewInactive:hover {
  background: var(--color-gray-100);
}

.insightDepth {
  color: var(--color-gray-500);
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.insightGroups {
  display: flex;
  flex-direction: column;
  gap: 1.75rem;
}

.insightGroupTitle {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0 0 0.75rem;
  font-size: 0.9375rem;
  color: var(--color-gray-700);
}

.insightGroupCount {
  padding: 0.0625rem 0.4375rem;
  border-radius: 999px;
  background: var(--color-gray-100);
  color: var(--color-gray-600);
  font-size: 0.75rem;
  font-weight: 400;
}

.insightGroupNote {
  color: var(--color-gray-500);
  font-size: 0.75rem;
  font-weight: 400;
}

.insightsCoverage {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin: 0 0 1rem;
  color: var(--color-gray-500);
  font-size: 0.8125rem;
}

.insightsStale {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.375rem 1rem;
  margin: 0 0 1.5rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-amber-200, #fde68a);
  border-radius: var(--radius-md);
  background: var(--color-amber-50, #fffbeb);
  color: var(--color-gray-700);
  font-size: 0.8125rem;
}

.insightsPartial {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.375rem 1rem;
  margin: 0 0 1.5rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-amber-200, #fde68a);
  border-radius: var(--radius-md);
  background: var(--color-amber-50, #fffbeb);
  color: var(--color-gray-700);
  font-size: 0.8125rem;
}

.insightsPartialActions {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 1rem;
}

.insightLinkButton {
  padding: 0;
  border: none;
  background: none;
  color: var(--color-blue-600);
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
}

.insightsGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 1.25rem;
}

.insightFigure {
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--color-gray-200);
  border-radius: var(--radius-md);
  background: #fff;
}

.insightLink {
  display: block;
}

.insightImage {
  width: 100%;
  height: 280px;
  object-fit: contain;
  background: var(--color-gray-50);
}

.insightCaption {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  padding: 0.5rem;
  font-size: 0.75rem;
}

.insightKind {
  align-self: flex-start;
  padding: 0.0625rem 0.375rem;
  border-radius: var(--radius-md);
  background: var(--color-gray-100);
  color: var(--color-gray-600);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  font-size: 0.625rem;
}

.insightLabel {
  color: var(--color-gray-800);
  line-height: 1.2;
}

.insightSource {
  margin-top: 0.125rem;
  color: var(--color-blue-600);
  font-size: 0.6875rem;
  text-decoration: none;
}

.insightSource:hover {
  text-decoration: underline;
}
</style>
