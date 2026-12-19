const FIXED_DENOMINATOR = 1_000_000

/** Configured-weight probability preview (does not apply runtime eligibility). */
export function probabilityPreview(campaign, prizes) {
  const entries = Array.isArray(prizes) ? prizes : []
  const weights = entries.map(prize => ({
    prize,
    weight: Math.max(0, Number(prize?.weight) || 0)
  }))
  if ((campaign?.probabilityMode || 'fixed') === 'fixed') {
    const configuredTotal = weights.reduce((total, item) => total + item.weight, 0)
    const noPrizeWeight = Math.max(0, FIXED_DENOMINATOR - configuredTotal)
    return {
      mode: 'fixed',
      totalWeight: FIXED_DENOMINATOR,
      noPrizeWeight,
      noPrizeProbability: noPrizeWeight / FIXED_DENOMINATOR,
      rows: weights.map(item => ({
        ...item,
        probability: item.weight / FIXED_DENOMINATOR
      }))
    }
  }
  const noPrizeWeight = Math.max(0, Number(campaign?.noPrizeWeight) || 0)
  const totalWeight = weights.reduce((total, item) => total + item.weight, 0) + noPrizeWeight
  return {
    mode: 'weighted',
    totalWeight,
    noPrizeWeight,
    noPrizeProbability: totalWeight > 0 ? noPrizeWeight / totalWeight : 0,
    rows: weights.map(item => ({
      ...item,
      probability: totalWeight > 0 ? item.weight / totalWeight : 0
    }))
  }
}

export function formatProbability(probability) {
  const value = Number(probability)
  if (!Number.isFinite(value) || value <= 0) return '0%'
  return `${(value * 100).toFixed(4).replace(/\.?0+$/, '')}%`
}
