<template>
  <div class="lottery-timezone-field">
    <el-select
      :model-value="selected"
      filterable
      allow-create
      default-first-option
      :placeholder="$t('Timezone')"
      @update:model-value="update"
    >
      <el-option v-for="zone in options" :key="zone" :label="zone" :value="zone" />
    </el-select>
  </div>
</template>

<script>
const TIMEZONES = [
  'UTC', 'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Tokyo', 'Asia/Singapore',
  'Europe/London', 'America/New_York', 'America/Los_Angeles'
]

export default {
  name: 'LotteryTimezoneField',
  props: {
    form: { type: Object, required: true },
    property: { type: String, required: true }
  },
  computed: {
    selected() {
      return typeof this.form[this.property] === 'string' ? this.form[this.property] : ''
    },
    options() {
      return this.selected && !TIMEZONES.includes(this.selected) ? [this.selected, ...TIMEZONES] : TIMEZONES
    }
  },
  methods: {
    update(value) {
      this.form[this.property] = typeof value === 'string' ? value.trim() : ''
    }
  }
}
</script>

<style scoped>
.lottery-timezone-field { width: 100%; }
.lottery-timezone-field :deep(.el-select) { width: 100%; }
</style>
