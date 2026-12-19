<?php

declare(strict_types=1);

namespace NsUltimate\Business\Lottery\Command;

use App\Authorization\Entity\Permission;
use App\Authorization\Entity\Role;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:lottery:seed-authorization', description: 'Register store lottery redemption permissions and capability role without assignments')]
final class SeedLotteryAuthorizationCommand extends Command
{
    /** @var list<array{string, string, string}> */
    private const PERMISSIONS = [
        ['store:lottery:read', 'read', 'Read store lottery redemptions'],
        ['store:lottery:redeem', 'redeem', 'Confirm store lottery redemptions'],
    ];

    private const ROLE = 'store_lottery_operator';
    private const ROLE_GRANTS = ['store:lottery:read', 'store:lottery:redeem'];

    public function __construct(private readonly EntityManagerInterface $em)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $existing = $this->em->getRepository(Role::class)->findOneBy(['code' => self::ROLE]);
        if ($existing instanceof Role && $existing->getScopeType() !== Role::SCOPE_STORE) {
            $output->writeln('<error>Existing store lottery role has an incompatible scope.</error>');
            return Command::FAILURE;
        }

        $permissions = [];
        foreach (self::PERMISSIONS as [$code, $action, $name]) {
            $permission = $this->em->getRepository(Permission::class)->findOneBy(['code' => $code]);
            if (!$permission instanceof Permission) {
                $permission = new Permission($code, 'store', 'lottery', $action, $name);
                $permission->setIsSystem(true);
                $this->em->persist($permission);
            }
            $permissions[$code] = $permission;
        }

        $role = $existing;
        if (!$role instanceof Role) {
            $role = new Role(self::ROLE, 'Store lottery operator', Role::SCOPE_STORE);
            $role->setIsSystem(true);
            $this->em->persist($role);
        }
        foreach (self::ROLE_GRANTS as $grant) {
            if (!isset($permissions[$grant])) {
                throw new \LogicException('A required lottery permission was not registered.');
            }
            $role->addPermission($permissions[$grant]);
        }
        $role->touch();
        $this->em->flush();
        $output->writeln('<info>Store lottery permissions and role are ready. No memberships or assignments were created.</info>');
        return Command::SUCCESS;
    }
}
