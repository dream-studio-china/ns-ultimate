<template>
  <div class="print-trace">
    <header class="trace-result" :data-tone="audit.status">
      <strong>{{ statusInfo[audit.status].mark }} {{ $t(statusInfo[audit.status].label) }}</strong>
      <span>{{ $t('{0} expected · {1} confirmed', audit.expected, audit.confirmed) }}</span>
      <span v-if="audit.missing" class="result-badge" data-tone="missing">{{ $t('{0} short', audit.missing) }}</span>
      <span v-if="audit.extra" class="result-badge" data-tone="extra">{{ $t('{0} extra', audit.extra) }}</span>
      <span v-if="audit.pending" class="result-badge" data-tone="review">{{ $t('{0} unconfirmed', audit.pending) }}</span>
    </header>
    <div class="trace-columns">
      <section class="trace-stage">
        <h3><span>1</span>{{ $t('Original Trade order') }}</h3>
        <div class="trace-body">
          <div class="trace-card">
            <strong>#{{ order.id }}</strong>
            <span>{{ order.storeName || order.storeUuid }}</span>
            <time class="muted" :datetime="order.createdAt">{{ formatDate(order.createdAt) }}</time>
            <order-status-badge :status="order.status" />
            <span>{{ formatAmount(order.totalAmount, order.currency, getLocale()) }}</span>
            <button type="button" class="order-link" @click="orderOpen = true">
              {{ $t('Open full order page') }} ↗
            </button>
          </div>
          <h4>{{ $t('Order items') }} · {{ record.items.length }}</h4>
          <ul v-if="record.items.length" class="trace-items">
            <li v-for="(item, index) in record.items" :key="index">
              <div>{{ item.name || '—' }}<small v-if="item.specification && item.specification !== item.name" class="muted">{{ item.specification }}</small></div>
              <strong>×{{ item.quantity }}</strong>
            </li>
          </ul>
          <p v-else class="audit-note">{{ $t('No order items') }}</p>
        </div>
      </section>

      <section class="trace-stage">
        <h3><span>2</span>{{ $t('Rules and expected output') }}</h3>
        <div class="trace-body">
          <p v-if="!audit.rules.length" class="audit-note">{{ $t('No historical print request was found.') }}</p>
          <article v-for="(rule, index) in audit.rules" :key="rule.tickets[0].uuid" class="trace-card">
            <strong class="trace-rule-title"><small>{{ index + 1 }}</small> {{ rule.name || rule.uuid }}</strong>
            <span>{{ $t(eventLabels[rule.trigger] || rule.trigger) }} · {{ kindLabel(rule.kind) }}</span>
            <span>{{ $t('{0} requests · {1} expected copies', rule.tickets.length, rule.tickets.reduce((sum, ticket) => sum + ticket.expected, 0)) }}</span>
            <small v-if="rule.deviceName || rule.deviceUuid" class="muted">{{ $t('Printer device') }}: {{ rule.deviceName || rule.deviceUuid }}</small>
            <small v-if="rule.templateName || rule.templateUuid" class="muted">{{ $t('Printer template') }}: {{ rule.templateName || rule.templateUuid }}</small>
            <audit-rule-conditions :rule="rule" />
            <details v-if="rule.tickets.some(ticket => ticket.items.length)" class="rule-conditions">
              <summary>{{ $t('Items selected for printing') }}</summary>
              <ul v-for="(ticket, ticketIndex) in rule.tickets" v-show="ticket.items.length" :key="ticket.uuid">
                <li v-if="rule.tickets.length > 1"><strong>{{ $t('Print request {0}', ticketIndex + 1) }}</strong></li>
                <li v-for="(item, itemIndex) in ticket.items" :key="itemIndex">
                  {{ item.name || '—' }}<template v-if="item.specification && item.specification !== item.name"> · {{ item.specification }}</template>
                  <strong v-if="item.quantity !== null"> ×{{ item.quantity }}</strong>
                </li>
              </ul>
            </details>
          </article>
          <div v-if="audit.hints.length" class="hint-group">
            <h4>{{ $t('Current rule estimate') }}</h4>
            <p class="audit-note">{{ $t('This is a comparison with today’s settings, not a historical record.') }}</p>
            <article v-for="rule in audit.hints" :key="rule.uuid" class="trace-card" :data-tone="rule.unrecorded !== 0 ? 'review' : 'none'">
              <strong>{{ rule.name }}</strong>
              <span>{{ $t(eventLabels[rule.trigger] || rule.trigger) }} · {{ kindLabel(rule.kind) }}</span>
              <span v-if="rule.unrecorded === null">{{ $t('Unable to estimate from current settings') }}</span>
              <span v-else-if="rule.estimated">{{ $t('{0} estimated requests without a record', rule.unrecorded) }}</span>
              <span v-else>{{ $t('No eligible items under current settings') }}</span>
              <audit-rule-conditions :rule="rule" />
            </article>
          </div>
        </div>
      </section>

      <section class="trace-stage">
        <h3><span>3</span>{{ $t('Actual printer jobs') }} <small>{{ audit.jobs }}</small></h3>
        <div class="trace-body">
          <p v-if="!audit.jobs && !audit.rules.length" class="audit-note">{{ $t('No printer job was found.') }}</p>
          <details v-for="(rule, index) in audit.rules" :key="rule.tickets[0].uuid" class="ticket-group" :open="audit.rules.length < 5 || rule.tickets.some(ticket => ticket.issues.length || ticket.extra)">
            <summary><strong class="trace-rule-title"><small>{{ index + 1 }}</small> {{ rule.name || rule.uuid }}</strong></summary>
            <div v-for="(ticket, ticketIndex) in rule.tickets" :key="ticket.uuid" class="ticket"
              :data-tone="ticket.extra ? 'extra' : (ticket.missing || ticket.issues.includes('output_limit')) ? 'missing' : ticket.issues.length ? 'review' : 'none'">
              <div class="ticket-header">
                <strong v-if="ticket.item">{{ ticket.item.name }} <small v-if="ticket.item.total">{{ ticket.item.index }}/{{ ticket.item.total }}</small></strong>
                <strong v-else>{{ $t('Print request {0}', ticketIndex + 1) }}</strong>
                <small>{{ $t(requestLabels[ticket.status] || ticket.status) }}</small>
              </div>
              <small class="muted">{{ $t('{0} expected · {1} confirmed', ticket.expected, ticket.confirmed) }}</small>
              <small v-for="issue in ticket.issues" :key="issue" class="muted">{{ $t(issueLabels[issue] || issue) }}</small>
              <small v-if="!ticket.jobs.length" class="muted">{{ $t('No printer job was found.') }}</small>
              <audit-job-list :jobs="ticket.jobs" :format-date="formatDate" />
            </div>
          </details>
          <div v-if="audit.unlinkedJobs.length" class="hint-group">
            <h4>{{ $t('Jobs without a unique request') }}</h4>
            <audit-job-list :jobs="audit.unlinkedJobs" :format-date="formatDate" />
          </div>
        </div>
      </section>
    </div>
    <audit-record-dialog v-model="orderOpen" :entity="orderEntity" :fields="orderFields"
      :id="order.uuid" :title="$t('Order details')" />
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import admin from '@/config'
import { getLocale, t } from '@/i18n'
import OrderStatusBadge from '../counter-orders/OrderStatusBadge.vue'
import { formatAmount } from '../counter-orders/counter-orders.mjs'
import AuditJobList from './AuditJobList.vue'
import AuditRecordDialog from './AuditRecordDialog.vue'
import AuditRuleConditions from './AuditRuleConditions.vue'
import { eventLabels, issueLabels, kindLabels, requestLabels, statusInfo } from './order-print-audit.mjs'

const props = defineProps({ record: { type: Object, required: true }, formatDate: { type: Function, required: true } })
const audit = computed(() => props.record.audit)
const order = computed(() => props.record.order)
const kindLabel = kind => t(kindLabels[kind] || 'Unknown')
const orderOpen = ref(false)
const orderConfig = admin.entities.Order
const orderEntity = orderConfig.entity || 'Order'
const orderFields = (orderConfig.detail?.detail_display || []).filter(field => field?.property !== 'refundDetails')
</script>
