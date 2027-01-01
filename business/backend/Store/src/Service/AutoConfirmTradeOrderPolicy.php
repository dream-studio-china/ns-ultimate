<?php

declare(strict_types=1);

namespace NsUltimate\Business\Store\Service;

use App\Store\DTO\StoreSettings;
use App\Store\Entity\Store;

/**
 * Business-owned Store policy deciding whether a pending Trade order may be
 * confirmed automatically. The option is stored in the business-owned top-level
 * `settings.orderPolicy` block so the core-owned `settings.order` schema stays closed.
 *
 * Automatic confirmation never overrides the Trade workflow guards: the order must
 * still be legally confirmable (Store acceptance and inventory policies apply).
 */
final class AutoConfirmTradeOrderPolicy
{
    public const SETTINGS_KEY = 'orderPolicy';
    public const SETTINGS_OPTION = 'autoConfirmTradeOrder';

    public function isEnabled(Store $store): bool
    {
        if (!$store->isActive()) {
            return false;
        }
        $settings = $store->getSettings();
        $policy = is_array($settings) ? ($settings[self::SETTINGS_KEY] ?? null) : null;

        return is_array($policy) && ($policy[self::SETTINGS_OPTION] ?? null) === true;
    }

    /**
     * @param bool $snapshotRequireAcceptance frozen acceptance policy from the server-created order event
     */
    public function allowsOrder(Store $store, bool $snapshotRequireAcceptance): bool
    {
        if (!$this->isEnabled($store) || $snapshotRequireAcceptance) {
            return false;
        }
        try {
            return !StoreSettings::from($store->getSettings())->requireAcceptance;
        } catch (\InvalidArgumentException) {
            // Malformed Store settings must fail closed instead of blocking message delivery.
            return false;
        }
    }
}
