"""Jeu de données fictif de la préprod : déterministe (graine fixe) et cohérent entre véhicules, contrats, paiements et kilométrage."""
import random
from datetime import date, datetime, timedelta
from os import getenv

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group, Permission
from django.core.management.color import no_style
from django.db import connection, transaction
from django.utils import timezone

from api.models import Beneficiary, Contract, Parking, Payment, PaymentMode, Vehicle
from core.models import Action
from garage.management.commands.seed_intervention_history import Command as InterventionHistory
from preprod.scenarios import apply_scenarios
from garage.models import (
    InspectionDamage, InspectionSheet, InspectionWearMeasurement,
    MileageEntry, TaskCatalog,
)

SEED = 42
TEST_PASSWORD = getenv('PREPROD_TEST_PASSWORD', 'Preprod-2026')
TEST_EMAIL_DOMAIN = 'example.com'

GARRIGUES, EN_CHEMIN = 'Garrigues', 'En Chemin'

# Le groupe « Référents » a remplacé l'ancien groupe « referent » : en plus des permissions garage posées
# par garage/apps.py, il porte les droits sur l'API (DjangoModelPermissions). Reproduits ici avec toutes
# les permissions de ces applications, pour « Référents » comme pour « Responsable référents ».
REFERENT_GROUPS = ['Référents', 'Responsable référents']
REFERENT_API_APPS = [
    'admin', 'api', 'auth', 'bugtracker', 'contenttypes', 'core', 'db', 'dbbackup_admin', 'inappcom', 'sessions',
]

# (email, prénom, nom, groupes, actions). Groupes additifs : un « Responsable … » a aussi le groupe de base
TEST_USERS = [
    ('referent1', 'Camille', 'Roux', ['Référents'], [GARRIGUES]),
    ('referent2', 'Nadia', 'Perrin', ['Référents'], [EN_CHEMIN]),
    ('responsable-referents', 'Thomas', 'Vidal', ['Référents', 'Responsable référents'], [GARRIGUES, EN_CHEMIN]),
    ('garagiste1', 'Karim', 'Benali', ['Garagiste'], [GARRIGUES, EN_CHEMIN]),
    ('garagiste2', 'Julie', 'Marchand', ['Garagiste'], [GARRIGUES, EN_CHEMIN]),
    ('responsable-garagiste', 'Mohamed', 'Amrani', ['Garagiste', 'Responsable garagiste'], [GARRIGUES, EN_CHEMIN]),
]

# (action, type, marque, modèle, couleur, année, carburant, boîte, immatriculation, kilométrage actuel)
VEHICLES = [
    (GARRIGUES, 'voiture', 'Renault', 'Clio', 'Blanc', 2016, 'essence', 'manuelle', 'AB-123-CD', 128400),
    (GARRIGUES, 'voiture', 'Peugeot', '208', 'Gris', 2018, 'essence', 'manuelle', 'CD-234-EF', 84200),
    (GARRIGUES, 'voiture', 'Citroën', 'C3', 'Rouge', 2015, 'diesel', 'manuelle', 'EF-345-GH', 156300),
    (GARRIGUES, 'voiture', 'Dacia', 'Sandero', 'Bleu', 2019, 'essence', 'manuelle', 'GH-456-JK', 61500),
    (GARRIGUES, 'voiture', 'Renault', 'Zoé', 'Blanc', 2017, 'electrique', 'automatique', 'JK-567-LM', 72800),
    (GARRIGUES, 'voiture', 'Toyota', 'Yaris', 'Noir', 2020, 'essence', 'automatique', 'KL-678-MN', 45100),
    (GARRIGUES, 'scouter', 'Piaggio', 'Liberty 50', 'Gris', 2019, 'essence', 'automatique', 'MN-789-PQ', 12400),
    (EN_CHEMIN, 'voiture', 'Peugeot', '308', 'Blanc', 2014, 'diesel', 'manuelle', 'PQ-890-RS', 171900),
    (EN_CHEMIN, 'voiture', 'Renault', 'Twingo', 'Jaune', 2017, 'essence', 'manuelle', 'QR-901-ST', 98600),
    (EN_CHEMIN, 'voiture', 'Citroën', 'Berlingo', 'Gris', 2016, 'diesel', 'manuelle', 'ST-012-VW', 139700),
    (EN_CHEMIN, 'voiture', 'Fiat', 'Panda', 'Vert', 2013, 'essence', 'manuelle', 'VW-123-XY', 117200),
    (EN_CHEMIN, 'scouter', 'Yamaha', 'Neo\'s', 'Noir', 2018, 'essence', 'automatique', 'WX-234-YZ', 9800),
    (GARRIGUES, 'voiture', 'Peugeot', '2008', 'Bleu', 2021, 'essence', 'manuelle', 'YZ-345-AB', 38200),
    (GARRIGUES, 'voiture', 'Renault', 'Kangoo', 'Blanc', 2015, 'diesel', 'manuelle', 'BA-456-CD', 142600),
    (EN_CHEMIN, 'voiture', 'Dacia', 'Logan', 'Gris', 2017, 'essence', 'manuelle', 'DC-567-EF', 103400),
    (EN_CHEMIN, 'scouter', 'Peugeot', 'Kisbee', 'Blanc', 2020, 'essence', 'automatique', 'FE-678-GH', 7600),
    # Plaque du PV d'essai (_bmad-output/test-artifacts/pv-ct/pdf-texte/01-favorable-mineures-2025.pdf) : démo de la lecture du PV
    (GARRIGUES, 'voiture', 'Renault', 'Master', 'Blanc', 2015, 'diesel', 'manuelle', 'DT-044-WJ', 80000),
]
# Index dans VEHICLES : état courant de chaque véhicule
CURRENTLY_RENTED = {0, 1, 3, 4, 7, 8, 10}
IN_MAINTENANCE = {2}
# MàD en cours dont la date de retour est passée de 3 jours
LATE_RETURN = {3}
# Véhicules disponibles ayant déjà un contrat à venir (en attente d'état des lieux)
UPCOMING_CONTRACT = {5, 11}

FIRST_NAMES = [
    'Amélie', 'Lucas', 'Fatima', 'Antoine', 'Sarah', 'Yanis', 'Élodie', 'Mehdi', 'Laura', 'Paul',
    'Inès', 'Hugo', 'Manon', 'Samir', 'Chloé', 'Dylan', 'Océane', 'Rachid', 'Léa', 'Bastien',
    'Aïcha', 'Maxime', 'Jessica', 'Nicolas', 'Sophie',
]
LAST_NAMES = [
    'Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau',
    'Simon', 'Laurent', 'Lefebvre', 'Michel', 'Garcia', 'David', 'Bertrand', 'Roux', 'Vincent', 'Fournier',
    'Morel', 'Girard', 'André', 'Mercier', 'Blanc',
]
CITIES = [
    ('Le Puy-en-Velay', '43000'), ('Brioude', '43100'), ('Monistrol-sur-Loire', '43120'),
    ('Yssingeaux', '43200'), ('Langeac', '43300'), ('Sainte-Sigolène', '43600'),
]
STREETS = ['rue des Lilas', 'avenue de la Gare', 'rue Pasteur', 'impasse des Tilleuls', 'rue Victor Hugo', 'chemin des Prés']
REASONS = [r for r, _ in Contract.REASON_CHOICES]

BENEFICIARIES_PER_ACTION = {GARRIGUES: 14, EN_CHEMIN: 11}
HISTORY_DAYS = 540  # 18 mois
DAILY_RATE = {'voiture': 6, 'scouter': 3}
DAILY_KM = {'voiture': 60, 'scouter': 35}


def seed_all(stdout=None):
    random.seed(SEED)
    rng = random.Random(SEED)
    with transaction.atomic():
        _sync_sequences(Action, Parking)
        actions = {name: Action.objects.get_or_create(name=name)[0] for name in (GARRIGUES, EN_CHEMIN)}
        users = seed_users(actions)
        seed_superuser(actions)
        parkings = seed_parkings(actions)
        vehicles = seed_vehicles(actions, parkings)
        beneficiaries = seed_beneficiaries(actions, rng)
        seed_garage_history(vehicles, users)
        contracts = seed_contracts(vehicles, beneficiaries, users, rng)
        seed_inspections(contracts, users, rng)
        apply_scenarios(vehicles, users)
        for vehicle in vehicles:
            if vehicles.index(vehicle) in IN_MAINTENANCE:
                Vehicle.objects.filter(pk=vehicle.pk).update(status='maintenance')
    return {
        'vehicles': len(vehicles),
        'beneficiaries': sum(len(v) for v in beneficiaries.values()),
        'contracts': len(contracts),
        'users': len(users),
    }


def _sync_sequences(*models):
    """Des migrations insèrent des lignes avec un identifiant explicite (ex. le parking par défaut) sans avancer la séquence Postgres : le premier INSERT du seed entrerait en collision."""
    with connection.cursor() as cursor:
        for sql in connection.ops.sequence_reset_sql(no_style(), models):
            cursor.execute(sql)


def seed_users(actions):
    User = get_user_model()
    ensure_referent_api_permissions()
    users = {}
    for local, first, last, group_names, action_names in TEST_USERS:
        email = f'{local}@{TEST_EMAIL_DOMAIN}'
        user, _ = User.objects.get_or_create(email=email, defaults={
            'username': email, 'first_name': first, 'last_name': last,
            'phone': '0600000000', 'is_active': True,
        })
        user.set_password(TEST_PASSWORD)
        user.current_action = actions[action_names[0]]
        user.save()
        user.actions.set([actions[n] for n in action_names])
        user.groups.set(Group.objects.filter(name__in=group_names))
        users[local] = user
    return users


def seed_superuser(actions):
    """insert_base_data.py ne crée plus le superutilisateur : on le crée ici depuis DEFAULT_SUPER_*, s'il n'existe pas."""
    email, password = getenv('DEFAULT_SUPER_EMAIL'), getenv('DEFAULT_SUPER_PASSWORD')
    User = get_user_model()
    if not (email and password) or User.objects.filter(is_superuser=True).exists():
        return
    user = User.objects.create_superuser(
        username=getenv('DEFAULT_SUPER_USER', 'admin'), email=email, password=password,
        first_name='Admin', last_name='Préprod', phone='0600000000',
    )
    user.current_action = actions[GARRIGUES]
    user.save()
    user.actions.set(actions.values())


def ensure_referent_api_permissions():
    api_permissions = Permission.objects.filter(content_type__app_label__in=REFERENT_API_APPS)
    for name in REFERENT_GROUPS:
        # add() : conserve les permissions garage posées par garage/apps.py
        Group.objects.get(name=name).permissions.add(*api_permissions)


def seed_parkings(actions):
    parkings = {}
    for name, action in ((GARRIGUES, actions[GARRIGUES]), (EN_CHEMIN, actions[EN_CHEMIN])):
        parking, _ = Parking.objects.get_or_create(name=f'Parking {name}')
        parking.actions.set([action])
        parkings[name] = parking
    return parkings


def seed_vehicles(actions, parkings):
    vehicles = []
    for i, (action, vtype, brand, model, color, year, fuel, gearbox, imat, km) in enumerate(VEHICLES):
        vehicles.append(Vehicle.objects.create(
            action=actions[action], parking=parkings[action], type=vtype, brand=brand, modele=model,
            color=color, year=year, fuel_type=fuel, transmission=gearbox, imat=imat, fleet_id=i + 1,
            kilometer=km, status='rented' if i in CURRENTLY_RENTED else 'available',
        ))
    return vehicles


def seed_beneficiaries(actions, rng):
    beneficiaries = {}
    index = 0
    for action_name, count in BENEFICIARIES_PER_ACTION.items():
        items = []
        for _ in range(count):
            first, last = FIRST_NAMES[index % len(FIRST_NAMES)], LAST_NAMES[(index * 7) % len(LAST_NAMES)]
            city, postal_code = rng.choice(CITIES)
            license_year = rng.randint(2008, 2023)
            items.append(Beneficiary.objects.create(
                action=actions[action_name], first_name=first, last_name=last,
                phone=f'06 00 01 {index // 10:02d} {index % 10 * 11:02d}',
                email=f'{first}.{last}.{index}@{TEST_EMAIL_DOMAIN}'.lower().replace(' ', ''),
                address=f'{rng.randint(1, 80)} {rng.choice(STREETS)}', city=city, postal_code=postal_code,
                license_number=f'{rng.randint(10**11, 10**12 - 1)}',
                license_delivery_date=date(license_year, rng.randint(1, 12), rng.randint(1, 28)),
            ))
            index += 1
        beneficiaries[action_name] = items
    return beneficiaries


def seed_garage_history(vehicles, users):
    """Réutilise la logique du seed garage existant (fiches d'intervention, relevés km sur 5 ans)."""
    authors = [users['garagiste1'], users['garagiste2'], users['responsable-garagiste']]
    history = InterventionHistory()
    today = timezone.localdate()
    for vehicle in vehicles:
        history._seed_vehicle(vehicle, authors, today)
        vehicle.refresh_from_db()


def _km_curve(vehicle):
    return sorted(vehicle.mileage_entries.values_list('date', 'value'))


def _km_at(curve, day):
    """Kilométrage interpolé à une date, d'après l'historique réel du véhicule."""
    if not curve:
        return 0
    if day <= curve[0][0]:
        return curve[0][1]
    for (d0, v0), (d1, v1) in zip(curve, curve[1:]):
        if d0 <= day <= d1:
            span = (d1 - d0).days or 1
            return int(v0 + (v1 - v0) * (day - d0).days / span)
    return curve[-1][1]


def _plan_contracts(index, rng, today):
    """Périodes (début, fin) de contrats d'un véhicule, de la plus récente à la plus ancienne."""
    periods = []
    if index in LATE_RETURN:
        end = today - timedelta(days=3)
        start = end - timedelta(days=45)
    elif index in CURRENTLY_RENTED:
        start = today - timedelta(days=rng.randint(4, 30))
        end = max(start + timedelta(days=rng.choice([30, 45, 60])), today + timedelta(days=3))
    elif index in UPCOMING_CONTRACT:
        start = today + timedelta(days=rng.randint(3, 8))
        end = start + timedelta(days=rng.choice([14, 21, 30]))
        periods.append((start, end))
        end = today - timedelta(days=rng.randint(5, 30))
        start = end - timedelta(days=rng.choice([21, 30, 45]))
    else:
        end = today - timedelta(days=rng.randint(3, 25 if index in IN_MAINTENANCE else 50))
        start = end - timedelta(days=rng.choice([21, 30, 45, 60]))
    periods.append((start, end))
    horizon = today - timedelta(days=HISTORY_DAYS)
    while True:
        end = start - timedelta(days=rng.randint(45, 140))
        start = end - timedelta(days=rng.choice([14, 21, 30, 30, 45, 60, 90]))
        if start < horizon:
            return periods
        periods.append((start, end))


def seed_contracts(vehicles, beneficiaries, users, rng):
    today = timezone.localdate()
    referent_of = {GARRIGUES: users['referent1'], EN_CHEMIN: users['referent2']}
    cursor = {name: 0 for name in beneficiaries}
    for items in beneficiaries.values():
        rng.shuffle(items)
    created = []

    for index, vehicle in enumerate(vehicles):
        curve = _km_curve(vehicle)
        referent = referent_of[vehicle.action.name]
        previous = None
        for start, end in reversed(_plan_contracts(index, rng, today)):
            pool = beneficiaries[vehicle.action.name]
            if previous and rng.random() < 0.2:
                beneficiary = previous.beneficiary  # reconduction du même bénéficiaire
            else:
                beneficiary = pool[cursor[vehicle.action.name] % len(pool)]
                cursor[vehicle.action.name] += 1
            contract = _create_contract(vehicle, beneficiary, referent, start, end, curve, rng, today,
                                        late=index in LATE_RETURN and end >= today - timedelta(days=3),
                                        renewed_from=previous if previous and previous.beneficiary_id == beneficiary.pk else None)
            created.append(contract)
            previous = contract
    return created


def _create_contract(vehicle, beneficiary, referent, start, end, curve, rng, today, renewed_from, late=False):
    days = (end - start).days
    price = days * DAILY_RATE[vehicle.type]
    discount = rng.choice([10, 20, 30]) if rng.random() < 0.2 else 0
    mode = rng.choice(list(PaymentMode.values))
    if late:
        status = 'pending'  # retour en retard : pas encore rendu
    elif end < today:
        status = 'over'
    elif start > today:
        status = 'waiting'
    else:
        status = 'pending'

    start_km = _km_at(curve, start)
    end_km = _km_at(curve, end) if status == 'over' else None
    contract = Contract.objects.create(
        vehicle=vehicle, beneficiary=beneficiary, referent=referent, created_by=referent, action=vehicle.action,
        start_date=start, end_date=end, status=status, reason=rng.choice(REASONS),
        max_kilometer=days * DAILY_KM[vehicle.type], price=price, discount=discount,
        deposit=rng.choice([100, 150, 200, 300]), depositPaymentMode=mode,
        deposit_check_number=f'{rng.randint(10**6, 10**7 - 1)}' if mode == PaymentMode.CHECK else None,
        start_kilometer=start_km, end_kilometer=end_km, renewed_from=renewed_from,
    )
    created_at = _aware(start - timedelta(days=rng.randint(1, 4)), 10)
    ended_at = _aware(end, 17) if status == 'over' else None
    Contract.objects.filter(pk=contract.pk).update(created_at=created_at, ended_at=ended_at)
    contract.refresh_from_db()

    if status != 'waiting':
        _create_mileage_entry(vehicle, start, start_km, 'contract_start', contract, referent)
    if status == 'over':
        _create_mileage_entry(vehicle, end, end_km, 'contract_end', contract, referent)

    _create_payments(contract, rng, today)
    contract.refresh_from_db()
    contract.updateIfPaid()  # bascule en « Payé » quand les paiements couvrent le prix

    # Vieux contrats soldés : archivés, comme le fait l'équipe
    if contract.status == 'payed' and end < today - timedelta(days=300) and rng.random() < 0.5:
        Contract.objects.filter(pk=contract.pk).update(archived=True)
        contract.archived = True
    return contract


def _create_mileage_entry(vehicle, day, value, source, contract, author):
    MileageEntry.objects.create(vehicle=vehicle, value=value, date=day, source=source,
                                source_id=contract.pk, author=author)


def _create_payments(contract, rng, today):
    due = contract.price - contract.discount
    if contract.status == 'waiting':
        return
    if contract.status == 'pending':
        total = due // 2 if rng.random() < 0.5 else 0
        last_day = today
    elif rng.random() < 0.75:
        total, last_day = due, contract.end_date
    else:
        # Contrat clos mais non soldé : zéro ou paiement partiel
        total, last_day = (due // 3 if rng.random() < 0.6 else 0), contract.end_date
    if total <= 0:
        return
    n_parts = rng.randint(1, 3) if total >= 30 else 1
    parts = [total // n_parts] * n_parts
    parts[-1] += total - sum(parts)
    span = max((last_day - contract.start_date).days, 1)
    for i, amount in enumerate(parts):
        mode = rng.choice(list(PaymentMode.values))
        payment = Payment.objects.create(
            contract=contract, amount=amount, mode=mode, created_by=contract.referent,
            check_number=f'{rng.randint(10**6, 10**7 - 1)}' if mode == PaymentMode.CHECK else None,
        )
        paid_on = contract.start_date + timedelta(days=span * (i + 1) // len(parts))
        stamp = _aware(min(paid_on, today), 11)
        Payment.objects.filter(pk=payment.pk).update(created_at=stamp, edited_at=stamp)


def seed_inspections(contracts, users, rng):
    """Un contrôle validé au départ de chaque contrat clos, avec mesures d'usure, pour peupler l'onglet Contrôles."""
    measured = list(TaskCatalog.objects.filter(archived=False, measured_in_inspection=True))
    authors = [users['garagiste1'], users['garagiste2'], users['responsable-garagiste']]
    for contract in contracts:
        if contract.status != 'over' or rng.random() < 0.4:
            continue
        day, author = contract.end_date, rng.choice(authors)
        stamp = _aware(day, 18)
        sheet = InspectionSheet.objects.create(
            vehicle=contract.vehicle, created_by=author, current_step=7, status='validated',
            start_mileage=contract.end_kilometer, start_date=day, validated_at=stamp,
            oil_ok=rng.random() < 0.85, coolant_ok=True, washer_ok=rng.random() < 0.9,
            lights_ok=rng.random() < 0.9, road_test_done=True,
        )
        InspectionSheet.objects.filter(pk=sheet.pk).update(created_at=stamp, updated_at=stamp)
        for task in measured:
            if contract.vehicle.type in task.vehicle_types:
                InspectionWearMeasurement.objects.create(sheet=sheet, catalog_task=task, level=rng.randint(7, 10))
        if rng.random() < 0.15:
            InspectionDamage.objects.create(sheet=sheet, description='Rayure légère sur la portière arrière gauche.')


def _aware(day, hour):
    return timezone.make_aware(datetime.combine(day, datetime.min.time()) + timedelta(hours=hour))
