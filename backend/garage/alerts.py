import calendar
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from django.db.models import Count, Q


def get_config():
    from .models import MaintenanceConfig
    config = MaintenanceConfig.objects.first()
    if config is None:
        config = MaintenanceConfig.objects.create()
    return config



# ── Entretien par tâche (story 2.10) ─────────────────────────────────────────

TASK_STATUS_CHOICES = [
    ('overdue', 'En retard'),
    ('to_plan', 'À prévoir'),
    ('up_to_date', 'À jour'),
    ('not_recorded', 'Jamais enregistrée'),
]
# Origine d'un élément « à prévoir » : échéance proche, signalement ouvert, pièce d'usure posée au
# seuil d'alerte (D4) ou niveau mesuré en contrôle au seuil d'alerte (E7). Aucune autre source tant
# que la prédiction n'existe pas.
PLANNING_SOURCE_CHOICES = [
    ('echeance', 'Échéance'),
    ('signalement', 'Signalement'),
    ('usure', 'Usure'),
    ('mesure', 'Mesure'),
]
SHEET_KIND_CHOICES = [
    ('intervention', "Fiche d'intervention"),
    ('inspection', 'Fiche de contrôle'),
    ('technical_control', 'Contrôle technique'),
]
# À date égale, la fiche validée le plus tard est la plus récente (story 5.7). Si l'une des deux n'a pas d'heure
# (donnée ancienne), repli sur ce rang : le CT, puis le contrôle, puis l'intervention (on constate avant de réparer,
# story 4.2 D9). Les ids des trois tables ne se comparent jamais : le genre départage avant l'id.
KIND_RANK = {'technical_control': 0, 'inspection': 1, 'intervention': 2}
AXIS_CHOICES = [
    ('km', 'Kilométrage'),
    ('months', 'Durée'),
]


@dataclass(frozen=True)
class CatalogTask:
    """Copie de TaskCatalog."""
    id: int
    name: str
    vehicle_types: list
    km_periodicity: int | None
    month_periodicity: int | None
    soon_km: int | None
    soon_months: int | None
    is_critical: bool
    is_wear_task: bool
    icon: str = 'tool'


@dataclass(frozen=True)
class TaskOccurrence:
    """Une InterventionTask (ou InspectionTask « à prévoir ») d'une fiche VALIDÉE avec start_date non nulle."""
    task_id: int
    sheet_id: int
    vehicle_id: int
    type: str  # 'done' | 'planned'
    catalog_task_id: int | None
    name: str  # nom du catalogue pour une tâche du catalogue, nom saisi pour une tâche libre
    description: str
    wear_level: int | None
    sheet_start_date: date
    sheet_start_mileage: int | None
    catalog_icon: str | None = None  # icône de la tâche du catalogue, None pour une tâche libre
    photo_urls: tuple = ()  # chemins des photos (GaragePhoto.image.url), chargés pour les tâches « à prévoir »
    dismissed: bool = False  # signalement écarté (dismissed_at renseigné) : n'est plus ouvert
    sheet_kind: str = 'intervention'  # 'intervention' | 'inspection' | 'technical_control' (signalement d'une défaillance de CT)
    author_display: str = ''  # auteur de la fiche de contrôle (les fiches d'intervention : voir SheetSummary)
    sheet_validated_at: datetime | None = None  # heure de validation de la fiche (CT : sa saisie) ; None : donnée ancienne


@dataclass(frozen=True)
class WearMeasurement:
    """Niveau d'usure mesuré (sur 10) pendant une fiche de contrôle VALIDÉE avec start_date non nulle."""
    catalog_task_id: int
    sheet_id: int
    vehicle_id: int
    level: int
    sheet_start_date: date
    sheet_start_mileage: int | None
    sheet_validated_at: datetime | None = None
    sheet_kind: str = 'inspection'  # toujours une fiche de contrôle : permet de comparer avec une occurrence


@dataclass(frozen=True)
class SheetSummary:
    """Toute fiche du véhicule (ouverte ou validée)."""
    id: int
    vehicle_id: int
    status: str
    start_date: date | None
    end_date: date | None
    start_mileage: int | None
    created_by_display: str
    done_count: int
    planned_count: int
    created_at: datetime


def add_months(d: date, months: int) -> date:
    """Ajoute (ou retire, si négatif) des mois en ramenant le jour au dernier jour du mois si besoin."""
    year, month_index = divmod(d.year * 12 + d.month - 1 + months, 12)
    month = month_index + 1
    return date(year, month, min(d.day, calendar.monthrange(year, month)[1]))


def get_task_lifespan(vehicle, task, last_done) -> dict:
    """Durée de vie d'une tâche sur chaque axe ({'km': …, 'months': …}, None si l'axe n'existe pas).

    Seul endroit du calcul qui lit les périodicités du catalogue. `vehicle` et `last_done` sont
    inutilisés aujourd'hui : ils sont réservés à la prédiction (PRD Q6). Une périodicité à 0 est
    traitée comme absente.
    """
    return {'km': task.km_periodicity or None, 'months': task.month_periodicity or None}


def load_maintenance_data(vehicles) -> dict:
    """Charge en un nombre constant de requêtes les données nécessaires au calcul pur."""
    from .models import (
        TaskCatalog, InterventionTask, InterventionSheet, GaragePhoto, InspectionTask, InspectionWearMeasurement,
        TechnicalControlSignalement,
    )

    vehicle_ids = [vehicle.id for vehicle in vehicles]

    catalog = [
        CatalogTask(
            id=task.id, name=task.name, vehicle_types=list(task.vehicle_types or []),
            km_periodicity=task.km_periodicity, month_periodicity=task.month_periodicity,
            soon_km=task.soon_km, soon_months=task.soon_months,
            is_critical=task.is_critical, is_wear_task=task.is_wear_task, icon=task.icon,
        )
        for task in TaskCatalog.objects.filter(archived=False)
    ]

    occurrences_by_vehicle = {vehicle_id: [] for vehicle_id in vehicle_ids}
    tasks = (
        InterventionTask.objects
        .filter(sheet__vehicle_id__in=vehicle_ids, sheet__status='validated', sheet__start_date__isnull=False)
        .select_related('sheet', 'catalog_task')
    )
    tasks = list(tasks)

    inspection_tasks = list(
        InspectionTask.objects
        .filter(sheet__vehicle_id__in=vehicle_ids, sheet__status='validated', sheet__start_date__isnull=False)
        .select_related('sheet__created_by', 'catalog_task')
    )

    # Photos des signalements des deux genres de fiche, en une requête (jointure sur le content type
    # plutôt que get_for_model, pour ne pas dépendre du cache de ContentType)
    photo_urls = {}
    planned_ids = {
        'interventiontask': {task.id for task in tasks if task.type == 'planned'},
        'inspectiontask': {task.id for task in inspection_tasks},
    }
    photos = GaragePhoto.objects.filter(
        Q(content_type__model='interventiontask', object_id__in=planned_ids['interventiontask'])
        | Q(content_type__model='inspectiontask', object_id__in=planned_ids['inspectiontask']),
        content_type__app_label='garage',
    ).select_related('content_type').order_by('id')
    for photo in photos:
        photo_urls.setdefault((photo.content_type.model, photo.object_id), []).append(photo.image.url)

    for task in tasks:
        occurrences_by_vehicle[task.sheet.vehicle_id].append(TaskOccurrence(
            task_id=task.id, sheet_id=task.sheet_id, vehicle_id=task.sheet.vehicle_id, type=task.type,
            catalog_task_id=task.catalog_task_id,
            name=task.catalog_task.name if task.catalog_task else task.name,
            description=task.description, wear_level=task.wear_level,
            sheet_start_date=task.sheet.start_date, sheet_start_mileage=task.sheet.start_mileage,
            catalog_icon=task.catalog_task.icon if task.catalog_task else None,
            photo_urls=tuple(photo_urls.get(('interventiontask', task.id), ())),
            dismissed=task.dismissed_at is not None, sheet_validated_at=task.sheet.validated_at,
        ))
    for task in inspection_tasks:
        occurrences_by_vehicle[task.sheet.vehicle_id].append(TaskOccurrence(
            task_id=task.id, sheet_id=task.sheet_id, vehicle_id=task.sheet.vehicle_id, type='planned',
            catalog_task_id=task.catalog_task_id,
            name=task.catalog_task.name if task.catalog_task else task.name,
            description=task.description, wear_level=None,
            sheet_start_date=task.sheet.start_date, sheet_start_mileage=task.sheet.start_mileage,
            catalog_icon=task.catalog_task.icon if task.catalog_task else None,
            photo_urls=tuple(photo_urls.get(('inspectiontask', task.id), ())),
            dismissed=task.dismissed_at is not None, sheet_kind='inspection',
            author_display=f"{task.sheet.created_by.first_name} {task.sheet.created_by.last_name}".strip(),
            sheet_validated_at=task.sheet.validated_at,
        ))

    # Signalements de CT (story 4.2) : sheet_id = id du CT, task_id = id du signalement (plusieurs par défaillance)
    ct_signalements = (
        TechnicalControlSignalement.objects
        .filter(technical_control__vehicle_id__in=vehicle_ids)
        .select_related('defect', 'technical_control__created_by', 'catalog_task')
    )
    for signalement in ct_signalements:
        defect = signalement.defect  # None : défaillance supprimée, signalement écarté gardé comme trace
        control = signalement.technical_control
        severity = '' if defect is None else (
            'Défaillance ' + defect.get_severity_display().lower() + (f' ({defect.code})' if defect.code else '')
        )
        task = signalement.catalog_task
        occurrences_by_vehicle[control.vehicle_id].append(TaskOccurrence(
            task_id=signalement.id, sheet_id=control.id, vehicle_id=control.vehicle_id, type='planned',
            catalog_task_id=signalement.catalog_task_id,
            name=task.name if task else signalement.name,
            description=f'{defect.label} — {severity}' if defect is not None else '',
            wear_level=None, sheet_start_date=control.date, sheet_start_mileage=control.mileage,
            catalog_icon=task.icon if task else None,
            dismissed=signalement.dismissed_at is not None, sheet_kind='technical_control',
            author_display=f"{control.created_by.first_name} {control.created_by.last_name}".strip(),
            sheet_validated_at=control.created_at,  # un CT n'a pas de validation : l'heure de sa saisie
        ))

    measurements_by_vehicle = {vehicle_id: [] for vehicle_id in vehicle_ids}
    measurements = (
        InspectionWearMeasurement.objects
        .filter(sheet__vehicle_id__in=vehicle_ids, sheet__status='validated', sheet__start_date__isnull=False)
        .select_related('sheet')
    )
    for measurement in measurements:
        measurements_by_vehicle[measurement.sheet.vehicle_id].append(WearMeasurement(
            catalog_task_id=measurement.catalog_task_id, sheet_id=measurement.sheet_id,
            vehicle_id=measurement.sheet.vehicle_id, level=measurement.level,
            sheet_start_date=measurement.sheet.start_date, sheet_start_mileage=measurement.sheet.start_mileage,
            sheet_validated_at=measurement.sheet.validated_at,
        ))

    sheets_by_vehicle = {vehicle_id: [] for vehicle_id in vehicle_ids}
    sheets = (
        InterventionSheet.objects
        .filter(vehicle_id__in=vehicle_ids)
        .select_related('created_by')
        .annotate(
            done_count=Count('tasks', filter=Q(tasks__type='done')),
            planned_count=Count('tasks', filter=Q(tasks__type='planned')),
        )
    )
    for sheet in sheets:
        sheets_by_vehicle[sheet.vehicle_id].append(SheetSummary(
            id=sheet.id, vehicle_id=sheet.vehicle_id, status=sheet.status,
            start_date=sheet.start_date, end_date=sheet.end_date, start_mileage=sheet.start_mileage,
            created_by_display=f"{sheet.created_by.first_name} {sheet.created_by.last_name}".strip(),
            done_count=sheet.done_count, planned_count=sheet.planned_count, created_at=sheet.created_at,
        ))

    return {
        'catalog': catalog,
        'occurrences_by_vehicle': occurrences_by_vehicle,
        'sheets_by_vehicle': sheets_by_vehicle,
        'measurements_by_vehicle': measurements_by_vehicle,
    }


def _sheet_key(item):
    """Clé de tri chronologique de la fiche d'une occurrence ou d'une mesure : (date, heure de validation, genre, id).

    Une fiche sans heure passe avant une fiche avec heure du même jour. Ce cas mixte ne vient que de données
    anciennes (la migration 0031 remplit les interventions validées, les CT prennent created_at) ; quand deux
    fiches précises sont comparées, _is_later applique la règle exacte.
    """
    validated_at = item.sheet_validated_at
    return (item.sheet_start_date, validated_at is not None, validated_at or datetime.min,
            KIND_RANK[item.sheet_kind], item.sheet_id)


def _is_later(a, b):
    """La fiche de `a` est-elle strictement postérieure à celle de `b` ?

    La date de la fiche décide (une fiche peut être saisie après coup). À date égale, l'heure de validation ;
    si l'une des deux n'en a pas, le rang du genre (KIND_RANK) puis l'id.
    """
    if a.sheet_start_date != b.sheet_start_date:
        return a.sheet_start_date > b.sheet_start_date
    if a.sheet_validated_at is not None and b.sheet_validated_at is not None \
            and a.sheet_validated_at != b.sheet_validated_at:
        return a.sheet_validated_at > b.sheet_validated_at
    return (KIND_RANK[a.sheet_kind], a.sheet_id) > (KIND_RANK[b.sheet_kind], b.sheet_id)


def _occurrence_key(occurrence):
    """Ordre chronologique d'une occurrence : clé de sa fiche, puis id de la tâche."""
    return _sheet_key(occurrence), occurrence.task_id


def _tracked_tasks(data, vehicle):
    """Tâches suivies du catalogue applicables au véhicule : [(tâche, dernière réalisation, durée de vie)].

    Une tâche est suivie si elle a une périodicité, ou si c'est une tâche d'usure (sa ligne existe
    alors même sans périodicité : son statut vient de la dernière pose et de la dernière mesure).
    """
    occurrences = data['occurrences_by_vehicle'].get(vehicle.id, [])
    result = []
    for task in data['catalog']:
        if vehicle.type not in task.vehicle_types:
            continue
        done = [o for o in occurrences if o.type == 'done' and o.catalog_task_id == task.id]
        last_done = max(done, key=_occurrence_key) if done else None
        lifespan = get_task_lifespan(vehicle, task, last_done)
        if lifespan['km'] or lifespan['months'] or task.is_wear_task:
            result.append((task, last_done, lifespan))
    return result


def compute_open_signalements(data, vehicle) -> dict:
    """Signalements (tâches « à prévoir » des fiches validées) encore ouverts.

    Un signalement sur une tâche du catalogue est clos par une réalisation (done) du même
    catalog_task dans la même fiche, ou dans une fiche validée postérieure (_is_later : date, puis heure de validation,
    puis genre de fiche et id) : les ids des fiches d'intervention et de contrôle ne se comparent jamais.
    Un signalement libre n'est jamais clos par une réalisation (FR-4.9).

    Renvoie {'by_task': {catalog_task_id: [...]}, 'standalone': [...]} : les signalements
    rattachés à une ligne cyclique, et les autres (tâche libre, non cyclique, archivée ou non
    applicable).
    """
    occurrences = data['occurrences_by_vehicle'].get(vehicle.id, [])
    done_by_catalog = {}
    for occurrence in occurrences:
        if occurrence.type == 'done' and occurrence.catalog_task_id is not None:
            done_by_catalog.setdefault(occurrence.catalog_task_id, []).append(occurrence)
    cyclic_ids = {task.id for task, _, _ in _tracked_tasks(data, vehicle)}

    by_task, standalone = {}, []
    for planned in sorted((o for o in occurrences if o.type == 'planned'), key=_occurrence_key):
        if planned.dismissed:
            continue
        if planned.catalog_task_id is not None:
            closed = any(
                (done.sheet_kind, done.sheet_id) == (planned.sheet_kind, planned.sheet_id)
                or _is_later(done, planned)
                for done in done_by_catalog.get(planned.catalog_task_id, [])
            )
            if closed:
                continue
        signalement = {
            'task_id': planned.task_id, 'sheet_id': planned.sheet_id, 'sheet_kind': planned.sheet_kind, 'sheet_date': planned.sheet_start_date,
            'catalog_task_id': planned.catalog_task_id, 'name': planned.name, 'description': planned.description,
            'source': 'signalement', 'photos': list(planned.photo_urls), 'author_display': planned.author_display,
        }
        if planned.catalog_task_id in cyclic_ids:
            by_task.setdefault(planned.catalog_task_id, []).append(signalement)
        else:
            standalone.append(signalement)
    return {'by_task': by_task, 'standalone': standalone}


def compute_task_statuses(data, vehicle, today, config, signalements=None) -> list:
    """Une ligne par tâche suivie applicable au véhicule, triée par nom.

    Une tâche d'usure dont la pièce a été posée à `config.wear_alert_threshold` ou moins passe
    « à prévoir » (D4). Une mesure de contrôle validée plus récente que la dernière pose (strictement, selon
    _is_later : le même jour, celle validée le plus tard), ou sans aucune pose, prévaut sur la pose (E7) : ≤ seuil critique → en retard, ≤ seuil d'alerte →
    « à prévoir » (source `mesure`). Elle n'efface pas un dépassement d'échéance km/mois.
    `signalements` est le résultat de compute_open_signalements (recalculé s'il n'est pas fourni).
    """
    if signalements is None:
        signalements = compute_open_signalements(data, vehicle)

    measurements = data.get('measurements_by_vehicle', {}).get(vehicle.id, [])
    rows = []
    for task, last_done, lifespan in _tracked_tasks(data, vehicle):
        task_measurements = [m for m in measurements if m.catalog_task_id == task.id]
        last_measurement = (
            max(task_measurements, key=_sheet_key) if task_measurements else None
        )
        measure_prevails = last_measurement is not None and (
            last_done is None or _is_later(last_measurement, last_done)
        )
        attached = signalements['by_task'].get(task.id, [])
        km_axis = months_axis = last_realization = None
        status, source = 'not_recorded', None
        overdue = to_plan = False

        if last_done is not None:
            last_realization = {
                'sheet_id': last_done.sheet_id, 'task_id': last_done.task_id,
                'date': last_done.sheet_start_date, 'km': last_done.sheet_start_mileage,
                'wear_level': last_done.wear_level,
            }

            if lifespan['km']:
                due_km = last_done.sheet_start_mileage + lifespan['km']
                remaining_km = due_km - vehicle.kilometer
                soon_km = task.soon_km or None
                km_axis = {
                    'lifespan': lifespan['km'], 'due': due_km, 'remaining': remaining_km,
                    'progress': round((vehicle.kilometer - last_done.sheet_start_mileage) / lifespan['km'], 2),
                    'soon': soon_km,
                }
                overdue |= remaining_km <= 0
                to_plan |= soon_km is not None and remaining_km <= soon_km

            if lifespan['months']:
                last_date = last_done.sheet_start_date
                due_date = add_months(last_date, lifespan['months'])
                soon_months = task.soon_months or None
                months_axis = {
                    'lifespan': lifespan['months'], 'due': due_date, 'remaining_days': (due_date - today).days,
                    'progress': round((today - last_date).days / (due_date - last_date).days, 2),
                    'soon': soon_months,
                }
                overdue |= today >= due_date
                to_plan |= soon_months is not None and today >= add_months(due_date, -soon_months)

        # FR-8.6 (story 4.3) : TOUTE mesure critique postérieure à la dernière pose compte, même si une mesure plus
        # haute a suivi ; seule une nouvelle pose la lève. L'alerte (« à prévoir ») suit la dernière mesure.
        critical_measures = sorted(
            (m for m in task_measurements
             if (last_done is None or _is_later(m, last_done))
             and m.level <= config.wear_critical_threshold),
            key=_sheet_key,
        )
        measure_critical = bool(critical_measures)
        measure_alert = measure_prevails and last_measurement.level <= config.wear_alert_threshold

        if overdue or measure_critical:
            status = 'overdue'
        elif to_plan:
            status, source = 'to_plan', 'echeance'
        elif measure_alert:
            status, source = 'to_plan', 'mesure'
        elif (
            not measure_prevails and last_done is not None
            and task.is_wear_task and last_done.wear_level is not None
            and last_done.wear_level <= config.wear_alert_threshold
        ):
            status, source = 'to_plan', 'usure'
        elif last_done is not None or measure_prevails:
            status = 'up_to_date'

        if status in ('up_to_date', 'not_recorded') and attached:
            status, source = 'to_plan', 'signalement'

        axes = [(name, axis['progress']) for name, axis in (('km', km_axis), ('months', months_axis)) if axis]
        main_axis = max(axes, key=lambda axis: axis[1])[0] if axes else None

        rows.append({
            'catalog_task_id': task.id, 'name': task.name, 'icon': task.icon,
            'is_critical': task.is_critical, 'is_wear_task': task.is_wear_task,
            'periodicity': {'km': lifespan['km'], 'months': lifespan['months']},
            'status': status, 'source': source, 'last_realization': last_realization,
            'km': km_axis, 'months': months_axis, 'main_axis': main_axis,
            'signalements': attached,
            'measure_prevails': measure_prevails,
            'last_measurement': {
                'sheet_id': last_measurement.sheet_id, 'date': last_measurement.sheet_start_date,
                'km': last_measurement.sheet_start_mileage, 'level': last_measurement.level,
            } if last_measurement else None,
            # Usage interne (conditions bloquantes, story 4.3) : non exposé par le serializer de la synthèse
            'due_overdue': overdue,
            'measure_critical': measure_critical,
            # La plus récente : une aggravation (nouvelle mesure critique) donne une nouvelle clé, donc rebloque
            'critical_measurement': {
                'sheet_id': critical_measures[-1].sheet_id, 'date': critical_measures[-1].sheet_start_date,
                'level': critical_measures[-1].level,
            } if critical_measures else None,
            'last_done_task_id': last_done.task_id if last_done else None,
        })
    return sorted(rows, key=lambda row: row['name'])


def _normalize_name(name):
    return " ".join(name.split()).casefold()


def compute_other_work(data, vehicle) -> list:
    """Dernière occurrence réalisée de chaque tâche sans ligne cyclique, triée par date décroissante.

    Les tâches libres sont regroupées par nom normalisé (espaces et casse).
    """
    cyclic_ids = {task.id for task, _, _ in _tracked_tasks(data, vehicle)}
    latest = {}
    for occurrence in data['occurrences_by_vehicle'].get(vehicle.id, []):
        if occurrence.type != 'done' or occurrence.catalog_task_id in cyclic_ids:
            continue
        if occurrence.catalog_task_id is not None:
            key = f"cat:{occurrence.catalog_task_id}"
        else:
            key = f"free:{_normalize_name(occurrence.name)}"
        if key not in latest or _occurrence_key(occurrence) > _occurrence_key(latest[key]):
            latest[key] = occurrence

    items = sorted(latest.items(), key=lambda item: _occurrence_key(item[1]), reverse=True)
    return [
        {
            'key': key, 'catalog_task_id': occurrence.catalog_task_id, 'name': occurrence.name,
            'icon': occurrence.catalog_icon,
            'sheet_id': occurrence.sheet_id, 'task_id': occurrence.task_id,
            'date': occurrence.sheet_start_date, 'km': occurrence.sheet_start_mileage,
            'wear_level': occurrence.wear_level,
        }
        for key, occurrence in items
    ]


def compute_maintenance_summary(data, vehicle, today, config) -> dict:
    """Synthèse complète de l'entretien d'un véhicule (réponse de GET /api/garage/maintenance/{id}/)."""
    signalements = compute_open_signalements(data, vehicle)
    tasks = compute_task_statuses(data, vehicle, today, config, signalements)
    other_work = compute_other_work(data, vehicle)
    sheets = sorted(
        data['sheets_by_vehicle'].get(vehicle.id, []),
        key=lambda sheet: (sheet.start_date or sheet.created_at.date(), sheet.id),
        reverse=True,
    )

    def count(status):
        return sum(1 for row in tasks if row['status'] == status)

    return {
        'vehicle_id': vehicle.id,
        'current_km': vehicle.kilometer,
        'today': today,
        'tasks': tasks,
        'signalements': signalements['standalone'],
        'other_work': other_work,
        'sheets': [
            {
                'id': sheet.id, 'status': sheet.status, 'start_date': sheet.start_date, 'end_date': sheet.end_date,
                'start_mileage': sheet.start_mileage, 'created_by_display': sheet.created_by_display,
                'done_count': sheet.done_count, 'planned_count': sheet.planned_count,
            }
            for sheet in sheets
        ],
        'counts': {
            'overdue': count('overdue'),
            'to_plan': count('to_plan') + len(signalements['standalone']),
            'up_to_date': count('up_to_date'),
            'not_recorded': count('not_recorded'),
            'other_work': len(other_work),
            'sheets': len(sheets),
        },
    }


def is_signalement_open(vehicle, kind, task_id) -> bool:
    """Vrai si le signalement `task_id` du genre de fiche `kind` est encore ouvert (ni clos ni écarté)."""
    data = load_maintenance_data([vehicle])
    signalements = compute_open_signalements(data, vehicle)
    open_ones = [s for sigs in signalements['by_task'].values() for s in sigs] + signalements['standalone']
    return any(s['sheet_kind'] == kind and s['task_id'] == task_id for s in open_ones)


# ── Contrôle technique (story 4.1) ───────────────────────────────────────────
# Cadre légal (service-public.gouv.fr F33354, F37538) : la date limite de validité est le dernier jour valide,
# soit la veille de l'anniversaire (CT favorable du 14/05/2025 → 13/05/2027). Fonctions réutilisées par la 4.3.

CT_STATUS_CHOICES = [
    ('valid', 'Valide'),
    ('expiring_soon', 'Expire bientôt'),
    ('counter_visit_pending', 'Contre-visite en attente'),
    ('immobilized', 'Immobilisé'),
    ('not_required', 'Non requis'),
]
CT_IMMOBILIZED_REASON_CHOICES = [
    ('expired', 'CT expiré'),
    ('critical_defects', 'Défaillances critiques'),
    ('counter_visit_overdue', 'Contre-visite non faite'),
]
CT_COUNTER_VISIT_MONTHS = 2


def _last_valid_day(start: date, months: int) -> date:
    return add_months(start, months) - timedelta(days=1)


def get_ct_rule(vehicle_type, rules):
    """Règle de CT du type de véhicule parmi `rules`, ou None."""
    return next((rule for rule in rules if rule.vehicle_type == vehicle_type), None)


def compute_ct_expiry(kind, control_date, result, original_date, rule):
    """Date limite de validité calculée d'un contrôle (D4), ou None si elle ne se calcule pas.

    La date de base est celle du CT d'origine pour une contre-visite : une contre-visite favorable est valable
    à partir du CT défavorable d'origine, et une contre-visite défavorable ne repousse pas le délai de 2 mois.
    """
    if control_date is None or result is None:
        return None
    base = original_date if kind == 'counter_visit' and original_date else control_date
    if result == 'favorable':
        if rule is None or not rule.required or not rule.periodicity_months:
            return None
        return _last_valid_day(base, rule.periodicity_months)
    if result == 'major_defects':
        return _last_valid_day(base, CT_COUNTER_VISIT_MONTHS)
    return control_date


def get_reference_technical_control(controls):
    """CT de référence (D1) : le plus récent par (date, id), CT périodique ou contre-visite confondus."""
    return max(controls, key=lambda control: (control.date, control.id), default=None)


def counter_visit_deadline_from(original_date):
    """Dernier jour pour faire la contre-visite d'un CT défavorable du `original_date` (délai légal de 2 mois)."""
    return _last_valid_day(original_date, CT_COUNTER_VISIT_MONTHS)


def _counter_visit_deadline(control):
    """Dernier jour pour faire la contre-visite d'un contrôle défavorable (None si favorable).

    Toujours le délai légal : une date de validité saisie à la main ne le repousse jamais.
    """
    if control.result == 'favorable':
        return None
    base = control.original.date if control.kind == 'counter_visit' and control.original else control.date
    return counter_visit_deadline_from(base)


def effective_ct_expiry(control, rule):
    """Date limite de validité en vigueur : recalculée avec la règle actuelle si elle était calculée,
    gardée telle que lue sur le PV sinon (une périodicité changée dans l'admin s'applique ainsi aux CT existants).
    """
    if control.expiry_date_source == 'read':
        return control.expiry_date
    return compute_ct_expiry(
        control.kind, control.date, control.result,
        control.original.date if control.original_id else None, rule,
    )


def technical_control_status(control, rule, today, config):
    """(statut, raison d'immobilisation) du véhicule d'après son CT de référence `control` (D2).

    `not_required` prime dès que la règle du type manque ou dit « non requis ». (None, None) : aucun CT.
    """
    if rule is None or not rule.required:
        return 'not_required', None
    if control is None:
        return None, None
    if control.result == 'favorable':
        expiry = effective_ct_expiry(control, rule)
        if expiry is None:
            return 'valid', None
        if today > expiry:
            return 'immobilized', 'expired'
        if expiry <= today + timedelta(days=config.ct_alert_days):
            return 'expiring_soon', None
        return 'valid', None
    if today > _counter_visit_deadline(control):
        return 'immobilized', 'counter_visit_overdue'
    if control.result == 'critical_defects' and today > control.date:
        return 'immobilized', 'critical_defects'
    return 'counter_visit_pending', None


def technical_control_summary(controls, rule, today, config):
    """Statut du CT d'un véhicule, exposé dans `technical_control` du véhicule (None : aucun CT, CT requis)."""
    reference = get_reference_technical_control(controls)
    status, reason = technical_control_status(reference, rule, today, config)
    if status is None:
        return None
    if reference is None:
        return {
            'id': None, 'date': None, 'kind': None, 'result': None, 'expiry_date': None,
            'status': status, 'immobilized_reason': None, 'counter_visit_deadline': None,
            'original_date': None, 'expiry_date_read': False,
        }
    return {
        'id': reference.id, 'date': reference.date, 'kind': reference.kind, 'result': reference.result,
        'expiry_date': effective_ct_expiry(reference, rule), 'status': status, 'immobilized_reason': reason,
        'counter_visit_deadline': _counter_visit_deadline(reference),
        'original_date': reference.original.date if reference.original_id else None,
        'expiry_date_read': reference.result == 'favorable' and reference.expiry_date_source == 'read',
    }



# ── Conditions bloquantes et alertes (story 4.3) ─────────────────────────────
# Calculées, jamais stockées (architecture, pattern 4). Chaque condition a une clé stable, que le MaintenanceOverride
# d'une action garde comme trace. Vérification dans les vues, jamais dans un signal.

ALERT_LEVEL_CHOICES = [
    ('blocking', 'Bloquant'),
    ('imminent', 'Imminent'),
    ('ongoing', 'En cours'),
    ('none', 'Aucune'),
]
# Niveaux affichés par le tableau de bord (story 5.1) : un véhicule « none » n'y figure pas. `to_plan` (story 5.2) : un
# véhicule en maintenance sans alerte mais avec des « à prévoir » ; propre au tableau de bord, jamais dans ALERT_LEVEL_CHOICES.
DASHBOARD_ALERT_LEVEL_CHOICES = [choice for choice in ALERT_LEVEL_CHOICES if choice[0] != 'none'] + [('to_plan', 'À prévoir')]
# Action à faire des déclencheurs non bloquants (story 5.2) ; celle d'un bloquant vient de sa condition
TRIGGER_ACTIONS = {
    'ct_expiring_soon': "Prendre rendez-vous au centre de contrôle.",
    'ct_counter_visit_pending': "Réparer les défaillances puis faire la contre-visite.",
    'wear_alert': "Prévoir le remplacement à la prochaine intervention.",
    'task_overdue': "Réaliser la tâche et valider l'intervention.",
    'open_sheet_stale': "Finir et valider la fiche, ou l'abandonner.",
    'open_sheet': "Reprendre la fiche depuis la fiche véhicule.",
}
MILEAGE_RATE_DAYS = 90  # relevés pris pour la moyenne km/jour de l'échéance comparable (story 5.2)
OVERRIDE_CONTEXT_SET_AVAILABLE = 'set_available'
OVERRIDE_CONTEXT_CONTRACT = 'contract_create'
KM_REFERENCE_SOURCES = ('contract', 'migration')  # dernier kilométrage connu à l'activation du module
# Un outrepassement est envoyé avec l'action qu'il débloque (override_reason) et ne sert qu'à elle (décision de Simon du
# 2026-12-12) : rien ne reste couvert ensuite.


def _d(value):
    """Date au format JJ/MM/AAAA."""
    return value.strftime('%d/%m/%Y') if value else ''


def _km(value):
    return f"{value:,}".replace(',', '\u202f') + ' km'


def _overdue_label(row, today):
    """Écart d'une tâche en retard (story 5.1) : « dépassée de 1 200 km », « échue depuis le 03/10/2026 », ou les deux.
    Au moins un axe est dépassé quand la ligne est en retard par échéance ; sinon (sécurité) « en retard »."""
    parts = []
    km_axis = row.get('km')
    if km_axis and km_axis['remaining'] <= 0:
        parts.append(f"à son échéance de {_km(km_axis['due'])}" if km_axis['remaining'] == 0
                     else f"dépassée de {_km(-km_axis['remaining'])}")
    months_axis = row.get('months')
    if months_axis and months_axis['due'] <= today:
        parts.append("échue aujourd'hui" if months_axis['due'] == today else f"échue depuis le {_d(months_axis['due'])}")
    return ', '.join(parts) or 'en retard'


def _condition(key, code, label, action, overridable=True):
    return {'key': key, 'code': code, 'label': label, 'action': action, 'overridable': overridable}


def load_alert_data(vehicles) -> dict:
    """Données des conditions et alertes, en un nombre constant de requêtes pour N véhicules.

    Ajoute à load_maintenance_data : les CT (avec leur CT d'origine) et les règles de CT, et les relevés de référence
    de la règle des 8 000 km (sources `contract`, `migration`, `creation` et leurs corrections).
    """
    from .models import MileageEntry, TechnicalControl, TechnicalControlRule

    vehicles = list(vehicles)
    data = load_maintenance_data(vehicles)
    ids = [vehicle.id for vehicle in vehicles]

    controls_by_vehicle = {vehicle_id: [] for vehicle_id in ids}
    for control in TechnicalControl.objects.filter(vehicle_id__in=ids).select_related('original'):
        controls_by_vehicle[control.vehicle_id].append(control)

    # Relevés de référence et leurs corrections (une correction a la source `correction` et pointe vers le relevé)
    entries = list(
        MileageEntry.objects.filter(vehicle_id__in=ids)
        .filter(Q(source__in=(*KM_REFERENCE_SOURCES, 'creation')) | Q(source='correction'))
        .values('id', 'vehicle_id', 'source', 'value', 'date', 'corrects_id', 'is_corrected')
    )
    corrected_by = {entry['corrects_id']: entry for entry in entries if entry['corrects_id']}
    references = {vehicle_id: [] for vehicle_id in ids}
    for entry in entries:
        if entry['source'] == 'correction':
            continue
        current = entry
        while current['is_corrected'] and current['id'] in corrected_by:  # valeur en vigueur après corrections
            current = corrected_by[current['id']]
        references[entry['vehicle_id']].append({**entry, 'value': current['value']})

    data['controls_by_vehicle'] = controls_by_vehicle
    data['ct_rules'] = list(TechnicalControlRule.objects.all())
    data['km_references_by_vehicle'] = references
    return data


def _km_reference(data, vehicle):
    """(clé, kilométrage) de référence des 8 000 km : dernière intervention validée, sinon dernier relevé `contract` ou
    `migration`, sinon relevé `creation`. Une fiche de contrôle ne remet jamais le compteur à zéro. None : aucune."""
    # Une fiche validée sans aucune tâche réalisée (signalements seuls) n'est pas une intervention d'entretien
    validated = [
        sheet for sheet in data['sheets_by_vehicle'].get(vehicle.id, [])
        if sheet.status == 'validated' and sheet.start_date is not None and sheet.start_mileage is not None
        and sheet.done_count > 0
    ]
    if validated:
        last = max(validated, key=lambda sheet: (sheet.start_date, sheet.id))
        return f'sheet-{last.id}', last.start_mileage, f"la dernière intervention (fiche du {_d(last.start_date)})"
    references = data.get('km_references_by_vehicle', {}).get(vehicle.id, [])
    for sources, description in ((KM_REFERENCE_SOURCES, "le dernier relevé connu avant le module garage"),
                                 (('creation',), "la création du véhicule")):
        candidates = [entry for entry in references if entry['source'] in sources]
        if candidates:
            last = max(candidates, key=lambda entry: (entry['date'], entry['id']))
            return f"entry-{last['id']}", last['value'], description
    return None


def _ct_context(data, vehicle, today, config):
    """(CT de référence, règle, statut, raison) ; statut None : aucun CT ou CT non requis (jamais une condition)."""
    controls = data.get('controls_by_vehicle', {}).get(vehicle.id, [])
    rule = get_ct_rule(vehicle.type, data.get('ct_rules', []))
    reference = get_reference_technical_control(controls)
    status, reason = technical_control_status(reference, rule, today, config)
    if status in (None, 'not_required'):
        return None, rule, None, None
    return reference, rule, status, reason


def compute_blocking_conditions(data, vehicle, today, config, rows=None) -> list:
    """Conditions bloquantes actives du véhicule (fonction pure sur les données de load_alert_data)."""
    conditions = []

    # Contrôle technique
    reference, rule, ct_status, reason = _ct_context(data, vehicle, today, config)
    if ct_status == 'immobilized':
        labels = {
            'expired': f"CT expiré le {_d(effective_ct_expiry(reference, rule))}",
            'critical_defects': f"CT défavorable pour défaillances critiques le {_d(reference.date)}",
            'counter_visit_overdue': f"Contre-visite non faite dans les 2 mois (limite le {_d(_counter_visit_deadline(reference))})",
        }
        actions = {
            'expired': "Faire passer un nouveau contrôle technique.",
            'critical_defects': "Réparer puis faire la contre-visite.",
            'counter_visit_overdue': "Faire passer un nouveau contrôle technique complet.",
        }
        conditions.append(_condition(
            f'ct_immobilized:{reference.id}', 'ct_immobilized',
            f"{labels[reason]} : véhicule légalement immobilisé.", actions[reason], overridable=False,
        ))
    # R le jour du contrôle : toujours bloquant (le réglage ne porte que sur les défaillances majeures, S)
    elif ct_status == 'counter_visit_pending' and (config.ct_major_defects_block or reference.result == 'critical_defects'):
        conditions.append(_condition(
            f'ct_counter_visit_pending:{reference.id}', 'ct_counter_visit_pending',
            f"Contre-visite à faire avant le {_d(_counter_visit_deadline(reference))} (CT du {_d(reference.date)}).",
            "Réparer les défaillances puis faire la contre-visite.",
        ))

    # Entretien : usure critique et tâches critiques dépassées
    if rows is None:
        rows = compute_task_statuses(data, vehicle, today, config)
    for row in rows:
        measure = row.get('critical_measurement')
        if measure:
            conditions.append(_condition(
                f"wear_critical:{row['catalog_task_id']}:{measure['sheet_id']}", 'wear_critical',
                f"{row['name']} : usure {measure['level']}/10 mesurée le {_d(measure['date'])}, "
                "en dessous du seuil critique.",
                "Remplacer la pièce et valider l'intervention.",
            ))
        elif row['is_critical'] and row.get('due_overdue'):
            conditions.append(_condition(
                f"critical_task_overdue:{row['catalog_task_id']}:{row.get('last_done_task_id') or 'none'}",
                'critical_task_overdue', f"{row['name']} (tâche critique) : {_overdue_label(row, today)}.",
                "Réaliser la tâche et valider l'intervention.",
            ))

    # Kilométrage sans intervention
    reference_km = _km_reference(data, vehicle)
    if reference_km is not None:
        key, value, description = reference_km
        driven = vehicle.kilometer - value
        if driven > config.km_max_without_intervention:
            conditions.append(_condition(
                f'km_since_intervention:{key}', 'km_since_last_intervention',
                f"{_km(driven)} depuis {description} (maximum {_km(config.km_max_without_intervention)}).",
                "Faire une intervention d'entretien et la valider.",
            ))
    return conditions


def compute_alert_level(data, vehicle, today, config, conditions=None, rows=None) -> dict:
    """Niveau d'alerte du véhicule : blocking, imminent, ongoing ou none, avec les déclencheurs actifs."""
    if rows is None:
        rows = compute_task_statuses(data, vehicle, today, config)
    if conditions is None:
        conditions = compute_blocking_conditions(data, vehicle, today, config, rows)
    if conditions:
        return {'level': 'blocking', 'triggers': [{k: c[k] for k in ('code', 'key', 'label', 'action')} for c in conditions]}

    triggers = []
    reference, rule, ct_status, _ = _ct_context(data, vehicle, today, config)
    if ct_status == 'expiring_soon':
        triggers.append({'code': 'ct_expiring_soon', 'key': f'ct_expiring_soon:{reference.id}',
                         'label': f"CT valable jusqu'au {_d(effective_ct_expiry(reference, rule))}."})
    elif ct_status == 'counter_visit_pending' and reference.result == 'major_defects':  # réglage désactivé : alerte
        triggers.append({'code': 'ct_counter_visit_pending', 'key': f'ct_counter_visit_pending:{reference.id}',
                         'label': f"Contre-visite à faire avant le {_d(_counter_visit_deadline(reference))}."})
    for row in rows:
        measure = row['last_measurement']
        if (row['measure_prevails'] and not row['measure_critical']
                and measure['level'] <= config.wear_alert_threshold):  # même si l'échéance est aussi proche
            triggers.append({'code': 'wear_alert', 'key': f"wear_alert:{row['catalog_task_id']}:{measure['sheet_id']}",
                             'label': f"{row['name']} : usure {measure['level']}/10 mesurée le {_d(measure['date'])}."})
        elif row['status'] == 'overdue' and not row['is_critical']:
            triggers.append({'code': 'task_overdue', 'key': f"task_overdue:{row['catalog_task_id']}",
                             'label': f"{row['name']} : {_overdue_label(row, today)}."})

    open_sheets = [sheet for sheet in data['sheets_by_vehicle'].get(vehicle.id, []) if sheet.status == 'open']
    limit = timedelta(days=config.open_intervention_alert_days)
    from django.utils import timezone
    for sheet in open_sheets:
        created = timezone.localtime(sheet.created_at).date() if isinstance(sheet.created_at, datetime) else sheet.created_at
        if today - created > limit:
            triggers.append({'code': 'open_sheet_stale', 'key': f'open_sheet_stale:{sheet.id}',
                             'label': f"Fiche d'intervention ouverte depuis le {_d(created)}."})
    if triggers:
        return {'level': 'imminent', 'triggers': [{**t, 'action': TRIGGER_ACTIONS[t['code']]} for t in triggers]}
    if open_sheets:
        return {'level': 'ongoing', 'triggers': [{'code': 'open_sheet', 'key': f'open_sheet:{open_sheets[0].id}',
                                                  'label': "Fiche d'intervention en cours.",
                                                  'action': TRIGGER_ACTIONS['open_sheet']}]}
    return {'level': 'none', 'triggers': []}


def _today():
    from django.utils import timezone
    return timezone.localdate()


def get_blocking_conditions(vehicle, today=None) -> list:
    """Conditions bloquantes actives (un outrepassement ne vaut que pour l'action qui l'envoie : resolve_blocking)."""
    return compute_blocking_conditions(load_alert_data([vehicle]), vehicle, today or _today(), get_config())


def _with(vehicle, **values):
    """Copie du véhicule avec d'autres valeurs (kilométrage saisi, type modifié) : on contrôle l'état d'après l'action."""
    import copy
    values = {k: v for k, v in values.items() if v is not None}
    if not values:
        return vehicle
    clone = copy.copy(vehicle)
    for field, value in values.items():
        setattr(clone, field, value)
    return clone


def get_contract_blocking_conditions(vehicle, end_date, today=None, include_status=True, kilometer=None) -> list:
    """Conditions d'une création (ou prolongation) de contrat : conditions bloquantes, plus l'échéance du CT (FR-7.4)
    et, si `include_status`, le véhicule en maintenance sans autre condition (D2). `kilometer` : kilométrage déclaré
    par l'action (départ du contrat, retour du contrat renouvelé), s'il dépasse le kilométrage connu."""
    if kilometer is not None and kilometer > vehicle.kilometer:
        vehicle = _with(vehicle, kilometer=kilometer)
    today = today or _today()
    config = get_config()
    data = load_alert_data([vehicle])
    conditions = compute_blocking_conditions(data, vehicle, today, config)
    reference, rule, ct_status, _ = _ct_context(data, vehicle, today, config)
    if reference is not None and ct_status != 'immobilized':
        # Dernier jour où le véhicule peut circuler : validité d'un A, délai de contre-visite d'un S, jour du contrôle d'un R
        if reference.result == 'favorable':
            limit = effective_ct_expiry(reference, rule)
        elif reference.result == 'major_defects':
            limit = _counter_visit_deadline(reference)
        else:
            limit = reference.date
        if limit is not None and end_date is not None and limit < end_date:
            conditions.append(_condition(
                f'ct_before_contract_end:{reference.id}', 'ct_before_contract_end',
                f"CT valable jusqu'au {_d(limit)}, avant la fin du contrat prévue le {_d(end_date)}.",
                "Faire passer le contrôle technique avant de louer, ou raccourcir le contrat.", overridable=False,
            ))
        elif reference.result == 'favorable' and limit is not None and limit <= today + timedelta(days=config.ct_alert_days):
            conditions.append(_condition(
                f'ct_expiring_soon:{reference.id}', 'ct_expiring_soon',
                f"CT valable jusqu'au {_d(limit)}, dans moins de {config.ct_alert_days} jours.",
                "Prendre rendez-vous au centre de contrôle.",
            ))
    if include_status and vehicle.status == 'maintenance' and not conditions:
        conditions.append(_condition(
            f'status_maintenance:{vehicle.id}', 'status_maintenance', "Le véhicule est en maintenance.",
            "Remettre le véhicule en disponible une fois l'entretien terminé.",
        ))
    return conditions


def get_vehicle_alert_level(vehicle, today=None) -> dict:
    return compute_alert_level(load_alert_data([vehicle]), vehicle, today or _today(), get_config())


def _due_in_days(today, due_date, remaining_km, km_per_day):
    """Échéance comparable (story 5.2) : jours jusqu'à l'échéance, négatif si dépassée, None sans échéance.

    Les km restants sont convertis avec la moyenne km/jour du véhicule (None : moyenne inconnue, l'axe km est ignoré).
    Avec les deux axes, le plus proche."""
    candidates = []
    if due_date is not None:
        candidates.append((due_date - today).days)
    if remaining_km is not None and km_per_day:
        candidates.append(math.floor(remaining_km / km_per_day))
    return min(candidates) if candidates else None


def load_mileage_rates(vehicle_ids, today) -> dict:
    """Moyenne km/jour de chaque véhicule sur ses relevés des MILEAGE_RATE_DAYS derniers jours, en une requête.

    Valeur en vigueur après corrections (comme load_alert_data). Absent : moins de deux relevés, une seule date, ou
    aucune distance."""
    from .models import MileageEntry
    entries = list(
        MileageEntry.objects
        .filter(vehicle_id__in=vehicle_ids)
        .filter(Q(date__gte=today - timedelta(days=MILEAGE_RATE_DAYS), date__lte=today) | Q(source='correction'))
        .values('id', 'vehicle_id', 'source', 'value', 'date', 'corrects_id', 'is_corrected')
    )
    corrected_by = {entry['corrects_id']: entry for entry in entries if entry['corrects_id']}
    readings = {}
    for entry in entries:
        if entry['source'] == 'correction' or entry['date'] < today - timedelta(days=MILEAGE_RATE_DAYS):
            continue
        current = entry
        while current['is_corrected'] and current['id'] in corrected_by:
            current = corrected_by[current['id']]
        readings.setdefault(entry['vehicle_id'], []).append((entry['date'], entry['id'], current['value']))
    rates = {}
    for vehicle_id, values in readings.items():
        first, last = min(values), max(values)
        days, distance = (last[0] - first[0]).days, last[2] - first[2]
        if days > 0 and distance > 0:
            rates[vehicle_id] = distance / days
    return rates


def _row_due(row, today, km_per_day):
    """Échéance comparable d'une ligne de compute_task_statuses (date de l'axe mois, km restants de l'axe km)."""
    return _due_in_days(
        today, row['months']['due'] if row.get('months') else None,
        row['km']['remaining'] if row.get('km') else None, km_per_day,
    )


def _trigger_due(trigger, rows_by_task, ct, vehicle, data, today, config, km_per_day):
    """Échéance comparable d'un déclencheur (story 5.2). Usure mesurée et fiche ouverte : None."""
    code = trigger['code']
    reference, rule, ct_status, reason = ct
    if code == 'ct_immobilized':
        limits = {'expired': lambda: effective_ct_expiry(reference, rule), 'critical_defects': lambda: reference.date,
                  'counter_visit_overdue': lambda: _counter_visit_deadline(reference)}
        return _due_in_days(today, limits[reason](), None, None)
    if code == 'ct_expiring_soon':
        return _due_in_days(today, effective_ct_expiry(reference, rule), None, None)
    if code == 'ct_counter_visit_pending':
        return _due_in_days(today, _counter_visit_deadline(reference), None, None)
    if code in ('task_overdue', 'critical_task_overdue'):
        row = rows_by_task.get(int(trigger['key'].split(':')[1]))
        return _row_due(row, today, km_per_day) if row else None
    if code == 'km_since_last_intervention':
        _, value, _ = _km_reference(data, vehicle)
        return _due_in_days(today, None, config.km_max_without_intervention - (vehicle.kilometer - value), km_per_day)
    return None


def _trigger_text(trigger, rows_by_task, ct, vehicle, data, today):
    """(titre, détail) courts d'un déclencheur, pour le tableau de bord seulement : `label` reste le texte complet des
    notifications et des blocages."""
    code = trigger['code']
    reference, rule, _, reason = ct
    if code == 'ct_immobilized':
        return {
            'expired': lambda: ('Contrôle technique', f"expiré le {_d(effective_ct_expiry(reference, rule))}"),
            'critical_defects': lambda: ('Contre-visite', f"défaillances critiques le {_d(reference.date)}"),
            'counter_visit_overdue': lambda: ('Contrôle technique complet',
                                              f"contre-visite non faite avant le {_d(_counter_visit_deadline(reference))}"),
        }[reason]()
    if code == 'ct_expiring_soon':
        return 'Contrôle technique', f"valable jusqu'au {_d(effective_ct_expiry(reference, rule))}"
    if code == 'ct_counter_visit_pending':
        return 'Contre-visite', f"avant le {_d(_counter_visit_deadline(reference))}"
    if code == 'km_since_last_intervention':
        key, value, _ = _km_reference(data, vehicle)
        driven = _km(vehicle.kilometer - value)
        return "Intervention d'entretien", f"dernière il y a {driven}" if key.startswith('sheet-') else f"aucune depuis {driven}"
    if code == 'open_sheet':
        return "Fiche d'intervention", 'en cours'
    if code == 'open_sheet_stale':
        from django.utils import timezone
        sheet = next(s for s in data['sheets_by_vehicle'][vehicle.id] if s.id == int(trigger['key'].split(':')[1]))
        return "Fiche d'intervention", f"ouverte depuis le {_d(timezone.localtime(sheet.created_at).date())}"
    row = rows_by_task[int(trigger['key'].split(':')[1])]
    if code in ('wear_critical', 'wear_alert'):
        measure = row['critical_measurement'] if code == 'wear_critical' else row['last_measurement']
        return row['name'], f"usure {measure['level']}/10"
    km_axis, months_axis = row.get('km'), row.get('months')  # task_overdue, critical_task_overdue
    parts = []
    if km_axis and km_axis['remaining'] < 0:
        parts.append(f"en retard de {_km(-km_axis['remaining'])}")
    if months_axis and months_axis['due'] < today:
        parts.append(f"depuis le {_d(months_axis['due'])}")
    return row['name'], ', '.join(parts) or "à l'échéance"


def _to_plan_item(key, label, title, detail, due_in_days=None):
    return {'code': 'to_plan', 'key': key, 'label': label, 'action': None, 'title': title, 'detail': detail,
            'due_in_days': due_in_days}


def _soon_parts(row, today):
    """Axes proches de l'échéance d'une tâche « à prévoir » : (km restants ou None, date ou None)."""
    km_axis, months_axis = row.get('km'), row.get('months')
    km = (_km(km_axis['remaining'])
          if km_axis and km_axis['soon'] is not None and km_axis['remaining'] <= km_axis['soon'] else None)
    date = (_d(months_axis['due']) if months_axis and months_axis['soon'] is not None
            and today >= add_months(months_axis['due'], -months_axis['soon']) else None)
    return km, date


def _to_plan_detail(row, today):
    """Détail court d'une tâche « à prévoir » (tableau de bord), selon sa source."""
    if row['source'] == 'echeance':
        km, date = _soon_parts(row, today)
        return ', '.join([*([f"dans {km}"] if km else []), *([f"avant le {date}"] if date else [])]) or 'échéance proche'
    if row['source'] == 'mesure':
        return f"usure {row['last_measurement']['level']}/10"
    if row['source'] == 'usure':
        return f"usure {row['last_realization']['wear_level']}/10"
    return f"noté le {_d(min(s['sheet_date'] for s in row['signalements']))}"


def _to_plan_label(row, today):
    """Libellé d'une tâche « à prévoir » de l'onglet Entretien, selon sa source."""
    name = row['name']
    if row['source'] == 'echeance':
        km, date = _soon_parts(row, today)
        parts = [*([f"à faire dans {km}"] if km else []), *([f"avant le {date}"] if date else [])]
        return f"{name} : {', '.join(parts) or 'échéance proche'}."
    if row['source'] == 'mesure':
        measure = row['last_measurement']
        return f"{name} : usure {measure['level']}/10 mesurée le {_d(measure['date'])}."
    if row['source'] == 'usure':
        done = row['last_realization']
        return f"{name} : usure {done['wear_level']}/10 mesurée le {_d(done['date'])}."
    first = min(row['signalements'], key=lambda s: s['sheet_date'])
    return f"{name} : noté « À prévoir » le {_d(first['sheet_date'])}."


def compute_to_plan(rows, signalements, triggers, today, km_per_day) -> list:
    """« À prévoir » d'un véhicule en maintenance (story 5.2) : ce que la section « À prévoir » de l'onglet Entretien
    affiche (tâches au statut to_plan et signalements hors ligne cyclique, comme compute_maintenance_summary). Une tâche
    qui a déjà un déclencheur (usure mesurée au seuil d'alerte : wear_alert) n'est pas répétée."""
    alerted = {trigger['key'].split(':')[1] for trigger in triggers if trigger['code'] == 'wear_alert'}
    items = [
        _to_plan_item(f"to_plan:{row['catalog_task_id']}", _to_plan_label(row, today), row['name'], _to_plan_detail(row, today),
                      _row_due(row, today, km_per_day) if row['source'] == 'echeance' else None)
        for row in rows if row['status'] == 'to_plan' and str(row['catalog_task_id']) not in alerted
    ]
    items += [
        _to_plan_item(f"to_plan_note:{s['sheet_kind']}:{s['task_id']}",
                      f"{s['name']} : noté « À prévoir » le {_d(s['sheet_date'])}.", s['name'], f"noté le {_d(s['sheet_date'])}")
        for s in signalements['standalone']
    ]
    return items


def get_fleet_alerts(vehicles, today=None) -> list:
    """Alertes de la flotte, en un nombre constant de requêtes :
    [{vehicle_id, level, triggers, to_plan, blocking_conditions, open_intervention_id}] (fiche d'intervention ouverte
    ou None). Chaque déclencheur et élément « à prévoir » porte son échéance comparable `due_in_days` et son texte court
    `title` / `detail` (story 5.2).
    `to_plan` : seulement pour un véhicule en maintenance ; un tel véhicule sans alerte prend le niveau `to_plan`."""
    vehicles = list(vehicles)
    today = today or _today()
    config = get_config()
    data = load_alert_data(vehicles)
    rates = load_mileage_rates([vehicle.id for vehicle in vehicles], today)
    result = []
    for vehicle in vehicles:
        signalements = compute_open_signalements(data, vehicle)
        rows = compute_task_statuses(data, vehicle, today, config, signalements)
        conditions = compute_blocking_conditions(data, vehicle, today, config, rows)
        level = compute_alert_level(data, vehicle, today, config, conditions, rows)
        km_per_day = rates.get(vehicle.id)
        ct = _ct_context(data, vehicle, today, config)
        rows_by_task = {row['catalog_task_id']: row for row in rows}
        triggers = []
        for trigger in level['triggers']:
            title, detail = _trigger_text(trigger, rows_by_task, ct, vehicle, data, today)
            triggers.append({
                **trigger, 'title': title, 'detail': detail,
                'due_in_days': _trigger_due(trigger, rows_by_task, ct, vehicle, data, today, config, km_per_day),
            })
        to_plan = (compute_to_plan(rows, signalements, triggers, today, km_per_day)
                   if vehicle.status == 'maintenance' else [])
        open_sheet = next((sheet for sheet in data['sheets_by_vehicle'].get(vehicle.id, []) if sheet.status == 'open'), None)
        result.append({'vehicle_id': vehicle.id, 'level': 'to_plan' if level['level'] == 'none' and to_plan else level['level'],
                       'triggers': triggers, 'to_plan': to_plan, 'blocking_conditions': conditions,
                       'open_intervention_id': open_sheet.id if open_sheet else None})
    return result


def apply_automatic_maintenance(vehicle) -> bool:
    """Seul point de passage automatique en maintenance (pattern 4) : si une condition bloquante est active (outrepassée
    ou non) et que le véhicule n'est pas loué. Jamais de retour automatique en disponible. Vrai si le statut a changé."""
    if vehicle.status in ('rented', 'maintenance'):
        return False
    if not get_blocking_conditions(vehicle):
        return False
    vehicle.status = 'maintenance'
    vehicle.save(update_fields=['status'])
    return True



def blocking_for_set_available(vehicle, **new_values) -> list:
    """Conditions actives à la remise en disponible, évaluées avec les valeurs envoyées (kilométrage, type)."""
    return get_blocking_conditions(_with(vehicle, **new_values))


def resolve_blocking(conditions, override_reason) -> tuple:
    """(conditions qui bloquent l'action, clés outrepassées). L'outrepassement voyage avec l'action, dans la même requête
    (décision de Simon du 2026-12-12) : avec une raison, les conditions outrepassables sont couvertes pour cette action
    seulement ; une condition non outrepassable bloque toujours (toutes les conditions sont alors renvoyées).
    Le droit override_maintenance_block est vérifié par la vue."""
    if not conditions:
        return [], []
    if not override_reason or any(not c['overridable'] for c in conditions):
        return conditions, []
    return [], [c['key'] for c in conditions]


def record_override(vehicle, user, reason, context, keys, vehicle_status, contract=None):
    """Trace de l'outrepassement (NFR-4), dans la transaction de l'action qu'il a débloquée."""
    from .models import MaintenanceOverride
    if keys:
        MaintenanceOverride.objects.create(
            vehicle=vehicle, created_by=user, reason=reason, context=context, condition_keys=keys,
            vehicle_status=vehicle_status, contract=contract,
        )


def get_return_check(contract, kilometer=None) -> dict:
    """Retour d'un contrat (story 4.4) : conditions qui feront passer le véhicule en maintenance à la clôture, et
    outrepassements qui avaient permis ce contrat (ou ceux qu'il renouvelle) malgré ces mêmes conditions."""
    from .models import MaintenanceOverride
    vehicle = contract.vehicle
    if kilometer is not None and kilometer > vehicle.kilometer:
        vehicle = _with(vehicle, kilometer=kilometer)
    conditions = get_blocking_conditions(vehicle)
    chain, current = [], contract
    while current is not None and current.pk not in chain:
        chain.append(current.pk)
        current = current.renewed_from
    keys = {condition['key'] for condition in conditions}
    overrides = [
        override for override in MaintenanceOverride.objects.filter(contract_id__in=chain, vehicle=contract.vehicle).select_related('created_by')
        if keys & set(override.condition_keys)
    ]
    return {'blocking_conditions': conditions, 'overrides': overrides}


TODO_KINDS = {'blocking': 'stop', 'imminent': 'soon', 'ongoing': 'open'}


def vehicle_todo(alert):
    """Colonne « À faire » de la liste des véhicules (story 5.3), tirée d'une alerte de get_fleet_alerts sans second
    calcul : {kind: stop|soon|open, label} ou None (rien, ou seulement « à prévoir »)."""
    kind = TODO_KINDS.get(alert['level']) if alert else None
    if kind is None:
        return None
    if kind == 'open':
        return {'kind': kind, 'label': 'Fiche ouverte'}
    triggers = alert['triggers']
    return {'kind': kind, 'label': triggers[0]['label'] if len(triggers) == 1 else f'{len(triggers)} travaux'}
