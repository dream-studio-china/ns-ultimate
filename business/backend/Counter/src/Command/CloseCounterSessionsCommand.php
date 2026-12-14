<?php

declare(strict_types=1);

namespace NsUltimate\Business\Counter\Command;

use NsUltimate\Business\Counter\Service\CounterSessionLifecycle;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:counter:close-sessions', description: 'Automatically close counter sessions whose orders ended or local cutoff passed')]
final class CloseCounterSessionsCommand extends Command
{
    public function __construct(private readonly CounterSessionLifecycle $lifecycle)
    {
        parent::__construct();
    }

    protected function configure(): void
    {
        $this->addOption('at', null, InputOption::VALUE_REQUIRED, 'Evaluate cutoff at this ISO-8601 time instead of now.');
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $at = $input->getOption('at');
        try {
            $now = is_string($at) && $at !== '' ? new \DateTimeImmutable($at) : new \DateTimeImmutable();
        } catch (\Throwable) {
            $output->writeln('<error>The --at option must be a valid date-time.</error>');
            return Command::FAILURE;
        }
        $counts = $this->lifecycle->closeDue($now);
        $output->writeln(sprintf(
            'Closed %d counter session(s): orders_completed=%d, cutoff_time=%d.',
            $counts['orders_completed'] + $counts['cutoff_time'],
            $counts['orders_completed'],
            $counts['cutoff_time'],
        ));
        return Command::SUCCESS;
    }
}
