<?php

declare(strict_types=1);

namespace NsUltimate\Business\Coupon\Service;

use App\Core\Service\BaseService;
use NsUltimate\Business\Coupon\Entity\Coupon;
use NsUltimate\Business\Coupon\Entity\CouponActivity;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Symfony\Component\Validator\Exception\ValidatorException;

/** @extends BaseService<CouponActivity> */
final class CouponActivityService extends BaseService
{
    public function __construct(ContainerInterface $container)
    {
        parent::__construct($container, CouponActivity::class);
    }

    /**
     * @param array<string, mixed>|null $data
     */
    public function update(mixed $object, ?array $data = null, bool $noFlush = false): object|false
    {
        if (!$object instanceof CouponActivity || $data === null) {
            return parent::update($object, $data, $noFlush);
        }
        if (array_key_exists('name', $data)) {
            if (!is_string($data['name']) || trim($data['name']) === '' || mb_strlen(trim($data['name'])) > 120) {
                throw new ValidatorException('Coupon activity name must contain 1-120 characters.');
            }
            $data['name'] = trim($data['name']);
        }
        if (array_key_exists('description', $data)) {
            if ($data['description'] !== null && (!is_string($data['description']) || mb_strlen($data['description']) > 5000)) {
                throw new ValidatorException('Coupon activity description must be a string or null.');
            }
        }
        if (array_key_exists('enabled', $data) && !is_bool($data['enabled'])) {
            throw new ValidatorException('Coupon activity enabled must be a boolean.');
        }
        foreach (['startTime', 'endTime'] as $field) {
            if (array_key_exists($field, $data)) {
                $data[$field] = $this->date($data[$field], $field);
            }
        }
        foreach (['totalLimit', 'perUserLimit', 'perIpLimit'] as $field) {
            if (array_key_exists($field, $data) && $data[$field] !== null) {
                if (!is_int($data[$field]) || $data[$field] < 1) {
                    throw new ValidatorException($field.' must be a positive integer or null.');
                }
            }
        }
        if (array_key_exists('issuanceChannels', $data)) {
            $channels = $data['issuanceChannels'];
            if (!is_array($channels) || !array_is_list($channels) || $channels === []) {
                throw new ValidatorException('Coupon activity issuanceChannels must be a non-empty list.');
            }
            foreach ($channels as $channel) {
                if (!is_string($channel) || !in_array($channel, CouponActivity::ALL_CHANNELS, true)) {
                    throw new ValidatorException('Coupon activity issuanceChannels contains an unsupported channel.');
                }
            }
            $normalized = [];
            foreach (CouponActivity::ALL_CHANNELS as $channel) {
                if (in_array($channel, $channels, true)) {
                    $normalized[] = $channel;
                }
            }
            $data['issuanceChannels'] = $normalized;
        }

        $name = array_key_exists('name', $data) ? $data['name'] : $object->getName();
        if (!is_string($name) || $name === '') {
            throw new ValidatorException('Coupon activity name must contain 1-120 characters.');
        }
        if (!array_key_exists('coupon', $data) && !$object->getCoupon() instanceof Coupon) {
            throw new ValidatorException('Coupon is required.');
        }
        $start = array_key_exists('startTime', $data) ? $data['startTime'] : $object->getStartTime();
        $end = array_key_exists('endTime', $data) ? $data['endTime'] : $object->getEndTime();
        if ($start instanceof \DateTimeInterface && $end instanceof \DateTimeInterface && $start >= $end) {
            throw new ValidatorException('Coupon activity start time must be before end time.');
        }
        $total = array_key_exists('totalLimit', $data) ? $data['totalLimit'] : $object->getTotalLimit();
        $perUser = array_key_exists('perUserLimit', $data) ? $data['perUserLimit'] : $object->getPerUserLimit();
        $perIp = array_key_exists('perIpLimit', $data) ? $data['perIpLimit'] : $object->getPerIpLimit();
        if ($total !== null && $perUser !== null && $perUser > $total) {
            throw new ValidatorException('Coupon activity perUserLimit cannot exceed totalLimit.');
        }
        if ($total !== null && $perIp !== null && $perIp > $total) {
            throw new ValidatorException('Coupon activity perIpLimit cannot exceed totalLimit.');
        }

        return parent::update($object, $data, $noFlush);
    }

    private function date(mixed $value, string $field): ?\DateTimeImmutable
    {
        if ($value === null) {
            return null;
        }
        $timezone = new \DateTimeZone(date_default_timezone_get());
        if ($value instanceof \DateTimeInterface) {
            return \DateTimeImmutable::createFromInterface($value)->setTimezone($timezone);
        }
        if (!is_string($value) || !preg_match('/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/D', trim($value))) {
            throw new ValidatorException($field.' must be a valid date/time string or null.');
        }
        try {
            $date = new \DateTimeImmutable(trim($value), $timezone);
        } catch (\Exception) {
            throw new ValidatorException($field.' must be a valid date/time string or null.');
        }
        $errors = \DateTimeImmutable::getLastErrors();
        if ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0)) {
            throw new ValidatorException($field.' must be a valid date/time string or null.');
        }
        return $date->setTimezone($timezone);
    }
}
