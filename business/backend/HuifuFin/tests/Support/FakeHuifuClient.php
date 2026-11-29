<?php

declare(strict_types=1);

namespace NsUltimate\Business\HuifuFin\Tests\Support;

use NsUltimate\Business\HuifuFin\Client\HuifuClientInterface;
use NsUltimate\Business\HuifuFin\Client\HuifuSigner;

final class FakeHuifuClient implements HuifuClientInterface
{
    /** @var list<array{path: string, payload: array<string, mixed>}> */
    public array $requests = [];

    /** @var list<array<string, mixed>|\Throwable> */
    public array $responses = [];

    /** @var (\Closure(?float): void)|null */
    public ?\Closure $beforeResponse = null;

    public function __construct(
        private readonly ?string $privateKey = null,
        private readonly HuifuSigner $signer = new HuifuSigner(),
    ) {
    }

    public function post(string $path, array $payload, string $environment = 'production', ?float $maxDuration = null): array
    {
        $this->requests[] = ['path' => $path, 'payload' => $payload, 'environment' => $environment];
        $response = array_shift($this->responses) ?? [];
        if ($this->beforeResponse !== null) ($this->beforeResponse)($maxDuration);
        if ($response instanceof \Throwable) {
            throw $response;
        }
        if ($this->privateKey !== null && isset($response['data']) && is_array($response['data'])) {
            $response['sign'] = $this->signer->sign($response['data'], $this->privateKey);
        }

        return $response;
    }
}
