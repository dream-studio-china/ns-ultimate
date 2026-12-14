<?php

declare(strict_types=1);

namespace NsUltimate\Business\Printer\Command;

use Doctrine\ORM\EntityManagerInterface;
use NsUltimate\Business\Printer\Entity\PrinterJob;
use NsUltimate\Business\Printer\Service\PrinterJobService;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:printer:refresh-jobs', description: 'Refresh recent submitted print job statuses from printer providers.')]
final class RefreshPrintJobsCommand extends Command
{
    private const MAX_AGE_DAYS = 7;
    private const EXPIRED_ERROR_CODE = 'status_query_timeout';

    public function __construct(
        private readonly EntityManagerInterface $entityManager,
        private readonly PrinterJobService $jobs,
    ) {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('limit', null, InputOption::VALUE_REQUIRED, 'Maximum jobs to query in one run', '50');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $limitOption = $input->getOption('limit');
        if (!is_string($limitOption) || !ctype_digit($limitOption) || (int) $limitOption < 1) {
            $output->writeln('<error>The --limit option must be a positive integer.</error>');
            return Command::INVALID;
        }
        $limit = (int) $limitOption;
        $since = new \DateTimeImmutable(sprintf('-%d days', self::MAX_AGE_DAYS));
        $expired = $this->entityManager->createQueryBuilder()
            ->update(PrinterJob::class, 'j')
            ->set('j.status', ':failed')
            ->set('j.errorCode', ':errorCode')
            ->where('j.status = :submitted')
            ->andWhere('j.createdAt < :since')
            ->setParameter('failed', PrinterJob::STATUS_FAILED)
            ->setParameter('errorCode', self::EXPIRED_ERROR_CODE)
            ->setParameter('submitted', PrinterJob::STATUS_SUBMITTED)
            ->setParameter('since', $since)
            ->getQuery()
            ->execute();
        $jobs = $this->entityManager->createQueryBuilder()
            ->select('j')
            ->from(PrinterJob::class, 'j')
            ->innerJoin('j.device', 'd')
            ->innerJoin('d.account', 'a')
            ->where('j.status = :status')
            ->andWhere('j.providerOrderId IS NOT NULL')
            ->andWhere('j.createdAt >= :since')
            ->andWhere('d.enabled = true')
            ->andWhere('a.enabled = true')
            ->setParameter('status', PrinterJob::STATUS_SUBMITTED)
            ->setParameter('since', $since)
            ->orderBy('j.createdAt', 'DESC')
            ->addOrderBy('j.id', 'DESC')
            ->setMaxResults($limit)
            ->getQuery()
            ->getResult();

        $checked = 0;
        $printed = 0;
        $failed = 0;
        foreach ($jobs as $job) {
            if (!$job instanceof PrinterJob) {
                continue;
            }
            ++$checked;
            try {
                $job = $this->jobs->refresh($job);
                if ($job->getStatus() === PrinterJob::STATUS_PRINTED) {
                    ++$printed;
                }
            } catch (\Throwable $exception) {
                ++$failed;
                $output->writeln(sprintf('<error>Print job %s: %s</error>', $job->getUuid(), $exception->getMessage()));
            }
        }
        if ($expired > 0) {
            $output->writeln(sprintf('Marked %d expired print job(s) failed with %s.', $expired, self::EXPIRED_ERROR_CODE));
        }
        $output->writeln(sprintf('Checked %d print job(s): %d printed, %d failed.', $checked, $printed, $failed));
        return Command::SUCCESS;
    }
}
