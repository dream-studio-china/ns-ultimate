<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Service;

use App\Core\Utils\UUID;
use NsUltimate\Business\Lottery\Exception\LotteryException;

final class LotteryValidator
{
    /** @param array<string, mixed> $data
     * @param list<string> $allowed */
    public static function allowKeys(array $data, array $allowed, string $field = 'request'): void
    {
        foreach (array_keys($data) as $key) {
            if (!is_string($key) || !in_array($key, $allowed, true)) {
                throw new LotteryException('invalid_fields', 400, 'Unknown '.$field.' field.');
            }
        }
    }

    public static function requiredString(mixed $value, string $field, int $max): string
    {
        if (!is_string($value)) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a string.');
        }
        $value = trim($value);
        if ($value === '' || mb_strlen($value) > $max) {
            throw new LotteryException('invalid_fields', 400, $field.' must contain 1-'.$max.' characters.');
        }
        return $value;
    }

    public static function nullableText(mixed $value, string $field, int $max): ?string
    {
        if ($value === null) {
            return null;
        }
        if (!is_string($value) || mb_strlen($value) > $max) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a string of at most '.$max.' characters or null.');
        }
        return $value;
    }

    public static function boolean(mixed $value, string $field): bool
    {
        if (!is_bool($value)) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a boolean.');
        }
        return $value;
    }

    public static function integer(mixed $value, string $field, int $min, int $max, ?int $default = null): int
    {
        if ($value === null && $default !== null) {
            return $default;
        }
        if (!is_int($value) || $value < $min || $value > $max) {
            throw new LotteryException('invalid_fields', 400, $field.' must be an integer between '.$min.' and '.$max.'.');
        }
        return $value;
    }

    public static function nullablePositiveInt(mixed $value, string $field, int $max = 1000000000): ?int
    {
        if ($value === null) {
            return null;
        }
        if (!is_int($value) || $value < 1 || $value > $max) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a positive integer or null.');
        }
        return $value;
    }

    public static function uuid(mixed $value, string $field): string
    {
        if (!is_string($value) || !UUID::is_valid(strtolower(trim($value)))) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a valid UUID.');
        }
        return strtolower(trim($value));
    }

    public static function nullableUuid(mixed $value, string $field): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        return self::uuid($value, $field);
    }

    public static function date(mixed $value, string $field): ?\DateTimeImmutable
    {
        if ($value === null) {
            return null;
        }
        $timezone = new \DateTimeZone(date_default_timezone_get());
        if ($value instanceof \DateTimeInterface) {
            return \DateTimeImmutable::createFromInterface($value)->setTimezone(new \DateTimeZone('UTC'));
        }
        if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/D', trim($value))) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a valid date/time string or null.');
        }
        try {
            $date = new \DateTimeImmutable(trim($value), $timezone);
        } catch (\Exception) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a valid date/time string or null.');
        }
        $errors = \DateTimeImmutable::getLastErrors();
        if ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0)) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a valid date/time string or null.');
        }
        return $date->setTimezone(new \DateTimeZone('UTC'));
    }

    public static function timezone(mixed $value, string $field): string
    {
        if (!is_string($value) || trim($value) === '' || strlen(trim($value)) > 64) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a valid IANA timezone.');
        }
        $value = trim($value);
        try {
            new \DateTimeZone($value);
        } catch (\Exception) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a valid IANA timezone.');
        }
        if (!in_array($value, \DateTimeZone::listIdentifiers(), true)) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a valid IANA timezone.');
        }
        return $value;
    }

    /** @return array<string, mixed> */
    public static function map(mixed $value, string $field): array
    {
        if (!is_array($value) || ($value !== [] && array_is_list($value))) {
            throw new LotteryException('invalid_fields', 400, $field.' must be an object.');
        }
        return $value;
    }

    /** @return list<string> */
    public static function uuidList(mixed $value, string $field): array
    {
        if ($value === null) {
            return [];
        }
        if (!is_array($value) || !array_is_list($value)) {
            throw new LotteryException('invalid_fields', 400, $field.' must be a list of UUIDs.');
        }
        $result = [];
        foreach ($value as $item) {
            $uuid = self::uuid($item, $field);
            if (!in_array($uuid, $result, true)) {
                $result[] = $uuid;
            }
        }
        return $result;
    }
}
