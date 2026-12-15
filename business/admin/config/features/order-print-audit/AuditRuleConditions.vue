<template>
  <details class="rule-conditions">
    <summary>{{ $t('Rule conditions and item filter') }}</summary>
    <small v-if="rule.trigger === 'manual'">{{ $t('Manual requests do not check automatic conditions.') }}</small>
    <template v-else-if="rule.conditions.length">
      <small>{{ $t(rule.match === 'any' ? 'Any condition' : 'All conditions') }}</small>
      <ul>
        <li v-for="(condition, index) in rule.conditions" :key="index">
          <code>{{ condition.field }}</code> {{ $t(operators[condition.operator] || condition.operator) }}
          <code v-if="Object.hasOwn(condition, 'value')">{{ JSON.stringify(condition.value) }}</code>
        </li>
      </ul>
    </template>
    <small v-else>{{ $t('No order conditions') }}</small>
    <small v-if="rule.ticketMode">{{ $t(rule.ticketMode === 'per_unit' ? 'One ticket per unit' : 'One ticket per order') }} · {{ $t('{0} copies per request', rule.copies) }}</small>
    <small v-if="rule.itemFilter">{{ $t('Item filter') }}: <code>{{ rule.itemFilter }}</code></small>
  </details>
</template>

<script setup>
defineProps({ rule: { type: Object, required: true } })
const operators = { equals: 'Equals', not_equals: 'Not equals', exists: 'Exists', not_exists: 'Does not exist' }
</script>
