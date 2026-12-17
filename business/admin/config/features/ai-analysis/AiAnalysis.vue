<template>
  <section class="ai-analysis" aria-labelledby="ai-analysis-title">
    <header class="ai-analysis__header">
      <div class="ai-analysis__title">
        <span class="ai-analysis__eyebrow">{{ $t('Read-only analysis') }}</span>
        <h1 id="ai-analysis-title">{{ $t('AI business analysis') }}</h1>
      </div>
      <div class="ai-analysis__header-status">
        <span class="ai-analysis__status-pill" :class="{ 'is-ready': aiConfig.configured }">
          <i aria-hidden="true" />
          {{ aiConfig.configured ? `${aiConfig.providerLabel} · ${aiConfig.model}` : $t('AI settings not configured') }}
        </span>
        <span v-if="aiConfig.visionEnabled" class="ai-analysis__status-pill is-ready">{{ $t('Vision enabled') }}</span>
        <span v-if="currentReport" class="ai-analysis__risk-pill" :data-tone="riskTone">
          {{ $t('Risk overview') }} · {{ severityLabel('high') }} {{ riskCounts.high }} · {{ severityLabel('medium') }} {{ riskCounts.medium }} · {{ severityLabel('low') }} {{ riskCounts.low }}
        </span>
        <el-button size="small" @click="refreshAiConfig">{{ $t('Refresh AI settings') }}</el-button>
      </div>
    </header>

    <el-alert v-if="feedback" :type="feedback.tone" :closable="true" show-icon class="ai-analysis__alert" :title="feedback.text" @close="feedback = null" />
    <el-alert v-if="!aiConfig.configured" type="warning" :closable="false" show-icon class="ai-analysis__alert"
      :title="$t('AI settings not configured')">
      <p>{{ $t('Open the existing AI assistant settings in the top-right toolbar to configure a provider and API key.') }}</p>
      <p v-if="aiConfigIssueText">{{ aiConfigIssueText }}</p>
    </el-alert>
    <el-alert v-if="restoredSession" type="info" :closable="false" show-icon class="ai-analysis__alert" :title="$t('Restored from session storage')" />
    <el-alert v-if="sessionNotice" type="warning" :closable="false" show-icon class="ai-analysis__alert" :title="sessionNotice" />
    <el-alert v-if="loadError" type="error" :closable="false" show-icon class="ai-analysis__alert" :title="loadError" />
    <el-alert v-if="runError" type="error" :closable="false" show-icon class="ai-analysis__alert" :title="runError" />
    <el-alert v-if="aiRunNotice" type="info" :closable="false" show-icon class="ai-analysis__alert" :title="aiRunNotice" />
    <el-alert v-if="previousPeriodError" type="warning" :closable="false" show-icon class="ai-analysis__alert" :title="previousPeriodError" />

    <details class="ai-analysis__help">
      <summary>{{ $t('Help and scope') }}</summary>
      <p>{{ $t('Read-only sample analysis help') }}</p>
      <p>{{ $t('Local metrics and deterministic checks work without AI. AI output is advisory and may be wrong.') }}</p>
    </details>

    <section class="ai-analysis__panel ai-analysis__controls">
      <div class="ai-analysis__controls-row">
        <label class="ai-analysis__field">
          <span>{{ $t('Analysis range') }}</span>
          <el-date-picker v-model="dateRange" type="daterange" value-format="YYYY-MM-DD" :clearable="false"
            :start-placeholder="$t('Start date')" :end-placeholder="$t('End date')" :disabled="loadingData || loadingAi" />
        </label>
        <label class="ai-analysis__field">
          <span>{{ $t('Store scope') }}</span>
          <el-select v-model="storeUuid" filterable clearable :disabled="loadingData || loadingAi"
            :placeholder="$t('All stores')" :aria-label="$t('Store scope')" @change="invalidateConsent">
            <el-option :label="$t('All stores')" value="" />
            <el-option v-for="store in storeOptions" :key="store.uuid" :label="storeOptionLabel(store)" :value="store.uuid" />
          </el-select>
        </label>
        <div class="ai-analysis__actions">
          <el-button type="primary" :loading="loadingData" :disabled="loadingAi" @click="loadData">{{ $t('Load local analysis') }}</el-button>
          <el-button v-if="loadingData" @click="cancelLoad">{{ $t('Cancel loading') }}</el-button>
          <el-button type="success" :loading="loadingAi" :disabled="!canRunAiButton" @click="runAi">{{ $t('Run AI analysis') }}</el-button>
          <el-button v-if="loadingAi" @click="cancelAi">{{ $t('Cancel AI analysis') }}</el-button>
        </div>
      </div>
      <div v-if="loadingData" class="ai-analysis__progress" role="status">{{ dataProgress || $t('Loading local data...') }}</div>
      <p v-if="storeError" class="ai-analysis__hint" role="alert">{{ $t('Store list unavailable') }}</p>
      <p class="ai-analysis__hint">{{ $t('Analysis range') }}: {{ dateRange?.[0] || '—' }} – {{ dateRange?.[1] || '—' }} ({{ timeZone }})</p>

      <div class="ai-analysis__projects-head">
        <h3>{{ $t('Analysis projects') }} <span class="ai-analysis__count">{{ selectedModules.length }}/{{ ANALYSIS_MODULES.length }}</span></h3>
        <div class="ai-analysis__project-actions">
          <el-button size="small" :disabled="loadingData || loadingAi" @click="selectAllModules('P0')">{{ $t('Select all P0') }}</el-button>
          <el-button size="small" :disabled="loadingData || loadingAi" @click="selectAllModules('P1')">{{ $t('Select all P1') }}</el-button>
          <el-button size="small" :disabled="loadingData || loadingAi" @click="clearModules">{{ $t('Clear selection') }}</el-button>
        </div>
      </div>
      <div class="ai-analysis__chip-grid">
        <div v-for="module in moduleGroups[0].modules" :key="module.id" class="ai-analysis__module-chip"
          :class="['is-' + moduleStatus(module.id), { 'is-selected': selectedModules.includes(module.id) }]" :title="$t(module.description)">
          <el-checkbox :model-value="selectedModules.includes(module.id)" :disabled="loadingData || loadingAi"
            @change="value => toggleModule(module.id, value)">
            {{ $t(module.label) }}
          </el-checkbox>
          <span v-if="moduleStatus(module.id) !== 'idle'" class="ai-analysis__module-chip-status" :data-status="moduleStatus(module.id)">
            {{ statusLabel(moduleStatus(module.id)) }}
          </span>
        </div>
      </div>
      <details class="ai-analysis__subdetails">
        <summary>{{ $t('P1 analysis projects') }} <span class="ai-analysis__count">{{ selectedP1Count }}/{{ P1_MODULES.length }}</span></summary>
        <div class="ai-analysis__chip-grid">
          <div v-for="module in moduleGroups[1].modules" :key="module.id" class="ai-analysis__module-chip"
            :class="['is-' + moduleStatus(module.id), { 'is-selected': selectedModules.includes(module.id) }]" :title="$t(module.description)">
            <el-checkbox :model-value="selectedModules.includes(module.id)" :disabled="loadingData || loadingAi"
              @change="value => toggleModule(module.id, value)">
              {{ $t(module.label) }}
            </el-checkbox>
            <span v-if="moduleStatus(module.id) !== 'idle'" class="ai-analysis__module-chip-status" :data-status="moduleStatus(module.id)">
              {{ statusLabel(moduleStatus(module.id)) }}
            </span>
          </div>
        </div>
      </details>

      <label v-if="selectedModules.includes('qa')" class="ai-analysis__field ai-analysis__question">
        <span>{{ $t('Question for read-only Q&A') }}</span>
        <el-input v-model="question" type="textarea" :rows="2" maxlength="500" show-word-limit
          :disabled="loadingData || loadingAi" :placeholder="$t('Question placeholder')" />
      </label>

      <div v-if="selectedModules.includes('supplier_invoice_review')" class="ai-analysis__files">
        <div class="ai-analysis__files-head">
          <strong>{{ $t('Supplier documents') }}</strong>
          <span class="ai-analysis__hint">{{ files.length }} / {{ MAX_ATTACHMENTS }}</span>
        </div>
        <input ref="fileInput" type="file" multiple :accept="ATTACHMENT_ACCEPT" :disabled="loadingData || loadingAi" @change="onFilesSelected" />
        <p class="ai-analysis__hint">{{ $t('Up to 4 files, 5 MiB each. Text, CSV, JSON, Markdown, XLSX, DOCX and supported images follow the existing assistant attachment limits.') }}</p>
        <ul v-if="files.length" class="ai-analysis__file-list">
          <li v-for="file in files" :key="file.id">
            <span>{{ file.name }} · {{ formatBytes(file.size) }}</span>
            <el-button size="small" text type="danger" :disabled="loadingAi" @click="removeFile(file)">{{ $t('Remove') }}</el-button>
          </li>
        </ul>
        <el-alert v-if="files.some(file => file.kind === 'image') && !aiConfig.visionEnabled" type="warning" :closable="false" show-icon
          :title="$t('Images require vision enabled in the existing AI assistant settings.')" />
        <el-alert v-for="(fileError, index) in fileErrors" :key="index" type="error" :closable="false" show-icon
          :title="$t('File rejected: {name}', { name: fileError.name || '' }) + ' ' + fileError.label" />
      </div>
      <p v-if="aiConfigIssueText" class="ai-analysis__hint">{{ aiConfigIssueText }}</p>
    </section>

    <section v-if="packet && disclosure" class="ai-analysis__panel ai-analysis__disclosure">
      <header class="ai-analysis__section-head">
        <h2>{{ $t('Confirm what will be sent') }}</h2>
        <button type="button" class="ai-analysis__toggle" @click="uiOpen.disclosure = !uiOpen.disclosure">
          {{ uiOpen.disclosure ? $t('Collapse') : $t('Expand') }}
        </button>
      </header>
      <div v-if="uiOpen.disclosure">
        <div class="ai-analysis__disclosure-grid">
          <div><strong>{{ $t('Provider') }}</strong><span>{{ aiConfig.providerLabel }}</span></div>
          <div><strong>{{ $t('Model') }}</strong><span>{{ aiConfig.model || '—' }}</span></div>
          <div><strong>{{ $t('Analysis range') }}</strong><span>{{ packet.scope.rangeStart }} – {{ packet.scope.rangeEnd }} ({{ packet.scope.timezone }})</span></div>
          <div><strong>{{ $t('Store scope') }}</strong><span>{{ packet.scope.storeName || $t('All stores') }}</span></div>
          <div><strong>{{ $t('Projects') }}</strong><span>{{ selectedModuleObjects.map(module => $t(module.label)).join(', ') }}</span></div>
          <div><strong>{{ $t('Records to include') }}</strong><span>{{ $t('Orders') }} {{ disclosure.counts.orders }} · {{ $t('Invoices') }} {{ disclosure.counts.invoices }} · {{ $t('Order items') }} {{ disclosure.counts.items }} · {{ $t('Stores') }} {{ disclosure.counts.stores }} · {{ $t('Anomalies') }} {{ disclosure.counts.anomalies }}</span></div>
        </div>
        <div class="ai-analysis__chips">
          <el-tag v-for="category in disclosure.fieldCategories" :key="category" size="small" effect="plain">{{ fieldCategoryLabel(category) }}</el-tag>
          <el-tag v-if="disclosure.truncated" size="small" type="warning" effect="plain">{{ $t('Truncated or trimmed') }}</el-tag>
        </div>
        <details class="ai-analysis__subdetails">
          <summary>{{ $t('Show packet preview') }} ({{ disclosure.packetBytes }} bytes)</summary>
          <pre class="ai-analysis__pre">{{ packetPreview }}</pre>
        </details>
      </div>
      <div class="ai-analysis__consent-box">
        <el-checkbox v-model="consent" :disabled="!aiConfig.configured || loadingData || loadingAi">
          {{ $t('Data sent confirmation checkbox') }}
        </el-checkbox>
        <span v-if="consent" class="ai-analysis__badge is-confirmed">{{ $t('Confirmed') }}</span>
      </div>
    </section>

    <section v-if="loadingAi && currentModule" class="ai-analysis__panel ai-analysis__running">
      <div class="ai-analysis__running-head">
        <span class="ai-analysis__spinner" aria-hidden="true" />
        <strong>{{ $t('Running module', { module: $t(currentModule.label) }) }}</strong>
        <span class="ai-analysis__hint">{{ $t('Streaming response...') }}</span>
      </div>
      <div class="ai-analysis__pipeline">
        <span v-for="module in selectedModuleObjects" :key="module.id" class="ai-analysis__pipeline-chip" :data-status="moduleStatus(module.id)">
          {{ $t(module.label) }}
        </span>
      </div>
      <pre class="ai-analysis__pre ai-analysis__stream">{{ streamText }}</pre>
    </section>

    <template v-if="currentReport && summary">
      <section v-if="orderedReportModules.length" class="ai-analysis__panel ai-analysis__conclusions">
        <header class="ai-analysis__section-head">
          <div>
            <h2>{{ $t('Analysis conclusions') }}</h2>
            <p class="ai-analysis__sub">{{ $t('AI output is advisory, based on the sample') }}</p>
          </div>
          <span class="ai-analysis__badge ai-analysis__badge--ai">{{ $t('AI interpretation') }}</span>
        </header>
        <div class="ai-analysis__conclusion-grid">
          <article v-for="module in orderedReportModules" :key="'conclusion-' + module.id" class="ai-analysis__conclusion-card" :data-level="moduleRiskLevel(module.id)">
            <header>
              <strong>{{ $t(module.label) }}</strong>
              <span v-if="moduleRiskCount(module.id)" class="ai-analysis__badge" :data-severity="moduleRiskLevel(module.id)">{{ $t('Risk signals') }} {{ moduleRiskCount(module.id) }}</span>
            </header>
            <p>{{ conclusionText(currentReport.aiReports[module.id]) }}</p>
          </article>
        </div>
      </section>

      <section class="ai-analysis__risk-panel" :data-tone="riskTone">
        <div class="ai-analysis__risk-head">
          <div>
            <span class="ai-analysis__eyebrow">{{ $t('Risk overview') }}</span>
            <h2>{{ $t('{high} high, {medium} medium, {low} low local signals', { high: riskCounts.high, medium: riskCounts.medium, low: riskCounts.low }) }}</h2>
          </div>
          <div class="ai-analysis__risk-stats">
            <div class="ai-analysis__risk-stat" data-severity="high"><strong>{{ riskCounts.high }}</strong><span>{{ severityLabel('high') }}</span></div>
            <div class="ai-analysis__risk-stat" data-severity="medium"><strong>{{ riskCounts.medium }}</strong><span>{{ severityLabel('medium') }}</span></div>
            <div class="ai-analysis__risk-stat" data-severity="low"><strong>{{ riskCounts.low }}</strong><span>{{ severityLabel('low') }}</span></div>
            <div class="ai-analysis__risk-stat ai-analysis__risk-stat--ai"><strong>{{ aiRiskCount }}</strong><span>{{ $t('AI hypotheses') }}</span></div>
          </div>
        </div>
        <div v-if="topRiskCards.length" class="ai-analysis__risk-grid">
          <article v-for="item in topRiskCards" :key="item.key" class="ai-analysis__risk-card" :data-severity="item.severity">
            <div class="ai-analysis__risk-card-head">
              <span class="ai-analysis__badge" :data-severity="item.severity">{{ severityLabel(item.severity) }}</span>
              <span class="ai-analysis__badge ai-analysis__badge--local">{{ $t('Local check') }}</span>
              <span class="ai-analysis__risk-ref">{{ item.refs || '—' }}</span>
            </div>
            <strong>{{ item.title }}</strong>
            <small v-if="item.subtitle">{{ item.subtitle }}</small>
            <small v-if="item.detail">{{ item.detail }}</small>
          </article>
        </div>
        <div v-if="aiRiskHighlights.length" class="ai-analysis__risk-grid">
          <article v-for="item in aiRiskHighlights" :key="item.key" class="ai-analysis__risk-card is-ai" :data-severity="item.severity">
            <div class="ai-analysis__risk-card-head">
              <span class="ai-analysis__badge" :data-severity="item.severity">{{ severityLabel(item.severity) }}</span>
              <span class="ai-analysis__badge ai-analysis__badge--ai">{{ $t('AI interpretation') }}</span>
              <span class="ai-analysis__risk-ref">{{ item.moduleLabel }}</span>
            </div>
            <strong>{{ item.statement }}</strong>
          </article>
        </div>
        <p v-if="!topRiskCards.length && !aiRiskHighlights.length" class="ai-analysis__hint">{{ $t('No high-priority risk signals in this sample') }}</p>
      </section>

      <section class="ai-analysis__panel">
        <header class="ai-analysis__section-head">
          <div>
            <h2>{{ $t('Coverage and local facts') }}</h2>
            <p class="ai-analysis__sub">{{ $t('Calculated locally') }} · {{ formatAnalysisTime(currentReport.createdAt, locale) }}</p>
          </div>
          <div class="ai-analysis__report-actions">
            <el-button type="primary" :disabled="reportAlreadySaved" @click="saveCurrentReport">
              {{ reportAlreadySaved ? $t('Saved to this browser') : $t('Save to this browser') }}
            </el-button>
            <el-button @click="downloadMarkdown">{{ $t('Download Markdown') }}</el-button>
            <el-button @click="downloadJson">{{ $t('Download JSON') }}</el-button>
            <el-button @click="downloadCsv">{{ $t('Download CSV') }}</el-button>
          </div>
        </header>

        <div class="ai-analysis__kpi-grid">
          <div class="ai-analysis__kpi-card">
            <span>{{ $t('Orders') }}</span>
            <strong>{{ summary.coverage?.orders?.loaded ?? 0 }}</strong>
            <small>{{ summary.coverage?.orders?.truncated ? $t('Truncated') : $t('OK') }}</small>
          </div>
          <div class="ai-analysis__kpi-card">
            <span>{{ $t('Invoices') }}</span>
            <strong>{{ summary.coverage?.invoices?.loaded ?? 0 }}</strong>
            <small>{{ summary.coverage?.invoices?.truncated ? $t('Truncated') : $t('OK') }}</small>
          </div>
          <div class="ai-analysis__kpi-card">
            <span>{{ $t('Order items') }}</span>
            <strong>{{ summary.coverage?.items?.loadedOrders ?? 0 }}<small>/{{ summary.coverage?.items?.requestedOrders ?? 0 }}</small></strong>
            <small>{{ summary.coverage?.items?.truncated ? $t('Truncated') : $t('Coverage') }}</small>
          </div>
          <div class="ai-analysis__kpi-card" :data-severity="summary.metrics?.['anomalies.high'] ? 'high' : 'normal'">
            <span>{{ $t('Anomalies') }}</span>
            <strong>{{ summary.metrics?.['anomalies.total'] ?? 0 }}</strong>
            <small>{{ severityLabel('high') }} {{ riskCounts.high }} · {{ severityLabel('medium') }} {{ riskCounts.medium }}</small>
          </div>
          <div class="ai-analysis__kpi-card">
            <span>{{ $t('Stores') }}</span>
            <strong>{{ summary.coverage?.stores?.loaded ?? 0 }}</strong>
            <small>{{ summary.storeSummaries?.length ?? 0 }} {{ $t('Stores') }}</small>
          </div>
          <div class="ai-analysis__kpi-card">
            <span>{{ $t('Promotion usage review') }}</span>
            <strong>{{ summary.promotion?.appliedOrders ?? 0 }}</strong>
            <small>{{ $t('Customer repeat clues') }}: {{ summary.customerRepeat?.repeatCustomers ?? 0 }}</small>
          </div>
        </div>

        <div class="ai-analysis__chart-grid">
          <article class="ai-analysis__chart-card ai-analysis__chart-card--wide">
            <h3>{{ $t('Order trend') }}</h3>
            <AnalysisTrend :labels="trendLabels" :series="trendSeries" :aria-label="$t('Order trend')" :empty-text="$t('Insufficient sample data')" />
          </article>
          <article class="ai-analysis__chart-card">
            <h3>{{ $t('Order status chart') }}</h3>
            <AnalysisDonut :segments="orderStatusSegments" :center-label="$t('Orders')" :total-display="String(summary.coverage?.orders?.loaded ?? 0)"
              :empty-text="$t('Insufficient sample data')" :aria-label="$t('Order status chart')" />
          </article>
          <article class="ai-analysis__chart-card">
            <h3>{{ $t('Invoice status chart') }}</h3>
            <AnalysisDonut :segments="invoiceStatusSegments" :center-label="$t('Invoices')" :total-display="String(summary.coverage?.invoices?.loaded ?? 0)"
              :empty-text="$t('Insufficient sample data')" :aria-label="$t('Invoice status chart')" />
          </article>
          <article class="ai-analysis__chart-card">
            <h3>{{ $t('Risk distribution') }}</h3>
            <AnalysisDonut :segments="riskSegments" :center-label="$t('Anomalies')" :total-display="String(summary.metrics?.['anomalies.total'] ?? 0)"
              :empty-text="$t('Insufficient sample data')" :aria-label="$t('Risk distribution')" />
          </article>
          <article class="ai-analysis__chart-card">
            <h3>{{ $t('Store comparison chart') }}</h3>
            <AnalysisBars :items="storeBars" :empty-text="$t('Insufficient sample data')" />
          </article>
          <article class="ai-analysis__chart-card">
            <h3>{{ $t('Top items chart') }}</h3>
            <AnalysisBars :items="topItemBars" :empty-text="$t('No item detail sample')" />
          </article>
        </div>

        <div class="ai-analysis__local-details">
          <details class="ai-analysis__subdetails">
            <summary>{{ $t('Currency details') }} <span class="ai-analysis__count">{{ (summary.currencies || []).length }}</span></summary>
            <div class="ai-analysis__table-wrap">
              <table class="ai-analysis__table">
                <thead><tr>
                  <th>{{ $t('Currency') }}</th><th>{{ $t('Order count') }}</th><th>{{ $t('Order total') }}</th>
                  <th>{{ $t('Average order') }}</th><th>{{ $t('Invoice amount') }}</th><th>{{ $t('Refunded') }}</th><th>{{ $t('Invoice net') }}</th>
                </tr></thead>
                <tbody>
                  <tr v-for="row in summary.currencies || []" :key="row.currency">
                    <td>{{ row.currency }}</td><td>{{ row.orderCount }}</td>
                    <td>{{ formatMoney(row.orderTotalMinor, row.currency) }}</td>
                    <td>{{ formatMoney(row.averageOrderMinor, row.currency) }}</td>
                    <td>{{ formatMoney(row.invoiceAmountMinor, row.currency) }}</td>
                    <td>{{ formatMoney(row.invoiceRefundedMinor, row.currency) }}</td>
                    <td>{{ formatMoney(row.invoiceNetMinor, row.currency) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
          <details class="ai-analysis__subdetails">
            <summary>{{ $t('Status counts') }} <span class="ai-analysis__count">{{ objectEntries(summary.orderStatusCounts).length + objectEntries(summary.invoiceStatusCounts).length }}</span></summary>
            <p class="ai-analysis__inline-list">
              <span v-for="[status, count] in objectEntries(summary.orderStatusCounts)" :key="'order-' + status">{{ $t('Orders') }} · {{ status }}: {{ count }}</span>
              <span v-for="[status, count] in objectEntries(summary.invoiceStatusCounts)" :key="'invoice-' + status">{{ $t('Invoices') }} · {{ status }}: {{ count }}</span>
            </p>
          </details>
          <details class="ai-analysis__subdetails">
            <summary>{{ $t('Top items') }} <span class="ai-analysis__count">{{ (summary.topItems || []).length }}</span></summary>
            <div v-if="summary.topItems?.length" class="ai-analysis__table-wrap">
              <table class="ai-analysis__table">
                <thead><tr><th>{{ $t('Item') }}</th><th>{{ $t('Spec') }}</th><th>{{ $t('Quantity') }}</th><th>{{ $t('Price') }}</th><th>{{ $t('Known cost') }}</th><th>{{ $t('Known profit') }}</th></tr></thead>
                <tbody>
                  <tr v-for="item in summary.topItems" :key="item.name + item.spec + item.currency">
                    <td>{{ item.name }}</td><td>{{ item.spec || '—' }}</td><td>{{ item.quantity }}</td>
                    <td>{{ formatMoney(item.priceMinor, item.currency) }}</td>
                    <td>{{ formatMoney(item.costMinor, item.currency) }}</td>
                    <td>{{ formatMoney(item.profitMinor, item.currency) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="ai-analysis__hint">{{ $t('No item detail sample') }}</p>
          </details>
          <details class="ai-analysis__subdetails">
            <summary>{{ $t('Local anomaly checks') }} <span class="ai-analysis__count">{{ (summary.anomalies || []).length }}</span></summary>
            <p v-if="!summary.anomalies?.length" class="ai-analysis__hint">{{ $t('No local anomalies in the sample.') }}</p>
            <div v-else class="ai-analysis__table-wrap">
              <table class="ai-analysis__table">
                <thead><tr><th>{{ $t('Severity') }}</th><th>{{ $t('Code') }}</th><th>{{ $t('Reference') }}</th><th>{{ $t('Details') }}</th></tr></thead>
                <tbody>
                  <tr v-for="anomaly in summary.anomalies" :key="anomaly.id">
                    <td><span class="ai-analysis__badge" :data-severity="anomaly.severity">{{ severityLabel(anomaly.severity) }}</span></td>
                    <td>{{ anomalyLabel(anomaly.code) }}</td>
                    <td>{{ anomalyRefs(anomaly) || '—' }}</td>
                    <td>{{ anomaly.label || anomalyDetail(anomaly) || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </details>
          <details class="ai-analysis__subdetails">
            <summary>{{ $t('Data quality') }} <span class="ai-analysis__count">{{ (summary.dataQuality || []).length }}</span></summary>
            <p v-if="!summary.dataQuality?.length" class="ai-analysis__hint">{{ $t('OK') }}</p>
            <ul v-else class="ai-analysis__quality-list">
              <li v-for="item in summary.dataQuality" :key="item.code + ':' + item.count">
                <span class="ai-analysis__badge" :data-severity="item.severity">{{ severityLabel(item.severity === 'error' ? 'high' : item.severity === 'warn' ? 'medium' : 'low') }}</span>
                <span>{{ qualityLabel(item.code) }}</span>
                <strong>{{ item.count }}</strong>
              </li>
            </ul>
          </details>
          <details class="ai-analysis__subdetails">
            <summary>{{ $t('Local deterministic metrics') }} <span class="ai-analysis__count">{{ (summary.metricList || []).length }}</span></summary>
            <div class="ai-analysis__table-wrap ai-analysis__metrics-table">
              <table class="ai-analysis__table">
                <thead><tr><th>{{ $t('Key') }}</th><th>{{ $t('Value') }}</th></tr></thead>
                <tbody><tr v-for="row in summary.metricList || []" :key="row.key"><td><code>{{ row.key }}</code></td><td>{{ row.display ?? row.value }}</td></tr></tbody>
              </table>
            </div>
          </details>
        </div>
      </section>

      <section class="ai-analysis__panel">
        <header class="ai-analysis__section-head">
          <div>
            <h2>{{ $t('AI analysis reports') }}</h2>
            <p class="ai-analysis__sub">{{ $t('AI output is advisory, based on the sample') }} · {{ currentReport.provider ? `${currentReport.provider.label || currentReport.provider.provider} · ${currentReport.provider.model}` : $t('No AI provider') }}</p>
          </div>
          <span class="ai-analysis__badge ai-analysis__badge--ai">{{ $t('AI interpretation') }}</span>
        </header>
        <div class="ai-analysis__pipeline ai-analysis__pipeline--summary">
          <span v-for="module in selectedModuleObjects" :key="module.id" class="ai-analysis__pipeline-chip" :data-status="moduleStatus(module.id)">
            {{ $t(module.label) }} · {{ statusLabel(moduleStatus(module.id)) }}
          </span>
        </div>
        <p v-if="!orderedReportModules.length && !errorEntries.length" class="ai-analysis__hint">{{ $t('AI reports are waiting or not selected.') }}</p>

        <article v-for="module in orderedReportModules" :key="module.id" class="ai-analysis__report-card" :data-level="moduleRiskLevel(module.id)">
          <button type="button" class="ai-analysis__report-toggle" :aria-expanded="Boolean(expandedReports[module.id])" @click="toggleReport(module.id)">
            <span class="ai-analysis__report-marker" :data-severity="moduleRiskLevel(module.id)" aria-hidden="true" />
            <div class="ai-analysis__report-title">
              <h3>{{ $t(module.label) }} <small>{{ module.id }}</small></h3>
              <p class="ai-analysis__headline">{{ conclusionText(currentReport.aiReports[module.id]) }}</p>
            </div>
            <div class="ai-analysis__report-badges">
              <span v-if="moduleRiskCount(module.id)" class="ai-analysis__badge" :data-severity="moduleRiskLevel(module.id)">{{ $t('Risk signals') }} {{ moduleRiskCount(module.id) }}</span>
              <span class="ai-analysis__badge" :data-severity="confidenceSeverity(currentReport.aiReports[module.id].key_findings?.[0]?.confidence)">{{ $t('Key findings') }} {{ (currentReport.aiReports[module.id].key_findings || []).length }}</span>
              <span class="ai-analysis__badge ai-analysis__badge--ai">{{ $t('AI interpretation') }}</span>
              <span class="ai-analysis__chevron" :class="{ 'is-open': expandedReports[module.id] }" aria-hidden="true">⌄</span>
            </div>
          </button>
          <div v-if="expandedReports[module.id]" class="ai-analysis__report-body">
            <p v-if="summaryText(module.id)" class="ai-analysis__report-summary"><strong>{{ $t('Summary') }}:</strong> {{ summaryText(module.id) }}</p>
            <p v-if="aiWarnings[module.id]?.length" class="ai-analysis__hint">{{ warningLabel(aiWarnings[module.id]) }}</p>
            <h4>{{ $t('Key findings') }} <span class="ai-analysis__count">{{ (currentReport.aiReports[module.id].key_findings || []).length }}</span></h4>
            <ul class="ai-analysis__findings">
              <li v-for="(finding, index) in currentReport.aiReports[module.id].key_findings || []" :key="index" :data-kind="finding.kind">
                <div class="ai-analysis__finding-head">
                  <span class="ai-analysis__badge" :data-kind="finding.kind">{{ kindLabel(finding.kind) }}</span>
                  <span class="ai-analysis__badge" :data-severity="confidenceSeverity(finding.confidence)">{{ confidenceLabel(finding.confidence) }}</span>
                  <span v-if="finding.evidence?.length" class="ai-analysis__finding-evidence">{{ $t('Evidence') }}: {{ evidenceLabel(finding.evidence) }}</span>
                </div>
                <p>{{ finding.statement }}</p>
              </li>
            </ul>
            <div class="ai-analysis__report-sections">
              <div v-for="section in reportSections" :key="section.key" v-show="(currentReport.aiReports[module.id][section.key] || []).length" class="ai-analysis__report-section" :data-tone="section.tone">
                <h4>{{ $t(section.label) }} <span class="ai-analysis__count">{{ (currentReport.aiReports[module.id][section.key] || []).length }}</span></h4>
                <ul>
                  <li v-for="(item, index) in currentReport.aiReports[module.id][section.key]" :key="index">
                    <span>{{ typeof item === 'string' ? item : item.statement }}</span>
                    <small v-if="item.evidence?.length">{{ $t('Evidence') }}: {{ evidenceLabel(item.evidence) }}</small>
                  </li>
                </ul>
              </div>
            </div>
            <p class="ai-analysis__disclaimer">{{ currentReport.aiReports[module.id].disclaimer }}</p>
          </div>
        </article>

        <article v-for="entry in errorEntries" :key="entry.id" class="ai-analysis__error-card">
          <header class="ai-analysis__error-head">
            <strong>{{ entry.module ? $t(entry.module.label) : entry.id }} <small>{{ entry.id }}</small></strong>
            <span class="ai-analysis__badge" data-severity="high">{{ $t('Failed') }}</span>
          </header>
          <p class="ai-analysis__error-message">{{ errorLabel(entry.entry.code) }}</p>
          <p v-if="entry.entry.message" class="ai-analysis__hint">{{ entry.entry.message }}</p>
          <template v-if="entry.entry.raw">
            <div class="ai-analysis__error-actions">
              <el-button size="small" @click="downloadRawOutput(entry.id)">{{ $t('Download raw output') }}</el-button>
            </div>
            <details class="ai-analysis__subdetails">
              <summary>{{ $t('Raw model output (unvalidated)') }}</summary>
              <pre class="ai-analysis__pre">{{ entry.entry.raw }}</pre>
            </details>
          </template>
        </article>
      </section>
    </template>

    <section class="ai-analysis__panel ai-analysis__saved-panel">
      <details class="ai-analysis__subdetails" :open="!currentReport && savedReports.length > 0">
        <summary>{{ $t('Saved reports') }} <span class="ai-analysis__count">{{ savedReports.length }}</span></summary>
        <div v-if="savedReports.length" class="ai-analysis__saved-list">
          <div v-for="report in savedReports" :key="report.id" class="ai-analysis__saved-item">
            <div>
              <strong>{{ report.title }}</strong>
              <small>{{ formatAnalysisTime(report.createdAt, locale) }} · {{ report.provider ? `${report.provider.label || report.provider.provider} · ${report.provider.model}` : $t('No AI provider') }}</small>
              <small>{{ report.scope?.rangeStart }} – {{ report.scope?.rangeEnd }} · {{ report.scope?.storeName || $t('All stores') }}</small>
            </div>
            <div class="ai-analysis__saved-actions">
              <el-button size="small" @click="openSavedReport(report)">{{ $t('Open') }}</el-button>
              <el-button size="small" type="danger" plain @click="deleteReport(report)">{{ $t('Delete') }}</el-button>
            </div>
          </div>
          <el-button size="small" type="danger" text @click="clearSavedReportsAction">{{ $t('Clear all saved reports') }}</el-button>
        </div>
        <p v-else class="ai-analysis__hint">{{ $t('No saved reports yet.') }}</p>
      </details>
    </section>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { getLocale, t } from '@/i18n'
import { getToken } from '@/utils/auth'
import request from '@/utils/request'
import {
  addAttachments,
  ATTACHMENT_ACCEPT,
  MAX_ATTACHMENTS,
  releaseAttachment,
  releaseAttachments
} from '../../../../../apps/admin-agent/src/attachments.js'
import {
  defaultDateRange,
  loadAnalysisData,
  loadStoreList,
  localTimeZone,
  previousDateRange,
  resolveDateRange
} from './analysis-data.mjs'
import { buildLocalAnalysis } from './analysis-metrics.mjs'
import { formatMinorUnits } from './analysis-units.mjs'
import {
  ANALYSIS_MODULES,
  DEFAULT_SELECTED_MODULE_IDS,
  P0_MODULE_IDS,
  P1_MODULES,
  buildAnalysisPrompt,
  validateQuestion
} from './analysis-prompts.mjs'
import { buildAnalysisPacket, buildDisclosure } from './analysis-packet.mjs'
import { buildAllowedEvidence, parseAnalysisResponse } from './analysis-schema.mjs'
import { readAiConfiguration, runAnalysisRequest } from './analysis-provider.mjs'
import {
  analysisAccountScope,
  buildCsvReport,
  buildJsonReport,
  buildMarkdownReport,
  clearSavedReports,
  clearSessionState,
  createSavedReport,
  deleteSavedReport,
  formatAnalysisTime,
  formatMinorAmount,
  listSavedReports,
  readSessionState,
  safeReportFilename,
  saveSavedReport,
  saveSessionState,
  validateSavedReport
} from './analysis-reports.mjs'
import AnalysisBars from './AnalysisBars.vue'
import AnalysisDonut from './AnalysisDonut.vue'
import AnalysisTrend from './AnalysisTrend.vue'
import './ai-analysis.css'

const STATUS_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#14b8a6', '#64748b', '#ec4899']
const STATUS_TONES = {
  paid: '#22c55e', completed: '#16a34a', fulfilled: '#14b8a6', confirmed: '#8b5cf6',
  pending: '#f59e0b', draft: '#94a3b8', cancelled: '#ef4444', refunded: '#ec4899',
  partial_refunded: '#f97316', failed: '#dc2626', paying: '#f59e0b', closed: '#94a3b8'
}
const SEVERITY_COLORS = { high: '#ef4444', medium: '#f59e0b', low: '#3b82f6' }

const scope = ref(analysisAccountScope(getToken()))
const timeZone = localTimeZone()
const initialRange = defaultDateRange(7)
const dateRange = ref([initialRange.start, initialRange.end])
const storeUuid = ref('')
const storeOptions = ref([])
const storeError = ref(false)
const selectedModules = ref([...DEFAULT_SELECTED_MODULE_IDS])
const question = ref('')
const files = ref([])
const fileInput = ref(null)
const fileErrors = ref([])
const aiConfig = ref(readAiConfiguration(localStore()))
let lastConfigSignature = configSignature(aiConfig.value)
const consent = ref(false)
const loadingData = ref(false)
const loadingAi = ref(false)
const dataProgress = ref('')
const loadError = ref('')
const runError = ref('')
const aiRunNotice = ref('')
const previousPeriodError = ref('')
const restoredSession = ref(false)
const sessionNotice = ref('')
const datasetRef = shallowRef(null)
const analysisRef = shallowRef(null)
const packetState = shallowRef(null)
const previousContext = shallowRef(null)
const currentReport = ref(null)
const savedReports = ref([])
const aiErrors = ref({})
const aiWarnings = ref({})
const currentModuleId = ref('')
const streamText = ref('')
const feedback = ref(null)
const expandedReports = ref({})
const uiOpen = reactive({ disclosure: true })
let dataAbort = null
let aiAbort = null

const locale = computed(() => {
  const value = getLocale()
  return value === 'zh-Hant' ? 'zh-TW' : value
})
const moduleGroups = [
  { priority: 'P0', modules: ANALYSIS_MODULES.filter(module => module.priority === 'P0') },
  { priority: 'P1', modules: P1_MODULES }
]
const selectedModuleObjects = computed(() => ANALYSIS_MODULES.filter(module => selectedModules.value.includes(module.id)))
const selectedP1Count = computed(() => selectedModules.value.filter(id => P1_MODULES.some(module => module.id === id)).length)
const packet = computed(() => packetState.value?.packet || null)
const disclosure = computed(() => packet.value
  ? buildDisclosure(packet.value, aiConfig.value.providerLabel, aiConfig.value.model, selectedModules.value)
  : null)
const currentModule = computed(() => currentModuleId.value ? ANALYSIS_MODULES.find(module => module.id === currentModuleId.value) : null)
const summary = computed(() => currentReport.value?.localSummary || null)
const reportAlreadySaved = computed(() => Boolean(currentReport.value && savedReports.value.some(report => report.id === currentReport.value.id)))
const orderedReportModules = computed(() => ANALYSIS_MODULES.filter(module => currentReport.value?.aiReports && Object.hasOwn(currentReport.value.aiReports, module.id)))
const errorEntries = computed(() => Object.entries(aiErrors.value).map(([id, entry]) => ({ id, module: ANALYSIS_MODULES.find(module => module.id === id) || null, entry })))
const aiConfigIssueText = computed(() => {
  if (aiConfig.value.issue === 'missing_model') return t('AI settings missing model.')
  if (aiConfig.value.issue === 'missing_key') return t('AI settings missing API key.')
  if (aiConfig.value.issue === 'invalid_endpoint') return t('AI settings endpoint is invalid.')
  return ''
})
const canRunAiButton = computed(() => Boolean(
  packet.value && analysisRef.value && selectedModules.value.length && aiConfig.value.configured
  && consent.value && !loadingData.value && !loadingAi.value
))
const packetPreview = computed(() => {
  if (!packet.value) return ''
  const preview = {
    scope: packet.value.scope,
    coverage: packet.value.coverage,
    metric_keys: Object.keys(packet.value.metrics || {}).slice(0, 60),
    orders_preview: packet.value.orders.slice(0, 2),
    invoices_preview: packet.value.invoices.slice(0, 2),
    items_preview: packet.value.items.slice(0, 4),
    anomalies_preview: packet.value.anomalies.slice(0, 4),
    data_quality: packet.value.data_quality
  }
  return JSON.stringify(preview, null, 2)
})
const reportSections = [
  { key: 'risks', label: 'Risks', tone: 'risk' },
  { key: 'hypotheses', label: 'Hypotheses', tone: 'hypothesis' },
  { key: 'recommended_checks', label: 'Recommended checks', tone: 'recommend' },
  { key: 'data_gaps', label: 'Data gaps', tone: 'gap' }
]

const riskCounts = computed(() => {
  const counts = summary.value?.severityCounts || {}
  return {
    high: Number(counts.high) || 0,
    medium: Number(counts.medium) || 0,
    low: Number(counts.low) || 0
  }
})
const riskTone = computed(() => riskCounts.value.high > 0 ? 'high' : riskCounts.value.medium > 0 ? 'medium' : 'low')
const aiRiskCount = computed(() => {
  let count = 0
  for (const report of Object.values(currentReport.value?.aiReports || {})) {
    count += (report.risks?.length || 0) + (report.hypotheses?.length || 0)
  }
  return count
})
const topRiskCards = computed(() => {
  const list = (summary.value?.anomalies || [])
    .filter(item => item.severity === 'high' || item.severity === 'medium')
    .slice(0, 4)
  return list.map(item => ({
    key: item.id,
    severity: item.severity,
    refs: anomalyRefs(item),
    title: anomalyLabel(item.code),
    subtitle: item.label || '',
    detail: anomalyDetail(item)
  }))
})
const aiRiskHighlights = computed(() => {
  const cards = []
  for (const module of orderedReportModules.value) {
    const report = currentReport.value?.aiReports?.[module.id]
    if (!report) continue
    for (const entry of [...(report.risks || []), ...(report.hypotheses || [])]) {
      const severity = confidenceSeverity(entry.confidence)
      if (severity === 'low') continue
      cards.push({ key: `${module.id}-${cards.length}`, severity, moduleLabel: t(module.label), statement: entry.statement })
      if (cards.length >= 4) return cards
    }
  }
  return cards
})
const trendLabels = computed(() => (summary.value?.daily || []).map(entry => String(entry.date || '').slice(5)))
const trendSeries = computed(() => [
  { key: 'orders', label: t('Orders'), color: '#3b82f6', values: (summary.value?.daily || []).map(entry => entry.orderCount || 0) },
  { key: 'invoices', label: t('Invoices'), color: '#22c55e', values: (summary.value?.daily || []).map(entry => entry.invoiceCount || 0) }
])
const orderStatusSegments = computed(() => buildStatusSegments(summary.value?.orderStatusCounts))
const invoiceStatusSegments = computed(() => buildStatusSegments(summary.value?.invoiceStatusCounts))
const riskSegments = computed(() => [
  { key: 'high', label: severityLabel('high'), value: riskCounts.value.high, color: SEVERITY_COLORS.high },
  { key: 'medium', label: severityLabel('medium'), value: riskCounts.value.medium, color: SEVERITY_COLORS.medium },
  { key: 'low', label: severityLabel('low'), value: riskCounts.value.low, color: SEVERITY_COLORS.low }
].filter(segment => segment.value > 0))
const storeBars = computed(() => (summary.value?.storeSummaries || [])
  .filter(store => !store.missingStore)
  .slice(0, 8)
  .map(store => {
    const firstCurrency = store.currencies?.[0]
    return {
      key: store.storeUuid || store.storeName || 'missing',
      label: store.storeName || store.storeCode || store.storeUuid || '—',
      value: store.orderCount,
      display: `${store.orderCount}${firstCurrency ? ` · ${formatMoney(firstCurrency.totalMinor, firstCurrency.currency)}` : ''}`
    }
  }))
const topItemBars = computed(() => (summary.value?.topItems || [])
  .slice(0, 8)
  .map(item => ({
    key: `${item.name}-${item.spec || ''}-${item.currency}`,
    label: item.spec ? `${item.name} · ${item.spec}` : item.name,
    value: Math.max(0, item.quantity || 0),
    display: `${item.quantity}`
  })))

function buildStatusSegments(counts) {
  return Object.entries(counts && typeof counts === 'object' ? counts : {})
    .filter(([, count]) => Number(count) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .map(([status, count], index) => ({
      key: status,
      label: status,
      value: Number(count),
      display: String(count),
      color: STATUS_TONES[status] || STATUS_COLORS[index % STATUS_COLORS.length]
    }))
}

function localStore() {
  try { return globalThis.localStorage } catch { return null }
}

function sessionStore() {
  try { return globalThis.sessionStorage } catch { return null }
}

function configSignature(config) {
  return `${config.provider}|${config.providerLabel}|${config.model}|${config.visionEnabled}|${config.configured}|${config.issue || ''}`
}

function refreshAiConfig() {
  const next = readAiConfiguration(localStore())
  const nextSignature = configSignature(next)
  if (nextSignature !== lastConfigSignature) {
    lastConfigSignature = nextSignature
    consent.value = false
  }
  aiConfig.value = next
  return next
}

function apiGet(path, config) {
  return request.get(path, config)
}

function invalidateConsent() {
  consent.value = false
  runError.value = ''
}

function notify(tone, text) {
  feedback.value = { tone, text }
}

function selectAllModules(priority) {
  const additions = priority === 'P1' ? P1_MODULES.map(module => module.id) : P0_MODULE_IDS
  selectedModules.value = ANALYSIS_MODULES
    .filter(module => selectedModules.value.includes(module.id) || additions.includes(module.id))
    .map(module => module.id)
}

function clearModules() {
  selectedModules.value = []
}

function toggleModule(id, checked) {
  if (checked) {
    selectedModules.value = ANALYSIS_MODULES
      .filter(module => selectedModules.value.includes(module.id) || module.id === id)
      .map(module => module.id)
  } else {
    selectedModules.value = selectedModules.value.filter(item => item !== id)
  }
}

function moduleStatus(id) {
  if (loadingAi.value && currentModuleId.value === id) return 'running'
  if (aiErrors.value[id]) return 'error'
  if (currentReport.value?.aiReports && Object.hasOwn(currentReport.value.aiReports, id)) return 'done'
  if (selectedModules.value.includes(id)) return 'pending'
  return 'idle'
}

function statusLabel(status) {
  const map = { done: 'Done', running: 'Running', error: 'Failed', pending: 'Pending', idle: '' }
  return map[status] ? t(map[status]) : ''
}

function toggleReport(id) {
  expandedReports.value = { ...expandedReports.value, [id]: !expandedReports.value[id] }
}

function moduleRiskCount(id) {
  const report = currentReport.value?.aiReports?.[id]
  return (report?.risks?.length || 0) + (report?.hypotheses?.length || 0)
}

function moduleRiskLevel(id) {
  const report = currentReport.value?.aiReports?.[id]
  const entries = [...(report?.risks || []), ...(report?.hypotheses || [])]
  if (!entries.length) return 'low'
  if (entries.some(entry => entry.confidence === 'high')) return 'high'
  if (entries.some(entry => entry.confidence === 'medium')) return 'medium'
  return 'low'
}

function confidenceSeverity(confidence) {
  if (confidence === 'high') return 'high'
  if (confidence === 'medium') return 'medium'
  return 'low'
}

function storeOptionLabel(store) {
  return store.name ? `${store.name}${store.code ? ` · ${store.code}` : ''}` : (store.uuid || '')
}

function storeNameFor(uuid) {
  if (!uuid) return null
  const lower = String(uuid).toLowerCase()
  const store = storeOptions.value.find(option => option.uuid === lower) || datasetRef.value?.stores?.find(entry => entry.uuid === lower)
  return store?.name || store?.code || lower
}

function formatMoney(minor, currency) {
  return formatMinorAmount(minor, currency || 'CNY', locale.value)
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MiB`
  if (value >= 1024) return `${Math.round(value / 1024)} KiB`
  return `${value} B`
}

function objectEntries(value) {
  return Object.entries(value && typeof value === 'object' ? value : {}).sort(([a], [b]) => a.localeCompare(b))
}

function translatedOrCode(prefix, code) {
  const key = `${prefix}.${code}`
  const label = t(key)
  return label && label !== key ? label : code
}

function qualityLabel(code) {
  return translatedOrCode('aiQuality', code)
}

function anomalyLabel(code) {
  return translatedOrCode('aiAnomaly', code)
}

function errorLabel(code) {
  return translatedOrCode('aiError', code || 'invalid_response')
}

function warningLabel(warnings) {
  if (warnings?.includes('unknown_evidence_removed')) return t('Some evidence references were removed because they were not in the sent packet.')
  return ''
}

function conclusionText(report) {
  return report?.conclusion || report?.headline || ''
}

function summaryText(id) {
  const report = currentReport.value?.aiReports?.[id]
  if (!report?.headline || report.headline === conclusionText(report)) return ''
  return report.headline
}

function severityLabel(value) {
  if (!value) return ''
  const key = `aiSeverity.${value}`
  const label = t(key)
  return label && label !== key ? label : value
}

function confidenceLabel(value) {
  const key = `aiConfidence.${value}`
  const label = t(key)
  return label && label !== key ? label : value
}

function kindLabel(value) {
  const key = `aiKind.${value}`
  const label = t(key)
  return label && label !== key ? label : value
}

function evidenceLabel(evidence) {
  return (evidence || []).map(entry => entry.type === 'metric' ? `metric:${entry.key}` : `${entry.type}:${entry.id}`).join(' · ')
}

function anomalyRefs(anomaly) {
  return [
    anomaly.orderId ? `order:${anomaly.orderId}` : '',
    anomaly.invoiceId ? `invoice:${anomaly.invoiceId}` : '',
    anomaly.itemRef || ''
  ].filter(Boolean).join(' · ')
}

function anomalyDetail(anomaly) {
  const metrics = anomaly.metrics
  if (!metrics || typeof metrics !== 'object') return ''
  return Object.entries(metrics).map(([key, value]) => {
    if (key === 'currency' || key.endsWith('Currency')) return ''
    if (key.endsWith('Minor') && typeof value === 'number') {
      const currency = key.startsWith('order') ? metrics.orderCurrency : key.startsWith('invoice') ? metrics.invoiceCurrency : metrics.currency
      const label = key.replace(/Minor$/, '')
      return `${label}: ${currency ? formatMoney(value, currency) : formatMinorUnits(value)}`
    }
    return `${key}=${value}`
  }).filter(Boolean).join(' · ')
}

function fieldCategoryLabel(category) {
  const map = {
    order_summary: 'Order summary',
    order_items_sample: 'Order item sample',
    payment_invoice_summary: 'Payment invoice summary',
    store_names: 'Store names',
    local_metrics: 'Local metrics',
    local_anomalies: 'Local anomalies',
    data_quality: 'Data quality summary',
    interface_prior_knowledge: 'Interface prior knowledge'
  }
  return t(map[category] || category)
}

function progressText(stage) {
  const map = {
    stores: 'Loading stores',
    orders: 'Loading orders',
    invoices: 'Loading invoices',
    items: 'Loading order items'
  }
  return t(map[stage] || 'Loading local data...')
}

function rangeErrorText(code) {
  if (code === 'range_order') return t('Start date must be before end date.')
  if (code === 'range_too_long') return t('Date range is too long (maximum 90 days).')
  return t('Choose a valid date range.')
}

function fileErrorKey(code) {
  return ({
    unsupported_type: 'Unsupported file type.',
    file_too_large: 'File is too large.',
    text_too_large: 'File is too large.',
    empty_file: 'File is empty.',
    invalid_image: 'File could not be decoded.',
    decoder_required: 'File could not be decoded.',
    unreadable: 'File could not be read.'
  })[code] || 'File could not be read.'
}

async function decodeLocalImage({ bytes, mimeType, signal }) {
  if (signal?.aborted) throw new Error('cancelled')
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mimeType }))
    try {
      if (signal?.aborted) throw new Error('cancelled')
      return { width: bitmap.width, height: bitmap.height }
    } finally {
      bitmap.close?.()
    }
  }
  if (typeof Image === 'function') {
    const image = new Image()
    image.decoding = 'async'
    image.src = `data:${mimeType};base64,${bytesToBase64(bytes)}`
    await image.decode()
    if (signal?.aborted) throw new Error('cancelled')
    return { width: image.naturalWidth, height: image.naturalHeight }
  }
  throw new Error('Image decoding unavailable')
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

async function onFilesSelected(event) {
  const selected = Array.from(event.target.files || [])
  event.target.value = ''
  if (!selected.length) return
  fileErrors.value = []
  try {
    const result = await addAttachments(selected, files.value, { decodeImage: decodeLocalImage })
    files.value = result.attachments || []
    fileErrors.value = (result.errors || []).map(error => ({
      name: error.name || '',
      label: t(fileErrorKey(error.code))
    }))
  } catch (error) {
    fileErrors.value = [{ name: '', label: t(fileErrorKey(error?.code)) }]
  }
  invalidateConsent()
}

function removeFile(attachment) {
  releaseAttachment(attachment)
  files.value = files.value.filter(entry => entry.id !== attachment.id)
  invalidateConsent()
}

function clearFiles() {
  releaseAttachments(files.value)
  files.value = []
  fileErrors.value = []
}

function persistSession() {
  if (!currentReport.value) return
  const result = saveSessionState(sessionStore(), scope.value, {
    version: 1,
    report: currentReport.value,
    selectedModules: [...selectedModules.value],
    dateRange: [...(dateRange.value || [])],
    storeUuid: storeUuid.value
  })
  if (!result.ok && ['storage_unavailable', 'session_limit'].includes(result.error)) {
    sessionNotice.value = t('Session storage is unavailable; results are kept in memory only.')
  } else if (result.ok) {
    sessionNotice.value = ''
  }
}

function restoreSession() {
  const state = readSessionState(sessionStore(), scope.value)
  if (!state?.report || !validateSavedReport(state.report)) return
  currentReport.value = state.report
  restoredSession.value = true
  if (Array.isArray(state.selectedModules)) {
    const valid = state.selectedModules.filter(id => ANALYSIS_MODULES.some(module => module.id === id))
    if (valid.length) selectedModules.value = valid
  }
  if (Array.isArray(state.dateRange) && state.dateRange.length === 2) dateRange.value = [...state.dateRange]
  if (typeof state.storeUuid === 'string') storeUuid.value = state.storeUuid
  if (state.report.provider) aiConfig.value = readAiConfiguration(localStore())
  const firstReport = Object.keys(state.report.aiReports || {})[0]
  if (firstReport) expandedReports.value = { [firstReport]: true }
}

function refreshSavedReports() {
  savedReports.value = listSavedReports(localStore(), scope.value)
}

async function loadStoresForFilter() {
  storeError.value = false
  try {
    const result = await loadStoreList({ get: apiGet })
    storeOptions.value = result.stores
    if (result.status === 'error') storeError.value = true
  } catch {
    storeError.value = true
  }
}

function cancelLoad() {
  dataAbort?.abort()
}

function cancelAi() {
  aiAbort?.abort()
}

async function loadData() {
  if (loadingData.value || loadingAi.value) return
  const resolved = resolveDateRange(dateRange.value?.[0], dateRange.value?.[1], { timezone: timeZone })
  if (!resolved.ok) {
    loadError.value = rangeErrorText(resolved.code)
    return
  }
  const controller = new AbortController()
  dataAbort = controller
  loadingData.value = true
  loadError.value = ''
  runError.value = ''
  aiRunNotice.value = ''
  previousPeriodError.value = ''
  aiErrors.value = {}
  aiWarnings.value = {}
  consent.value = false
  restoredSession.value = false
  expandedReports.value = {}
  dataProgress.value = t('Loading stores')
  datasetRef.value = null
  analysisRef.value = null
  packetState.value = null
  previousContext.value = null
  currentReport.value = null
  try {
    const dataset = await loadAnalysisData({
      get: apiGet,
      start: resolved.range.start,
      end: resolved.range.end,
      storeUuid: storeUuid.value,
      timezone: timeZone,
      signal: controller.signal,
      onProgress: progress => { dataProgress.value = progressText(progress.stage) }
    })
    const analysis = buildLocalAnalysis(dataset)
    const boundedPacket = buildAnalysisPacket(dataset, analysis)
    if (!storeOptions.value.length && dataset.stores.length) storeOptions.value = dataset.stores
    let previous = null
    if (selectedModules.value.includes('period_compare')) {
      const previousRange = previousDateRange(dataset.range)
      if (previousRange) {
        dataProgress.value = t('Loading previous period')
        try {
          const previousDataset = await loadAnalysisData({
            get: apiGet,
            start: previousRange.start,
            end: previousRange.end,
            storeUuid: storeUuid.value,
            timezone: timeZone,
            signal: controller.signal
          })
          const previousAnalysis = buildLocalAnalysis(previousDataset)
          previous = {
            range: previousRange,
            coverage: previousAnalysis.coverage,
            local_metrics: previousAnalysis.metrics,
            data_quality: previousAnalysis.dataQuality,
            anomaly_counts: previousAnalysis.anomalyCounts
          }
        } catch (error) {
          if (error?.code === 'aborted') throw error
          previousPeriodError.value = t('Previous-period comparison data is not available for this run.')
        }
      }
    }
    datasetRef.value = dataset
    analysisRef.value = analysis
    packetState.value = boundedPacket
    previousContext.value = previous ? { previous_period: previous } : null
    currentReport.value = createSavedReport({
      analysis,
      moduleIds: [...selectedModules.value],
      aiReports: {},
      provider: null,
      title: `${t('AI business analysis')} ${dataset.range.start} – ${dataset.range.end}`,
      datasetMeta: { storeRef: dataset.selectedStoreUuid || null, storeName: dataset.selectedStoreUuid ? storeNameFor(dataset.selectedStoreUuid) : null }
    })
    uiOpen.disclosure = true
    persistSession()
  } catch (error) {
    if (error?.code === 'aborted') {
      aiRunNotice.value = t('Loading cancelled.')
    } else {
      loadError.value = `${t('Failed to load local data.')}${error?.code ? ` (${error.code})` : ''}`
    }
  } finally {
    loadingData.value = false
    dataProgress.value = ''
    dataAbort = null
  }
}

function runValidation() {
  if (!packetState.value || !analysisRef.value) return { ok: false, key: 'Load local data before running AI analysis.' }
  if (!selectedModules.value.length) return { ok: false, key: 'Select at least one analysis project.' }
  if (!aiConfig.value.configured) {
    if (aiConfig.value.issue === 'missing_model') return { ok: false, key: 'AI settings missing model.' }
    if (aiConfig.value.issue === 'missing_key') return { ok: false, key: 'AI settings missing API key.' }
    if (aiConfig.value.issue === 'invalid_endpoint') return { ok: false, key: 'AI settings endpoint is invalid.' }
    return { ok: false, key: 'Open the existing AI assistant settings in the top-right toolbar to configure a provider and API key.' }
  }
  if (!consent.value) return { ok: false, key: 'Confirm the data disclosure before running AI analysis.' }
  if (selectedModules.value.includes('qa')) {
    const checked = validateQuestion(question.value)
    if (!checked.ok) return { ok: false, key: checked.code === 'question_too_long' ? 'Question is too long (maximum 500 characters).' : 'Enter a question for read-only Q&A.' }
  }
  if (selectedModules.value.includes('store_diagnosis') && !storeUuid.value) {
    return { ok: false, key: 'Select one store for single-store diagnosis.' }
  }
  if (selectedModules.value.includes('supplier_invoice_review')) {
    if (!files.value.length) return { ok: false, key: 'Select at least one supplier document.' }
    if (files.value.length > MAX_ATTACHMENTS) return { ok: false, key: 'Up to four supplier documents are allowed.' }
    if (files.value.some(file => file.kind === 'image') && !aiConfig.value.visionEnabled) {
      return { ok: false, key: 'Enable vision in the existing AI assistant settings before sending images.' }
    }
  }
  if (selectedModules.value.includes('period_compare') && !previousContext.value) {
    return { ok: false, key: 'Previous-period data is unavailable for period comparison.' }
  }
  return { ok: true }
}

async function runAi() {
  refreshAiConfig()
  const validation = runValidation()
  if (!validation.ok) {
    runError.value = t(validation.key)
    return
  }
  if (loadingAi.value) return
  runError.value = ''
  aiRunNotice.value = ''
  loadingAi.value = true
  const controller = new AbortController()
  aiAbort = controller
  const errors = { ...aiErrors.value }
  const warnings = { ...aiWarnings.value }
  let providerSnapshot = currentReport.value?.provider || null
  try {
    for (const module of selectedModuleObjects.value) {
      if (controller.signal.aborted) break
      currentModuleId.value = module.id
      streamText.value = ''
      try {
        const checkedQuestion = module.id === 'qa' ? validateQuestion(question.value) : null
        const extraContext = module.id === 'period_compare' ? { previous_period: previousContext.value?.previous_period || null } : undefined
        const attachmentNames = module.id === 'supplier_invoice_review' ? files.value.map(file => file.name).slice(0, MAX_ATTACHMENTS) : undefined
        const prompt = buildAnalysisPrompt(module, packetState.value.packet, {
          locale: getLocale(),
          question: checkedQuestion?.value,
          extraContext,
          attachmentNames
        })
        const response = await runAnalysisRequest({
          prompt,
          storage: localStore(),
          signal: controller.signal,
          onToken: token => { streamText.value += token },
          attachments: module.id === 'supplier_invoice_review' ? files.value : []
        })
        providerSnapshot = response.provider
        const parsed = parseAnalysisResponse(response.content, module.id, buildAllowedEvidence(packetState.value.packet))
        if (parsed.ok) {
          delete errors[module.id]
          warnings[module.id] = parsed.warnings || []
          currentReport.value = {
            ...currentReport.value,
            aiReports: { ...(currentReport.value.aiReports || {}), [module.id]: parsed.report },
            provider: response.provider,
            moduleIds: [...selectedModules.value]
          }
          if (!Object.values(expandedReports.value).some(Boolean)) {
            expandedReports.value = { ...expandedReports.value, [module.id]: true }
          }
          aiWarnings.value = { ...warnings }
          persistSession()
        } else {
          errors[module.id] = { code: parsed.code, raw: parsed.raw || '' }
        }
      } catch (error) {
        const code = error?.code || 'ai_request_failed'
        errors[module.id] = { code, message: error?.message || '' }
        if (code === 'ai_cancelled') {
          delete errors[module.id]
          aiRunNotice.value = t('AI analysis cancelled.')
          break
        }
        aiRunNotice.value = errorLabel(code)
        break
      } finally {
        aiErrors.value = { ...errors }
        currentModuleId.value = ''
        streamText.value = ''
      }
    }
  } finally {
    if (controller.signal.aborted && !aiRunNotice.value) aiRunNotice.value = t('AI analysis cancelled.')
    aiErrors.value = { ...errors }
    loadingAi.value = false
    currentModuleId.value = ''
    streamText.value = ''
    aiAbort = null
    if (currentReport.value?.provider) {
      currentReport.value = { ...currentReport.value, provider: providerSnapshot }
    }
    if (orderedReportModules.value.length) uiOpen.disclosure = false
    persistSession()
  }
}

function openSavedReport(report) {
  if (!validateSavedReport(report)) return
  loadingAi.value = false
  aiAbort?.abort()
  currentReport.value = report
  restoredSession.value = true
  datasetRef.value = null
  analysisRef.value = null
  packetState.value = null
  previousContext.value = null
  previousPeriodError.value = ''
  aiErrors.value = {}
  aiWarnings.value = {}
  consent.value = false
  runError.value = ''
  aiRunNotice.value = ''
  if (Array.isArray(report.moduleIds) && report.moduleIds.length) {
    const valid = report.moduleIds.filter(id => ANALYSIS_MODULES.some(module => module.id === id))
    if (valid.length) selectedModules.value = valid
  }
  if (report.scope?.rangeStart && report.scope?.rangeEnd) dateRange.value = [report.scope.rangeStart, report.scope.rangeEnd]
  storeUuid.value = report.scope?.storeRef || ''
  const firstReport = Object.keys(report.aiReports || {})[0]
  expandedReports.value = firstReport ? { [firstReport]: true } : {}
  persistSession()
}

function saveErrorLabel(code) {
  if (code === 'storage_limit' || code === 'report_limit') return t('Storage limit reached. Delete old reports or save fewer reports.')
  return t('Unable to save report in browser storage.')
}

function saveCurrentReport() {
  if (!currentReport.value) return
  if (reportAlreadySaved.value) {
    notify('info', t('This report is already saved.'))
    return
  }
  const result = saveSavedReport(localStore(), scope.value, currentReport.value)
  if (result.ok) {
    refreshSavedReports()
    persistSession()
    notify('success', t('Report saved locally.'))
  } else {
    notify('error', saveErrorLabel(result.error))
  }
}

async function deleteReport(report) {
  if (typeof window !== 'undefined' && !window.confirm(t('Delete this saved report?'))) return
  const result = deleteSavedReport(localStore(), scope.value, report.id)
  if (result.ok) {
    refreshSavedReports()
    if (currentReport.value?.id === report.id) {
      currentReport.value = null
      clearSessionState(sessionStore(), scope.value)
    }
    notify('success', t('Report deleted.'))
  } else {
    notify('error', saveErrorLabel(result.error))
  }
}

async function clearSavedReportsAction() {
  if (typeof window !== 'undefined' && !window.confirm(t('Clear all saved reports?'))) return
  const result = clearSavedReports(localStore(), scope.value)
  if (result.ok) {
    refreshSavedReports()
    notify('success', t('All saved reports deleted.'))
  } else {
    notify('error', saveErrorLabel(result.error))
  }
}

function downloadFile(filename, content, mime) {
  try {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  } catch {
    notify('error', t('Unable to export report.'))
  }
}

function downloadMarkdown() {
  if (!currentReport.value) return
  downloadFile(safeReportFilename('ai-analysis', currentReport.value.scope, 'md'), buildMarkdownReport(currentReport.value, { t, locale: locale.value }), 'text/markdown;charset=utf-8')
}

function downloadJson() {
  if (!currentReport.value) return
  downloadFile(safeReportFilename('ai-analysis', currentReport.value.scope, 'json'), buildJsonReport(currentReport.value, { disclaimer: t('AI analysis disclaimer') }), 'application/json;charset=utf-8')
}

function downloadCsv() {
  if (!currentReport.value) return
  downloadFile(safeReportFilename('ai-analysis', currentReport.value.scope, 'csv'), `\ufeff${buildCsvReport(currentReport.value, { t })}`, 'text/csv;charset=utf-8')
}

function downloadRawOutput(moduleId) {
  const raw = aiErrors.value[moduleId]?.raw
  if (!raw) return
  downloadFile(`ai-analysis-raw-${String(moduleId).replace(/[^A-Za-z0-9_-]/g, '')}.txt`, raw, 'text/plain;charset=utf-8')
}

function onWindowFocus() {
  refreshAiConfig()
}

watch(dateRange, invalidateConsent, { deep: true })
watch(storeUuid, invalidateConsent)
watch(question, invalidateConsent)
watch(selectedModules, invalidateConsent, { deep: true })
watch(() => files.value.map(file => file.id).join(','), invalidateConsent)

onMounted(() => {
  restoreSession()
  refreshSavedReports()
  loadStoresForFilter()
  window.addEventListener('focus', onWindowFocus)
})

onBeforeUnmount(() => {
  window.removeEventListener('focus', onWindowFocus)
  dataAbort?.abort()
  aiAbort?.abort()
  clearFiles()
})
</script>
