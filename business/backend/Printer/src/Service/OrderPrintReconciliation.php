<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Service;

use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Business\Printer\Entity\PrinterOrderRequest;

/** Compare recorded print intent to provider-confirmed output, one request at a time. */
final class OrderPrintReconciliation
{
    /**
     * @param list<array<string, mixed>> $requests
     * @param list<array<string, mixed>> $jobs
     * @param list<array<string, mixed>> $hints
     * @return array<string, mixed>|null
     */
    public function compare(array $requests, array $jobs, array $hints, string $kind, bool $detail): ?array
    {
        $intents = $linked = $unlinked = $possible = [];
        $signatures = null;
        foreach ($requests as $request) {
            $key = PrinterOrderRequest::jobKey($request['requestKey']);
            $intents[$key] = $request;
        }
        foreach ($jobs as $job) {
            if (isset($intents[$job['idempotencyKey']])) {
                $linked[$job['idempotencyKey']][] = $job + ['link' => 'exact'];
                continue;
            }
            // Additional dispatches with an ord- key cannot match another request by snapshot.
            if (str_starts_with($job['idempotencyKey'], 'ord-')) {
                if ($kind === '' || $job['kind'] === $kind) {
                    $unlinked[] = $job + ['link' => 'unlinked'];
                }
                continue;
            }
            $signatures ??= $this->requestSignatures($intents);
            $signature = $this->signature($job['ruleUuid'], $job['deviceUuid'], $job['copies'], $job['templateSnapshot'], $job['dataSnapshot']);
            $keys = $signatures[$signature] ?? [];
            if (count($keys) === 1) {
                $linked[$keys[0]][] = $job + ['link' => 'snapshot'];
            } elseif ($kind === '' || $job['kind'] === $kind) {
                $unlinked[] = $job + ['link' => 'unlinked'];
                if ($job['status'] !== PrinterJob::STATUS_FAILED) {
                    foreach ($keys as $key) {
                        $possible[$key] = true;
                    }
                }
            }
        }

        $totals = array_fill_keys(['expected', 'confirmed', 'missing', 'extra', 'pending', 'jobs', 'requests'], 0);
        $groups = $issues = $kinds = [];
        foreach ($unlinked as $job) {
            $kinds[$job['kind']] = true;
        }
        if ($unlinked !== []) {
            $issues['unlinked_job'] = true;
            $totals['jobs'] = count($unlinked);
        }
        $included = $unlinked !== [];
        foreach ($intents as $key => $request) {
            $ticketJobs = $linked[$key] ?? [];
            $config = $request['configuration'];
            $outputKind = $config['templateSnapshot']['kind'] ?? $ticketJobs[0]['kind'] ?? $request['configuredKind'] ?? null;
            $ticketKinds = array_column($ticketJobs, 'kind');
            if ($outputKind !== null) {
                $ticketKinds[] = $outputKind;
            }
            if ($kind !== '' && !in_array($kind, $ticketKinds, true)) {
                continue;
            }
            $included = true;
            $kinds += array_fill_keys($ticketKinds, true);
            $ticket = $this->ticket($request, $ticketJobs, $outputKind, isset($possible[$key]));
            foreach (['expected', 'confirmed', 'missing', 'extra', 'pending'] as $total) {
                $totals[$total] += $ticket[$total];
            }
            $totals['jobs'] += count($ticketJobs);
            ++$totals['requests'];
            $issues += array_fill_keys($ticket['issues'], true);
            if ($detail) {
                $rule = self::rule($config + ['id' => $request['caseKey']], $request['trigger'], $outputKind);
                $group = json_encode($rule, JSON_THROW_ON_ERROR);
                $groups[$group] ??= $rule + ['tickets' => []];
                $groups[$group]['tickets'][] = $ticket + [
                    'jobs' => array_map($this->job(...), $ticketJobs),
                    'items' => $this->items($request['printData']),
                ];
            }
        }
        $visibleHints = [];
        foreach ($hints as $hint) {
            if ($kind !== '' && $hint['kind'] !== $kind) {
                continue;
            }
            $included = true;
            if ($hint['kind'] !== null) {
                $kinds[$hint['kind']] = true;
            }
            if ($hint['unrecorded'] !== 0) {
                $issues['current_rule_gap'] = true;
            }
            $visibleHints[] = $hint;
        }
        if ($kind !== '' && !$included) {
            return null;
        }
        $status = match (true) {
            $totals['extra'] > 0 => 'extra',
            $totals['missing'] > 0 || isset($issues['output_limit']) => 'missing',
            $issues !== [] => 'review',
            $totals['expected'] > 0 => 'matched',
            default => 'none',
        };
        $result = $totals + ['status' => $status, 'kinds' => array_keys($kinds), 'issues' => array_keys($issues)];
        return $detail ? $result + [
            'rules' => array_values($groups), 'hints' => $visibleHints,
            'unlinkedJobs' => array_map($this->job(...), $unlinked),
        ] : $result;
    }

    /**
     * @param array<string, array<string, mixed>> $intents
     * @return array<string, list<string>>
     */
    private function requestSignatures(array $intents): array
    {
        $signatures = [];
        foreach ($intents as $key => $request) {
            $config = $request['configuration'];
            if (isset($config['templateSnapshot'], $config['deviceUuid'], $request['printData'])) {
                $signature = $this->signature($request['caseKey'], $config['deviceUuid'], (int) ($config['copies'] ?? 1),
                    $config['templateSnapshot'], $request['printData']);
                $signatures[$signature][] = $key;
            }
        }
        return $signatures;
    }

    /** @param array<string, mixed> $config
     * @return array<string, mixed> */
    public static function rule(array $config, string $trigger, ?string $kind): array
    {
        return [
            'uuid' => $config['id'], 'name' => $config['name'] ?? null, 'trigger' => $trigger, 'kind' => $kind,
            'deviceUuid' => $config['deviceUuid'] ?? null, 'deviceName' => $config['deviceName'] ?? null,
            'templateUuid' => $config['templateUuid'] ?? null, 'templateName' => $config['templateName'] ?? null,
            'match' => $config['match'] ?? 'all', 'conditions' => $trigger === 'manual' ? [] : ($config['conditions'] ?? []),
            'itemFilter' => $config['itemFilter'] ?? null, 'ticketMode' => $config['ticketMode'] ?? null,
            'copies' => (int) ($config['copies'] ?? 1),
        ];
    }

    /** @param array<string, mixed> $request
     * @param list<array<string, mixed>> $jobs
     * @return array<string, mixed> */
    private function ticket(array $request, array $jobs, ?string $kind, bool $ambiguous): array
    {
        $limited = $request['status'] === PrinterOrderRequest::STATUS_FAILED && ($request['printData'] ?? null) === [];
        $expected = $limited ? 0 : (int) ($request['configuration']['copies'] ?? 1);
        $confirmed = $uncertain = $wrong = 0;
        $issues = [];
        foreach ($jobs as $job) {
            $sameOutput = ($request['configuration']['deviceUuid'] ?? $job['deviceUuid']) === $job['deviceUuid']
                && ($job['ruleUuid'] === null || $job['ruleUuid'] === $request['caseKey'])
                && ($kind === null || $kind === $job['kind']) && $job['storeUuid'] === $request['storeUuid'];
            if ($job['status'] === PrinterJob::STATUS_PRINTED) {
                if ($sameOutput) {
                    $confirmed += $job['copies'];
                } else {
                    $wrong += $job['copies'];
                    $issues['wrong_output'] = true;
                }
            } elseif ($job['status'] !== PrinterJob::STATUS_FAILED) {
                if ($sameOutput) {
                    $uncertain += $job['copies'];
                }
                $issues['unconfirmed_job'] = true;
            }
        }
        if ($jobs === [] && in_array($request['status'], [PrinterOrderRequest::STATUS_PENDING, PrinterOrderRequest::STATUS_DISPATCHING], true)) {
            $issues['request_in_flight'] = true;
            $uncertain = $expected;
        }
        if ($ambiguous) {
            $uncertain = $expected;
        }
        $missing = max(0, $expected - $confirmed - $uncertain);
        if ($limited) {
            $issues['output_limit'] = true;
        } elseif ($missing > 0) {
            $issues[match (true) {
                $jobs !== [] => 'short_output',
                $request['status'] === PrinterOrderRequest::STATUS_FAILED => 'request_failed',
                default => 'job_missing',
            }] = true;
        }
        $item = $request['printData']['item'] ?? null;
        return [
            'uuid' => $request['uuid'], 'status' => $request['status'],
            'item' => is_array($item) ? ['name' => $item['name'] ?? '', 'index' => $item['index'] ?? null, 'total' => $item['total'] ?? null] : null,
            'expected' => $expected, 'confirmed' => $confirmed, 'missing' => $missing,
            'extra' => ($limited ? 0 : max(0, $confirmed - $expected)) + $wrong,
            'pending' => min(max(0, $expected - $confirmed), $uncertain), 'issues' => array_keys($issues),
        ];
    }

    /** @param array<string, mixed> $job
     * @return array<string, mixed> */
    private function job(array $job): array
    {
        return [
            'uuid' => $job['uuid'], 'deviceName' => $job['deviceName'], 'kind' => $job['kind'], 'copies' => $job['copies'],
            'status' => $job['status'], 'providerOrderId' => $job['providerOrderId'], 'errorCode' => $job['errorCode'],
            'createdAt' => $job['createdAt']->format(DATE_ATOM), 'link' => $job['link'],
        ];
    }

    /** @param array<string, mixed> $data
     * @return list<array{name: mixed, specification: mixed, quantity: mixed}> */
    private function items(array $data): array
    {
        $items = [];
        foreach ($data['order']['items'] ?? [] as $item) {
            $items[] = [
                'name' => $item['name'] ?? '', 'specification' => $item['specification'] ?? null,
                'quantity' => isset($data['item']) ? 1 : ($item['quantity'] ?? null),
            ];
        }
        return $items;
    }

    /** @param array<string, mixed> $template
     * @param array<string, mixed> $data */
    private function signature(?string $rule, string $device, int $copies, array $template, array $data): string
    {
        return hash('sha256', serialize([$rule, $device, $copies, $this->normalize($template), $this->normalize($data)]));
    }

    /** @param array<array-key, mixed> $array
     * @return array<array-key, mixed> */
    private function normalize(array $array): array
    {
        if (!array_is_list($array)) {
            ksort($array);
        }
        return array_map(fn (mixed $value): mixed => is_array($value) ? $this->normalize($value) : $value, $array);
    }
}
