"""Scénarios de démonstration du module garage, posés après le seed de base.

Toutes les dates sont comptées à partir du jour du seed (J) : un reset remet chaque scénario dans l'état voulu,
quel que soit le jour de la démo. Chaque véhicule part en bonne santé (révision récente, CT valide, usures hautes),
puis reçoit au plus un écart. `SCENARIOS` donne, par plaque, les déclencheurs attendus sur le tableau de bord ;
les tests le vérifient avec les fonctions de calcul de l'application.
"""
from datetime import date, datetime, timedelta

from django.core.files.base import ContentFile
from django.utils import timezone

from garage.alerts import (
    add_months, compute_ct_expiry, compute_task_statuses, get_config, load_maintenance_data,
)
from garage.models import (
    InspectionSheet, InspectionTask, InspectionWearMeasurement, InterventionSheet, InterventionTask, MileageEntry,
    TaskCatalog, TechnicalControl, TechnicalControlDefect, TechnicalControlRule, TechnicalControlSignalement,
)

# Plaque → (ce que la démo montre, codes attendus de compute_alert_level). Une plaque absente : véhicule sain.
SCENARIOS = {
    'CD-234-EF': ("CT qui expire dans 10 jours, véhicule en MàD : alerte au référent", ['ct_expiring_soon']),
    'EF-345-GH': ("Intervention ouverte hier, travaux à prévoir", ['open_sheet']),
    'GH-456-IJ': ("MàD en cours, retour en retard de 3 jours", []),
    'IJ-567-KL': ("Vidange dépassée d'environ 500 km (tâche non critique)", ['task_overdue']),
    'KL-678-MN': ("CT défavorable (défaillances majeures) il y a 10 jours : contre-visite à faire, outrepassable",
                  ['ct_counter_visit_pending']),
    # Une fiche de contrôle ouverte ne compte pas « en cours » sur le tableau de bord (fiches d'intervention seules)
    'MN-789-OP': ("Scooter sain, contrôle commencé il y a une heure (« Reprendre »)", []),
    'QR-901-ST': ("Signalement en attente (pneus) relevé au dernier contrôle", []),
    'ST-012-UV': ("CT expiré hier : immobilisé, non outrepassable", ['ct_immobilized']),
    'WX-234-YZ': ("Scooter : plaquettes mesurées à 2/10 (usure critique), contrôle de plus de 24 h expiré",
                  ['wear_critical']),
    'BA-456-CD': ("Pneus mesurés à 4/10 : remplacement à prévoir", ['wear_alert']),
    # En démo, on enregistre le PV d'essai du 03/04/2025 (64 450 km) : le CT redevient valide et le blocage tombe
    'DT-044-WJ': ("Dernier CT enregistré : avril 2023, expiré ; le PV d'avril 2025 attend d'être saisi", ['ct_immobilized']),
}

# Date du PV d'essai à saisir en démo : le CT enregistré par le seed est celui d'avant (périodicité de 2 ans)
DEMO_PV_DATE = date(2025, 4, 3)

CENTERS = ['Centre de contrôle fictif', 'Contrôle Auto Démo', 'CT des Garrigues (fictif)']


def apply_scenarios(vehicles, users):
    today = timezone.localdate()
    by_plate = {vehicle.imat: vehicle for vehicle in vehicles}
    mechanics = [users['garagiste1'], users['garagiste2'], users['responsable-garagiste']]
    rules = {rule.vehicle_type: rule for rule in TechnicalControlRule.objects.all()}
    catalog = {task.name: task for task in TaskCatalog.objects.filter(archived=False)}

    for i, vehicle in enumerate(vehicles):
        _drop_open_history_sheets(vehicle)
        _recent_service(vehicle, mechanics[i % 3], today, days_ago=20 + (i * 7) % 60,
                        skip=('Vidange',) if vehicle.imat == 'IJ-567-KL' else ())
        _technical_controls(vehicle, mechanics[i % 3], rules[vehicle.type], today, i)

    _overdue_oil_change(by_plate['IJ-567-KL'], mechanics[0], catalog['Vidange'], today)
    _open_intervention(by_plate['EF-345-GH'], mechanics[0], catalog, today)
    _inspection(by_plate['QR-901-ST'], mechanics[1], today - timedelta(days=5), levels={}, planned=[catalog['Pneus']])
    _inspection(by_plate['WX-234-YZ'], mechanics[2], today - timedelta(days=4), levels={'Plaquettes de frein': 2})
    _inspection(by_plate['BA-456-CD'], mechanics[1], today - timedelta(days=6), levels={'Pneus': 4})
    _open_inspection(by_plate['MN-789-OP'], mechanics[0], hours_ago=1)
    _open_inspection(by_plate['WX-234-YZ'], mechanics[1], hours_ago=30)


def _aware(day, hour):
    return timezone.make_aware(datetime.combine(day, datetime.min.time()) + timedelta(hours=hour))


def _km_at(vehicle, day):
    """Kilométrage à une date, interpolé sur les relevés du véhicule (jamais au-dessus du compteur)."""
    entries = sorted(vehicle.mileage_entries.values_list('date', 'value'))
    before = [v for d, v in entries if d <= day]
    after = [(d, v) for d, v in entries if d > day]
    if not before:
        return entries[0][1] if entries else 0
    if not after:
        return min(before[-1], vehicle.kilometer)
    d0 = max(d for d, _ in entries if d <= day)
    v0 = before[-1]
    d1, v1 = after[0]
    return int(v0 + (v1 - v0) * (day - d0).days / max((d1 - d0).days, 1))


def _drop_open_history_sheets(vehicle):
    """L'historique aléatoire laisse parfois une intervention ouverte : les fiches en cours viennent des scénarios."""
    InterventionSheet.objects.filter(vehicle=vehicle, status='open').delete()


def _validated_intervention(vehicle, author, day, tasks, km=None):
    km = _km_at(vehicle, day) if km is None else km
    sheet = InterventionSheet.objects.create(
        vehicle=vehicle, created_by=author, current_step=3, status='validated',
        start_mileage=km, start_date=day, end_date=day,
    )
    InterventionSheet.objects.filter(pk=sheet.pk).update(created_at=_aware(day, 9), updated_at=_aware(day, 16))
    for task in tasks:
        InterventionTask.objects.create(sheet=sheet, type='done', catalog_task=task, description='',
                                        wear_level=9 if task.is_wear_task else None)
    MileageEntry.objects.create(vehicle=vehicle, value=km, date=day, source='intervention', source_id=sheet.pk,
                                author=author)
    return sheet


def _recent_service(vehicle, author, today, days_ago, skip=()):
    """Révision récente : réalise tout ce que l'historique aléatoire a laissé en retard ou à prévoir."""
    config = get_config()
    rows = compute_task_statuses(load_maintenance_data([vehicle]), vehicle, today, config)
    due_ids = {row['catalog_task_id'] for row in rows if row['status'] in ('overdue', 'to_plan')}
    tasks = [t for t in TaskCatalog.objects.filter(pk__in=due_ids) if t.name not in skip]
    tasks += [t for t in TaskCatalog.objects.filter(archived=False, name__in=['Vidange', 'Filtre à huile'])
              if vehicle.type in t.vehicle_types and t not in tasks and t.name not in skip]
    _validated_intervention(vehicle, author, today - timedelta(days=days_ago), tasks)


def _overdue_oil_change(vehicle, author, oil_change, today):
    """Dernière vidange faite il y a (périodicité + 500) km : dépassée, sans être critique."""
    InterventionTask.objects.filter(sheet__vehicle=vehicle, catalog_task=oil_change, type='done').delete()
    target = vehicle.kilometer - oil_change.km_periodicity - 500
    entries = sorted(vehicle.mileage_entries.values_list('date', 'value'))
    day = max((d for d, v in entries if v <= target), default=today - timedelta(days=400))
    _validated_intervention(vehicle, author, day, [oil_change], km=max(target, _km_at(vehicle, day)))


def _scan(vehicle, day, result):
    """PV fictif en PDF : plaque, date et kilométrage du véhicule du jeu."""
    from io import BytesIO
    from xhtml2pdf import pisa
    html = (f"<h1>Procès-verbal de contrôle technique (FICTIF)</h1><p>Immatriculation : {vehicle.imat}</p>"
            f"<p>Date : {day:%d/%m/%Y}</p><p>Résultat : {result}</p><p>Document de démonstration.</p>")
    out = BytesIO()
    pisa.CreatePDF(html, dest=out)
    return ContentFile(out.getvalue(), name=f'pv-{vehicle.imat}-{day:%Y%m%d}.pdf')


def _technical_control(vehicle, author, rule, day, result, index, kind='periodic'):
    km = _km_at(vehicle, day)
    entry = MileageEntry.objects.create(vehicle=vehicle, value=km, date=day, source='technical_control', author=author)
    control = TechnicalControl.objects.create(
        vehicle=vehicle, created_by=author, kind=kind, date=day, result=result,
        expiry_date=compute_ct_expiry(kind, day, result, None, rule), expiry_date_source='computed',
        mileage=km, plate_read=vehicle.imat, center=CENTERS[index % len(CENTERS)],
        report_number=f'DEMO{day:%y%m%d}{vehicle.pk:03d}', scan=_scan(vehicle, day, result), mileage_entry=entry,
    )
    entry.source_id = control.pk
    entry.save(update_fields=['source_id'])
    TechnicalControl.objects.filter(pk=control.pk).update(created_at=_aware(day, 15), updated_at=_aware(day, 15))
    return control


def _technical_controls(vehicle, author, rule, today, index):
    """Deux CT favorables (l'actuel et le précédent), sauf pour les plaques des scénarios CT."""
    months = rule.periodicity_months
    if vehicle.imat == 'DT-044-WJ':
        _technical_control(vehicle, author, rule, add_months(DEMO_PV_DATE, -months), 'favorable', index)
        return
    if vehicle.imat == 'CD-234-EF':
        # Dernier jour valide = date + périodicité − 1 jour : J+10
        current = add_months(today + timedelta(days=11), -months)
    elif vehicle.imat == 'ST-012-UV':
        current = add_months(today, -months)  # dernier jour valide : J-1
    else:
        current = today - timedelta(days=60 + (index * 37) % 400)
    _technical_control(vehicle, author, rule, add_months(current, -months), 'favorable', index + 1)
    _technical_control(vehicle, author, rule, current, 'favorable', index)
    if vehicle.imat == 'KL-678-MN':
        control = _technical_control(vehicle, author, rule, today - timedelta(days=10), 'major_defects', index)
        defect = TechnicalControlDefect.objects.create(
            technical_control=control, severity='major', code='1.2.1.b.2',
            label='Efficacité du frein de service : déséquilibre important entre les roues avant.',
        )
        brake_pads = TaskCatalog.objects.get(name='Plaquettes de frein')
        TechnicalControlSignalement.objects.create(technical_control=control, defect=defect, catalog_task=brake_pads)


def _open_intervention(vehicle, author, catalog, today):
    sheet = InterventionSheet.objects.create(
        vehicle=vehicle, created_by=author, current_step=2, status='open',
        start_mileage=vehicle.kilometer, start_date=today - timedelta(days=1),
    )
    InterventionSheet.objects.filter(pk=sheet.pk).update(created_at=timezone.now() - timedelta(days=1))
    for name in ('Pneus', 'Plaquettes de frein'):
        InterventionTask.objects.create(sheet=sheet, type='planned', catalog_task=catalog[name], description='')


def _inspection(vehicle, author, day, levels, planned=()):
    """Contrôle validé : usures hautes, sauf celles de `levels` ; `planned` devient des signalements."""
    stamp = _aware(day, 11)
    km = _km_at(vehicle, day)
    sheet = InspectionSheet.objects.create(
        vehicle=vehicle, created_by=author, current_step=7, status='validated', start_mileage=km, start_date=day,
        validated_at=stamp, oil_ok=True, coolant_ok=True, washer_ok=True, lights_ok=True, road_test_done=True,
    )
    InspectionSheet.objects.filter(pk=sheet.pk).update(created_at=stamp, updated_at=stamp)
    for task in TaskCatalog.objects.filter(archived=False, measured_in_inspection=True):
        if vehicle.type in task.vehicle_types:
            InspectionWearMeasurement.objects.create(sheet=sheet, catalog_task=task, level=levels.get(task.name, 8))
    for task in planned:
        InspectionTask.objects.create(sheet=sheet, catalog_task=task, description='Usure irrégulière constatée.')
    MileageEntry.objects.create(vehicle=vehicle, value=km, date=day, source='inspection', source_id=sheet.pk,
                                author=author)


def _open_inspection(vehicle, author, hours_ago):
    started = timezone.now() - timedelta(hours=hours_ago)
    sheet = InspectionSheet.objects.create(
        vehicle=vehicle, created_by=author, current_step=2, status='open',
        start_mileage=vehicle.kilometer, start_date=timezone.localtime(started).date(),
    )
    InspectionSheet.objects.filter(pk=sheet.pk).update(created_at=started, updated_at=started)
