const timestamp = now => now.toISOString().slice(0, 19).replace('T', ' ')

/**
 * DQL expression accepting one substituted status token while deriving the
 * award status from physical/redeemed/expiry columns with one UTC timestamp.
 */
export const awardStatusExpression = (now = new Date()) => {
  const at = timestamp(now)
  return `(entity.getHasPhysical() == 0 && ':value' == 'completed')`
    + ` || (entity.getHasPhysical() == 1 && entity.getRedeemedAt() && ':value' == 'redeemed')`
    + ` || (entity.getHasPhysical() == 1 && !entity.getRedeemedAt() && (entity.getExpiresAt() >= '${at}' || !entity.getExpiresAt()) && ':value' == 'pending_redemption')`
    + ` || (entity.getHasPhysical() == 1 && !entity.getRedeemedAt() && entity.getExpiresAt() < '${at}' && ':value' == 'expired')`
}
