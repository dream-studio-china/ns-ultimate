<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Type\CouponTypeRegistry;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Validator\Exception\ValidatorException;

/** @extends BaseService<Coupon> */
final class CouponService extends BaseService
{
    public function __construct(ContainerInterface $container, private readonly CouponTypeRegistry $types)
    {
        parent::__construct($container, Coupon::class);
    }

    /**
     * @param array<string, mixed>|null $data
     */
    public function update(mixed $object, ?array $data = null, bool $noFlush = false): object|false
    {
        if (!$object instanceof Coupon || $data === null) {
            return parent::update($object, $data, $noFlush);
        }
        if (array_key_exists('type', $data) || array_key_exists('config', $data)) {
            $type = array_key_exists('type', $data) ? $data['type'] : $object->getType();
            if (!is_string($type) || $type === '' || !$this->types->has($type)) {
                throw new ValidatorException('Unsupported coupon type.');
            }
            $rawConfig = array_key_exists('config', $data) ? $data['config'] : $object->getConfig();
            if (!is_array($rawConfig)) {
                throw new ValidatorException('Coupon config must be an object.');
            }
            $data['type'] = $type;
            $data['config'] = $this->types->get($type)->validateConfig($rawConfig);
        }
        if (array_key_exists('name', $data)) {
            if (!is_string($data['name']) || trim($data['name']) === '' || mb_strlen(trim($data['name'])) > 120) {
                throw new ValidatorException('Coupon name must contain 1-120 characters.');
            }
            $data['name'] = trim($data['name']);
        }
        if (array_key_exists('description', $data)) {
            if ($data['description'] !== null && (!is_string($data['description']) || mb_strlen($data['description']) > 5000)) {
                throw new ValidatorException('Coupon description must be a string or null.');
            }
        }
        if (array_key_exists('storeCode', $data)) {
            if (!is_string($data['storeCode']) || mb_strlen($data['storeCode']) > 50) {
                throw new ValidatorException('Coupon storeCode must be a string of at most 50 characters.');
            }
            $data['storeCode'] = trim($data['storeCode']);
        }
        if (array_key_exists('enabled', $data) && !is_bool($data['enabled'])) {
            throw new ValidatorException('Coupon enabled must be a boolean.');
        }
        if (array_key_exists('validDays', $data)) {
            if ($data['validDays'] !== null && (!is_int($data['validDays']) || $data['validDays'] < 1 || $data['validDays'] > 36500)) {
                throw new ValidatorException('Coupon validDays must be a positive integer or null.');
            }
        }
        if (array_key_exists('validUntil', $data)) {
            $data['validUntil'] = $this->date($data['validUntil']);
        }

        return parent::update($object, $data, $noFlush);
    }

    private function date(mixed $value): ?\DateTimeImmutable
    {
        if ($value === null) {
            return null;
        }
        $timezone = new \DateTimeZone(date_default_timezone_get());
        if ($value instanceof \DateTimeInterface) {
            return \DateTimeImmutable::createFromInterface($value)->setTimezone($timezone);
        }
        if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/D', trim($value))) {
            throw new ValidatorException('Coupon validUntil must be a valid date/time string or null.');
        }
        try {
            $date = new \DateTimeImmutable(trim($value), $timezone);
        } catch (\Exception) {
            throw new ValidatorException('Coupon validUntil must be a valid date/time string or null.');
        }
        $errors = \DateTimeImmutable::getLastErrors();
        if ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0)) {
            throw new ValidatorException('Coupon validUntil must be a valid date/time string or null.');
        }
        return $date->setTimezone($timezone);
    }
}
