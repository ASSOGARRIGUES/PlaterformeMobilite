import tempfile
from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import CommandError, call_command
from django.test import TestCase, override_settings

from api.models import Beneficiary, Contract, Vehicle
from preprod.management.commands.preprod_reset import Command as ResetCommand
from preprod.management.commands.preprod_seed import Command as SeedCommand
from preprod.management.commands.preprod_users import Command as UsersCommand
from preprod.scenarios import SCENARIOS
from preprod.seed import TEST_PASSWORD, TEST_USERS, VEHICLES

PREPROD_SQLITE = {'PREPROD': True, 'DB_TYPE': 'sqlite', 'DB_NAME': '/tmp/db_preprod.sqlite3', 'MEDIA_ROOT': tempfile.mkdtemp()}


def run(command, *args):
    out = StringIO()
    call_command(command, *args, stdout=out)
    return out.getvalue()


class GuardsTests(TestCase):
    @override_settings(PREPROD=False)
    def test_commands_refuse_outside_preprod(self):
        for command in (SeedCommand(), ResetCommand(), UsersCommand()):
            with self.assertRaises(CommandError):
                call_command(command, '--yes') if isinstance(command, ResetCommand) else call_command(command)
        self.assertFalse(Vehicle.objects.exists())

    @override_settings(PREPROD=True, DB_TYPE='postgres', DB_NAME='mobilite')
    def test_postgres_database_must_end_with_preprod(self):
        with self.assertRaises(CommandError):
            call_command(SeedCommand())
        self.assertFalse(Vehicle.objects.exists())

    @override_settings(PREPROD=True, DB_TYPE='sqlite', DB_NAME='/app/db.sqlite3')
    def test_sqlite_database_must_be_the_preprod_file(self):
        with self.assertRaises(CommandError):
            call_command(SeedCommand())
        self.assertFalse(Vehicle.objects.exists())


@override_settings(**PREPROD_SQLITE)
class SeedTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        from unittest import mock
        run_out = StringIO()
        # Le superutilisateur ne vient que de l'environnement : on l'en retire pour des comptes stables
        with mock.patch.dict('os.environ', {'DEFAULT_SUPER_EMAIL': '', 'DEFAULT_SUPER_PASSWORD': ''}):
            call_command(SeedCommand(), stdout=run_out)
        cls.output = run_out.getvalue()

    def test_counts(self):
        self.assertEqual(Vehicle.objects.count(), len(VEHICLES))
        self.assertEqual(Beneficiary.objects.count(), 25)
        self.assertGreaterEqual(Contract.objects.count(), 35)

    def test_roles(self):
        User = get_user_model()
        for local, _, _, groups, _ in TEST_USERS:
            user = User.objects.get(email=f'{local}@example.com')
            self.assertEqual(set(user.groups.values_list('name', flat=True)), set(groups))
            self.assertTrue(user.check_password(TEST_PASSWORD))
            self.assertFalse(user.is_superuser)

    def test_contracts_are_coherent(self):
        for contract in Contract.objects.select_related('vehicle'):
            self.assertLess(contract.start_date, contract.end_date)
            due = contract.price - contract.discount
            paid = contract.getPaymentsSum()
            if contract.status == 'payed':
                self.assertGreaterEqual(paid, due)
            else:
                self.assertLess(paid, due) if contract.status == 'over' else None
            if contract.status == 'over':
                self.assertGreaterEqual(contract.end_kilometer, contract.start_kilometer)
            self.assertEqual(contract.action_id, contract.vehicle.action_id)
            self.assertEqual(contract.action_id, contract.beneficiary.action_id)

    def test_contracts_of_a_vehicle_do_not_overlap(self):
        for vehicle in Vehicle.objects.all():
            contracts = list(vehicle.contracts.order_by('start_date'))
            for earlier, later in zip(contracts, contracts[1:]):
                self.assertLessEqual(earlier.end_date, later.start_date)

    def test_vehicle_status_matches_contracts(self):
        for vehicle in Vehicle.objects.all():
            has_current = vehicle.contracts.filter(status='pending').exists()
            if vehicle.status == 'rented':
                self.assertTrue(has_current)
            else:
                self.assertFalse(has_current)

    def test_superuser_created_from_environment_only_once(self):
        from unittest import mock
        env = {'DEFAULT_SUPER_EMAIL': 'admin-preprod@example.com', 'DEFAULT_SUPER_PASSWORD': 'secret-pw'}
        User = get_user_model()
        with mock.patch.dict('os.environ', env):
            run(ResetCommand(), '--yes')
            self.assertEqual(User.objects.filter(is_superuser=True).count(), 1)
            run(ResetCommand(), '--yes')  # le reset conserve le superutilisateur, qui n'est pas recréé
        admin = User.objects.get(is_superuser=True)
        self.assertTrue(admin.check_password('secret-pw'))

    def test_second_seed_is_refused(self):
        with self.assertRaises(CommandError):
            call_command(SeedCommand())

    def test_reset_rebuilds_the_dataset(self):
        from unittest import mock
        with mock.patch.dict('os.environ', {'DEFAULT_SUPER_EMAIL': '', 'DEFAULT_SUPER_PASSWORD': ''}):
            run(ResetCommand(), '--yes')
        self.assertEqual(Vehicle.objects.count(), len(VEHICLES))
        self.assertEqual(get_user_model().objects.filter(email__endswith='@example.com').count(), len(TEST_USERS))

    def test_users_command_lists_accounts(self):
        self.assertIn('referent1@example.com', run(UsersCommand()))

    def test_scenarios_match_the_dashboard(self):
        from garage.alerts import _today, compute_alert_level, get_config, load_alert_data
        vehicles = list(Vehicle.objects.all())
        data, config, today = load_alert_data(vehicles), get_config(), _today()
        for vehicle in vehicles:
            with self.subTest(vehicle.imat):
                codes = [t['code'] for t in compute_alert_level(data, vehicle, today, config)['triggers']]
                self.assertEqual(codes, SCENARIOS.get(vehicle.imat, ('', []))[1])

    def test_blocked_vehicles_are_a_minority(self):
        from garage.alerts import _today, compute_alert_level, get_config, load_alert_data
        vehicles = list(Vehicle.objects.all())
        data, config, today = load_alert_data(vehicles), get_config(), _today()
        blocked = [v for v in vehicles if compute_alert_level(data, v, today, config)['level'] == 'blocking']
        self.assertLessEqual(len(blocked), len(vehicles) // 4)
        self.assertTrue(all(v.status == 'maintenance' for v in blocked))  # le contrôle quotidien les y a mis

    def test_reset_after_a_counter_visit(self):
        """Une contre-visite saisie pendant la démo ne doit pas bloquer le reset suivant."""
        from unittest import mock
        from django.core.files.base import ContentFile
        from garage.models import TechnicalControl
        failed = TechnicalControl.objects.get(vehicle__imat='KL-678-MN', result='major_defects')
        TechnicalControl.objects.create(
            vehicle=failed.vehicle, created_by=failed.created_by, kind='counter_visit', original=failed,
            date=failed.date, result='favorable', mileage=failed.mileage, scan=ContentFile(b'%PDF', name='cv.pdf'),
        )
        with mock.patch.dict('os.environ', {'DEFAULT_SUPER_EMAIL': '', 'DEFAULT_SUPER_PASSWORD': ''}):
            run(ResetCommand(), '--yes')
        self.assertEqual(Vehicle.objects.count(), len(VEHICLES))
