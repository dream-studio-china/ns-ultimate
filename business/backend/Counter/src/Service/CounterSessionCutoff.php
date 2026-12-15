<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Service;

use App\Store\Entity\Store;

/** Resolves the local business-day cutoff from Store settings, defaulting to 05:00. */
final class CounterSessionCutoff
{
    public const DEFAULT_TIME = '05:00';
    private const TIME_PATTERN = '/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/';

    public static function configuredTime(Store $store): string
    {
        $settings = $store->getSettings();
        $time = is_array($settings) ? ($settings['counter']['sessionCutoffTime'] ?? null) : null;

        return is_string($time) && preg_match(self::TIME_PATTERN, $time) === 1 ? $time : self::DEFAULT_TIME;
    }

    public static function latestBefore(Store $store, \DateTimeImmutable $now): \DateTimeImmutable
    {
        $timezone = $store->getTimezone() !== '' ? $store->getTimezone() : 'UTC';
        try {
            $zone = new \DateTimeZone($timezone);
        } catch (\Exception) {
            $zone = new \DateTimeZone('UTC');
        }
        [$hour, $minute] = array_map('intval', explode(':', self::configuredTime($store)));
        $local = $now->setTimezone($zone);
        $cutoff = $local->setTime($hour, $minute);

        return $cutoff > $local ? $cutoff->modify('-1 day') : $cutoff;
    }
}
