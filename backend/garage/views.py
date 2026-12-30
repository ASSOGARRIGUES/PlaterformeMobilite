from django.contrib.contenttypes.models import ContentType
from datetime import timedelta
from django.db import transaction
from django.db.models import Prefetch, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import viewsets, serializers, mixins, status
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.exceptions import PermissionDenied, NotFound
from rest_framework.filters import SearchFilter
from rest_framework.pagination import LimitOffsetPagination
from rest_framework.response import Response
from rest_framework.views import APIView
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema, OpenApiParameter, PolymorphicProxySerializer
from api.views import MUTATION_ACTION, set_available_checked
from api.models import Vehicle, Contract
from .models import (
    TaskCatalog, MileageEntry, InterventionSheet, InterventionTask, GaragePhoto,
    InspectionSheet, InspectionTask, InspectionDamage, TechnicalControl, TechnicalControlDefect,
    TechnicalControlSignalement,
)
from .serializers import (
    TaskCatalogSerializer, MileageEntrySerializer, MileageCorrectionSerializer,
    InterventionSheetSerializer, MutationInterventionSheetSerializer,
    InterventionTaskSerializer, MutationInterventionTaskSerializer,
    UpdateInterventionTaskSerializer, AuditLogSerializer, MaintenanceSummarySerializer,
    InspectionSheetSerializer, MutationInspectionSheetSerializer, InspectionTaskSerializer,
    MutationInspectionTaskSerializer, UpdateInspectionTaskSerializer, InspectionDamageSerializer,
    MutationInspectionDamageSerializer, UpdateInspectionDamageSerializer, MeasurableTaskSerializer,
    MaintenanceConfigSerializer, get_measurable_tasks, check_measurements, VehicleStatusSerializer,
    TechnicalControlSerializer, MutationTechnicalControlSerializer, can_edit_technical_control,
    ValidateSheetSerializer, ValidateInterventionSheetSerializer, MaintenanceConfirmationSerializer,
    DashboardVehicleSerializer, GarageVehicleSerializer, GarageVehiclePageSerializer,
)
from .filters import TaskCatalogFilter, InterventionSheetFilter, InspectionSheetFilter
from .mixins import GarageMultiActionMixin
from .scope import garage_actions, vehicle_in_garage_scope
from .sheet_rules import create_sheet_mileage_entry, sync_sheet_mileage_date, chain_root
from .alerts import (
    get_config, load_maintenance_data, compute_maintenance_summary, is_signalement_open, get_blocking_conditions,
    apply_automatic_maintenance, get_fleet_alerts,
)
from .notifications import notify_blocking_condition, schedule_refresh
from .idempotency import (
    SheetConflict, finished_time, is_older, request_key, run_once, stamp, stored_time, unstamp, written_time,
)
from .audit import (
    log_field_change, log_task_added, log_task_deleted, log_task_dismissed, get_audit_logs_for_sheet,
    format_parts, format_photo_ids, log_damage_added, log_damage_deleted, format_measurements,
    get_audit_logs_for_inspection, log_sheet_deleted,
)


# Source d'un relevé km → (modèle, champ du kilométrage) : l'objet suit la correction de son relevé.
SHEET_MODEL_BY_MILEAGE_SOURCE = {
    'intervention': (InterventionSheet, 'start_mileage'),
    'inspection': (InspectionSheet, 'start_mileage'),
    'technical_control': (TechnicalControl, 'mileage'),
}


def _validate_schema(sheet_serializer, name, request_serializer=ValidateSheetSerializer):
    """Schéma des deux actions validate (story 4.6) : la fiche validée, ou la demande de confirmation."""
    return extend_schema(
        request=request_serializer,
        responses=PolymorphicProxySerializer(
            component_name=name, serializers=[sheet_serializer, MaintenanceConfirmationSerializer],
            resource_type_field_name=None,
        ),
    )


def _confirm_maintenance(sheet, sheet_kind, confirmed_conditions, user):
    """Story 4.6, dans la transaction de la validation, après l'écriture du relevé : si une condition bloquante est active
    (toute condition compte, outrepassée ou non) et que le véhicule n'est pas déjà en maintenance, la validation est
    annulée et la réponse demande une confirmation, sauf si `confirmed_conditions` (clés des conditions montrées au
    garagiste) est exactement l'ensemble des conditions actives. Une liste absente ou différente (l'état a changé
    depuis l'avertissement) donne une nouvelle demande, avec la liste à jour. Une fois confirmée, le véhicule passe en
    maintenance s'il n'est pas loué ; s'il l'est, le référent et les garagistes sont prévenus, sauf `user` (story 4.5). Renvoie la
    réponse de confirmation, ou None pour poursuivre."""
    # Rechargé : le relevé vient de changer le kilométrage en base (update() du signal)
    vehicle = Vehicle.objects.select_related('parking', 'action').get(pk=sheet.vehicle_id)
    sheet.vehicle = vehicle
    schedule_refresh(vehicle.pk)  # la fiche a pu régler un problème ; sans effet si la validation est annulée
    if vehicle.status == 'maintenance':
        return None
    conditions = get_blocking_conditions(vehicle)
    if not conditions:
        return None
    if confirmed_conditions is None or set(confirmed_conditions) != {condition['key'] for condition in conditions}:
        transaction.set_rollback(True)
        return Response({
            'requires_confirmation': True,
            'blocking_conditions': conditions,
            'vehicle_rented': vehicle.status == 'rented',
        })
    apply_automatic_maintenance(vehicle)
    if vehicle.status == 'rented':
        notify_blocking_condition(vehicle, sheet, sheet_kind, conditions, user)
    return None


class TaskCatalogViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = TaskCatalogSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend]
    filterset_class = TaskCatalogFilter
    # Pas de pagination : le front charge toujours le catalogue en entier
    # (sinon DRF le coupe à PAGE_SIZE et des tâches disparaissent).
    pagination_class = None

    def get_queryset(self):
        return TaskCatalog.objects.filter(archived=False)


class MileageHistoryViewSet(GarageMultiActionMixin, viewsets.ReadOnlyModelViewSet):
    queryset = MileageEntry.objects.select_related('author').all()
    serializer_class = MileageEntrySerializer
    permission_classes = [IsAuthenticated]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        vehicle_pk = self.kwargs.get('vehicle_pk')
        try:
            vehicle = Vehicle.objects.get(pk=vehicle_pk)
        except (Vehicle.DoesNotExist, ValueError):
            raise NotFound()
        if not vehicle_in_garage_scope(request.user, vehicle):
            raise PermissionDenied()

    def get_queryset(self):
        qs = super().get_queryset()
        return qs.filter(vehicle_id=self.kwargs['vehicle_pk'])

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        entries = page if page is not None else queryset
        contract_ids = [
            entry.source_id for entry in entries
            if entry.source in MileageEntrySerializer.CONTRACT_SOURCES and entry.source_id
        ]
        contracts_by_id = {
            contract.id: contract
            for contract in Contract.objects.filter(pk__in=contract_ids).select_related('beneficiary')
        }
        serializer = self.get_serializer(entries, many=True, context={**self.get_serializer_context(), 'contracts_by_id': contracts_by_id})
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)

    @extend_schema(request=MileageCorrectionSerializer, responses=MileageEntrySerializer)
    @action(detail=False, methods=['post'], url_path='correct')
    def correct(self, request, vehicle_pk=None):
        if not request.user.has_perm('garage.correct_mileage'):
            raise PermissionDenied()

        serializer = MileageCorrectionSerializer(
            data=request.data, context={'vehicle_pk': vehicle_pk}
        )
        serializer.is_valid(raise_exception=True)
        original = serializer.validated_data['entry']

        if original.is_corrected:
            raise serializers.ValidationError({'entry': "Cette entrée est déjà corrigée."})

        with transaction.atomic():
            correction = MileageEntry.objects.create(
                vehicle_id=vehicle_pk,
                value=serializer.validated_data['value'],
                date=original.date,
                source='correction',
                author=request.user,
                corrects=original,
                correction_reason=serializer.validated_data['reason'],
            )
            original.is_corrected = True
            original.save(update_fields=['is_corrected'])

            # Le km d'une fiche validée ne se corrige que par ici : la fiche suit la correction,
            # sinon l'échéance km de ses tâches reste calculée sur la valeur erronée.
            root = chain_root(original)
            target = SHEET_MODEL_BY_MILEAGE_SOURCE.get(root.source)
            if target is not None and root.source_id:
                sheet_model, mileage_field = target
                sheet_model.objects.filter(pk=root.source_id).update(**{mileage_field: correction.value})

            latest = MileageEntry.objects.filter(
                vehicle_id=vehicle_pk, is_corrected=False
            ).order_by('-date', '-created_at', '-id').first()
            if latest:
                Vehicle.objects.filter(pk=vehicle_pk).update(kilometer=latest.value)
            schedule_refresh(vehicle_pk)

        return Response(MileageEntrySerializer(correction).data, status=201)


def mark_signalement_dismissed(request, vehicle, item, kind):
    """Partie commune de l'écartement (fiches et CT) : déjà écarté ou déjà clos → 400, sinon trace auteur et date."""
    if item.dismissed_at is not None:
        raise serializers.ValidationError("Ce signalement est déjà écarté.")
    if not is_signalement_open(vehicle, kind, item.id):
        raise serializers.ValidationError("Ce signalement est déjà clos par une réalisation ultérieure.")
    item.dismissed_at = timezone.now()
    item.dismissed_by = request.user
    item.save(update_fields=['dismissed_at', 'dismissed_by'])


def dismiss_signalement(request, sheet, task, kind):
    """Écarte un signalement (tâche « à prévoir » d'une fiche d'intervention ou de contrôle validée)."""
    if sheet.status != 'validated':
        raise serializers.ValidationError("Seuls les signalements d'une fiche validée peuvent être écartés.")
    mark_signalement_dismissed(request, sheet.vehicle, task, kind)
    log_task_dismissed(task, request.user)


class InterventionSheetViewSet(GarageMultiActionMixin, viewsets.ModelViewSet):
    queryset = InterventionSheet.objects.select_related('vehicle', 'created_by').prefetch_related('tasks__parts').all()
    permission_classes = [IsAuthenticated]
    filter_backends = [SearchFilter, DjangoFilterBackend]
    search_fields = ['vehicle__imat', 'vehicle__brand', 'vehicle__modele', 'created_by__first_name', 'created_by__last_name']
    filterset_class = InterventionSheetFilter

    def get_serializer_class(self):
        if self.action in MUTATION_ACTION:
            return MutationInterventionSheetSerializer
        return InterventionSheetSerializer

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if self.action in ('create', 'update', 'partial_update', 'destroy', 'tasks', 'task_detail', 'validate') \
                and not request.user.has_perm('garage.manage_intervention'):
            raise PermissionDenied()
        if self.action == 'dismiss_task' and not request.user.has_perm('garage.dismiss_signalement'):
            raise PermissionDenied()

    def update(self, request, *args, **kwargs):
        with transaction.atomic():
            _lock_sheet(self.get_object())
            return super().update(request, *args, **kwargs)  # relit la fiche, verrou pris

    def destroy(self, request, *args, **kwargs):
        return _delete_open_sheet(request, self.get_object(), "Une intervention validée ne peut pas être supprimée.")

    def perform_update(self, serializer):
        instance = serializer.instance
        was_validated = instance.status == 'validated'
        snapshot = {f: getattr(instance, f) for f in ('start_date', 'end_date')} if was_validated else {}
        updated = serializer.save()
        if was_validated:
            for field, old in snapshot.items():
                log_field_change(updated, field, old, getattr(updated, field), self.request.user)
            schedule_refresh(updated.vehicle_id)

    @action(detail=True, methods=['post'], url_path='tasks')
    @transaction.atomic
    def tasks(self, request, pk=None):
        sheet = self.get_object()
        serializer = MutationInterventionTaskSerializer(data=request.data, context={'sheet': sheet})
        serializer.is_valid(raise_exception=True)
        task = serializer.save()
        if sheet.status == 'validated':
            log_task_added(task, request.user)
            schedule_refresh(sheet.vehicle_id)
        return Response(InterventionTaskSerializer(task, context=self.get_serializer_context()).data, status=201)

    @action(detail=True, methods=['patch', 'delete'], url_path=r'tasks/(?P<task_pk>[^/.]+)')
    @transaction.atomic
    def task_detail(self, request, pk=None, task_pk=None):
        sheet = self.get_object()
        task = get_object_or_404(InterventionTask, pk=task_pk, sheet=sheet)
        was_validated = sheet.status == 'validated'
        if was_validated:
            schedule_refresh(sheet.vehicle_id)  # après le commit
        if request.method == 'DELETE':
            content_type = ContentType.objects.get_for_model(InterventionTask)
            for photo in GaragePhoto.objects.filter(content_type=content_type, object_id=task.pk):
                photo.image.delete(save=False)
                photo.delete()
            if was_validated:
                log_task_deleted(task, request.user)
            task.delete()
            return Response(status=204)
        snapshot = {
            'name': task.name, 'description': task.description, 'wear_level': task.wear_level,
            'parts': list(task.parts.values('name', 'unit_price', 'quantity')),
        } if was_validated else None
        photo_ids_before = set(
            GaragePhoto.objects.filter(content_type=ContentType.objects.get_for_model(InterventionTask), object_id=task.pk)
            .values_list('id', flat=True)
        ) if was_validated else set()
        serializer = UpdateInterventionTaskSerializer(task, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        if was_validated:
            for field in ('name', 'description', 'wear_level'):
                if field in serializer.validated_data:
                    log_field_change(task, field, snapshot[field], getattr(task, field), request.user)
            if 'parts' in serializer.validated_data:
                new_parts = list(task.parts.values('name', 'unit_price', 'quantity'))
                log_field_change(task, 'parts', format_parts(snapshot['parts']), format_parts(new_parts), request.user)
            photo_ids_after = set(
                GaragePhoto.objects.filter(content_type=ContentType.objects.get_for_model(InterventionTask), object_id=task.pk)
                .values_list('id', flat=True)
            )
            if photo_ids_before != photo_ids_after:
                log_field_change(
                    task, 'photos', format_photo_ids(photo_ids_before), format_photo_ids(photo_ids_after),
                    request.user,
                )
        return Response(InterventionTaskSerializer(task, context=self.get_serializer_context()).data)

    @action(detail=True, methods=['get'], url_path='audit-log')
    def audit_log(self, request, pk=None):
        sheet = self.get_object()
        logs = get_audit_logs_for_sheet(sheet)
        return Response(AuditLogSerializer(logs, many=True).data)

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=['post'], url_path=r'tasks/(?P<task_pk>\d+)/dismiss')
    @transaction.atomic
    def dismiss_task(self, request, pk=None, task_pk=None):
        sheet = self.get_object()
        task = get_object_or_404(InterventionTask.objects.select_for_update(), pk=task_pk, sheet=sheet)
        if task.type != 'planned':
            raise serializers.ValidationError("Seule une tâche à prévoir peut être écartée.")
        dismiss_signalement(request, sheet, task, 'intervention')
        return Response(status=204)

    @_validate_schema(
        InterventionSheetSerializer, 'ValidatedInterventionSheetOrConfirmation', ValidateInterventionSheetSerializer,
    )
    @action(detail=True, methods=['post'], url_path='validate')
    def validate(self, request, pk=None):
        sheet = self.get_object()
        params = ValidateSheetSerializer(data=request.data)
        params.is_valid(raise_exception=True)

        with transaction.atomic():
            sheet = get_object_or_404(InterventionSheet.objects.select_for_update(), pk=sheet.pk)
            if sheet.status == 'validated':
                raise serializers.ValidationError("Cette fiche est déjà validée.")
            # Story 4.6 : le contenu de la fiche arrive avec la validation, dans la même transaction ; annulé avec elle
            # si une confirmation est demandée (rien n'est enregistré avant l'avertissement).
            content = {key: value for key, value in request.data.items() if key != 'confirmed_conditions'}
            if content:
                content_serializer = MutationInterventionSheetSerializer(
                    sheet, data=content, partial=True, context=self.get_serializer_context(),
                )
                content_serializer.is_valid(raise_exception=True)
                sheet = content_serializer.save()
            if sheet.start_mileage is None:
                raise serializers.ValidationError("Le kilométrage de départ est requis avant de valider la fiche.")
            if sheet.start_date is None:
                raise serializers.ValidationError("La date de début est requise avant de valider la fiche.")

            sheet.status = 'validated'
            sheet.validated_at = timezone.now()
            sheet.save(update_fields=['status', 'validated_at'])

            warnings = create_sheet_mileage_entry(sheet, 'intervention', request.user)
            confirmation = _confirm_maintenance(
                sheet, 'intervention', params.validated_data.get('confirmed_conditions'), request.user,
            )
            if confirmation:
                return confirmation

        data = InterventionSheetSerializer(sheet, context=self.get_serializer_context()).data
        data['warnings'] = warnings
        return Response(data)


def _delete_photo(photo):
    """Supprime la photo en base ; le fichier part seulement si la transaction est validée."""
    storage, name = photo.image.storage, photo.image.name
    photo.delete()
    transaction.on_commit(lambda: storage.delete(name))


def _lock_sheet(sheet):
    """Verrouille la fiche et la relit ; 404 si elle vient d'être supprimée. Sans ce verrou, un PATCH simultané la
    recréerait (`save()` insère quand la ligne n'existe plus) ou rouvrirait une fiche qui vient d'être validée."""
    return get_object_or_404(type(sheet).objects.select_for_update(), pk=sheet.pk)


def _delete_open_sheet(request, sheet, validated_message):
    """Supprime une fiche ouverte (intervention ou contrôle) avec ses photos, et laisse une trace au journal d'audit.

    La fiche est relue sous verrou avant de vérifier son statut : une validation simultanée ne doit pas être effacée
    (son relevé kilométrique resterait orphelin)."""
    with transaction.atomic():
        sheet = _lock_sheet(sheet)
        if sheet.status != 'open':
            raise serializers.ValidationError(validated_message)
        contents = [sheet.tasks] + ([sheet.damages] if isinstance(sheet, InspectionSheet) else [])
        photos = [
            photo for content in contents for photo in GaragePhoto.objects.filter(
                content_type=ContentType.objects.get_for_model(content.model),
                object_id__in=list(content.values_list('id', flat=True)),
            )
        ]
        log_sheet_deleted(sheet, len(photos), request.user)
        for photo in photos:
            _delete_photo(photo)
        sheet.delete()
    return Response(status=204)


# Champs de la fiche dont l'heure de saisie départage deux appareils (story 6.1, D5) ; toutes les usures comptent pour un
SHEET_WRITTEN_FIELDS = ('current_step', 'start_mileage', 'start_date', 'oil_ok', 'coolant_ok', 'washer_ok', 'lights_ok',
                        'lights_notes', 'road_test_done', 'road_test_notes', 'wear_measurements')
IDEMPOTENCY_HEADER = OpenApiParameter(
    'Idempotency-Key', str, OpenApiParameter.HEADER, required=False,
    description="UUID de l'envoi (saisie hors ligne, story 6.1) : rejouée, la requête renvoie le résultat de la première.",
)


class InspectionSheetViewSet(GarageMultiActionMixin, viewsets.ModelViewSet):
    queryset = InspectionSheet.objects.select_related(
        'vehicle__parking', 'vehicle__action', 'created_by',
    ).prefetch_related(
        'vehicle__parking__actions', 'wear_measurements__catalog_task', 'damages', 'tasks__catalog_task',
    ).all()
    permission_classes = [IsAuthenticated]
    filter_backends = [SearchFilter, DjangoFilterBackend]
    search_fields = ['vehicle__imat', 'vehicle__brand', 'vehicle__modele', 'created_by__first_name', 'created_by__last_name']
    filterset_class = InspectionSheetFilter

    MANAGE_ACTIONS = ('create', 'update', 'partial_update', 'destroy', 'tasks', 'task_detail', 'damages',
                      'damage_detail', 'validate', 'measurable_tasks')

    def get_serializer_class(self):
        if self.action in MUTATION_ACTION:
            return MutationInspectionSheetSerializer
        return InspectionSheetSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == 'list':
            cutoff = timezone.now() - timedelta(hours=get_config().inspection_open_max_hours)
            queryset = queryset.filter(Q(status='validated') | Q(created_at__gt=cutoff))
            params = self.request.query_params
            if params.get('status') == 'validated' or 'contract' in params:
                # Onglets « Contrôles » : date du contrôle la plus récente d'abord (les fiches ouvertes,
                # ex. bannière « fiche en cours », gardent l'ordre de création de Meta.ordering).
                queryset = queryset.order_by('-start_date', '-created_at')
        return queryset

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if self.action in self.MANAGE_ACTIONS and not request.user.has_perm('garage.manage_inspection'):
            raise PermissionDenied()
        if self.action == 'dismiss_task' and not request.user.has_perm('garage.dismiss_signalement'):
            raise PermissionDenied()

    @staticmethod
    def _ensure_not_expired(sheet):
        if sheet.is_expired(get_config()):
            raise serializers.ValidationError("Cette fiche de contrôle a expiré : elle ne peut plus être modifiée.")

    def _ensure_editable(self, sheet):
        """Fiche expirée refusée ; fiche validée modifiable dans le délai, puis par les seuls responsables."""
        self._ensure_not_expired(sheet)
        config = get_config()
        deadline = sheet.edit_deadline(config)
        if (deadline is not None and timezone.now() > deadline
                and not self.request.user.has_perm('garage.edit_validated_inspection')):
            days = config.inspection_edit_days
            raise PermissionDenied(
                f"Cette fiche a été validée il y a plus de {days} {'jour' if days == 1 else 'jours'} : "
                f"seule une personne responsable peut la modifier."
            )

    def update(self, request, *args, **kwargs):
        with transaction.atomic():
            sheet = _lock_sheet(self.get_object())
            self._ensure_editable(sheet)
            response = super().update(request, *args, **kwargs)  # relit la fiche, verrou pris
            # Sans clé (fiche validée modifiée en ligne, 3.3) : l'heure du serveur
            now = timezone.now()
            stamp(_lock_sheet(sheet), {field: now for field in request.data if field in SHEET_WRITTEN_FIELDS})
            return response

    @extend_schema(parameters=[IDEMPOTENCY_HEADER])
    def partial_update(self, request, *args, **kwargs):
        key = request_key(request)
        if key is None:
            return super().partial_update(request, *args, **kwargs)
        sheet = self.get_object()
        return run_once(request, key, lambda: self._keyed_patch(request, sheet), self._replay)

    def destroy(self, request, *args, **kwargs):
        return _delete_open_sheet(request, self.get_object(), "Une fiche de contrôle validée ne peut pas être supprimée.")

    # ── Envois de la saisie hors ligne (story 6.1) ──

    def _lock_open(self, sheet):
        """Verrou de la fiche pour une requête avec clé (`_replace_measurements` efface puis recrée les mesures), puis
        refus 409 si elle n'accepte plus de saisies. `_ensure_editable` laisserait modifier une fiche validée pendant
        3 jours : un envoi en retard y ajouterait des dégâts. Une fiche supprimée : 404. Fiche terminée hors ligne
        (`X-Finished-At`) : l'expiration se juge à l'heure du clic (D3)."""
        locked = _lock_sheet(sheet)
        if locked.status == 'validated':
            raise SheetConflict('sheet_validated', "Ce contrôle a été validé depuis un autre appareil.")
        if locked.is_expired(get_config(), now=finished_time(self.request, locked)):
            raise SheetConflict('sheet_expired', "Ce contrôle n'a pas été terminé dans les 24 h.")
        return locked

    @staticmethod
    def _body(request):
        """Corps d'une requête avec clé, sans les heures de saisie ; un corps qui n'est pas un objet : 400, pas 500."""
        if not isinstance(request.data, dict):
            raise serializers.ValidationError("Un objet JSON est attendu.")
        return {field: value for field, value in request.data.items() if field != 'written_at'}

    @staticmethod
    def _written_times(request):
        times = request.data.get('written_at')
        return times if isinstance(times, dict) else {}

    def _keep_newest(self, request, sheet, data, field_keys):
        """Retire de `data` les champs dont la saisie en base est plus récente (D5), avant toute validation : une valeur
        ancienne n'est pas refusée, elle est ignorée. `field_keys` : champ envoyé -> clé de `written_at`. Renvoie
        (champs ignorés, heures à enregistrer)."""
        now, times = timezone.now(), self._written_times(request)
        ignored, stamps = [], {}
        for field, field_key in field_keys.items():
            if field not in data:
                continue
            when = written_time(times.get(field), now)
            if is_older(sheet, field_key, when):
                ignored.append(field)
                del data[field]
            else:
                stamps[field_key] = max(when, stamps.get(field_key, when))
        return ignored, stamps

    def _sheet_response(self, sheet, ignored=(), status_code=200):
        """Fiche complète (dégâts et opérations compris), avec les champs ignorés (D5)."""
        data = InspectionSheetSerializer(sheet, context=self.get_serializer_context()).data
        data['ignored_fields'] = list(ignored)
        return Response(data, status=status_code)

    def _keyed_patch(self, request, sheet):
        sheet = self._lock_open(sheet)
        data = self._body(request)
        ignored, stamps = self._keep_newest(request, sheet, data, {field: field for field in SHEET_WRITTEN_FIELDS})
        # D4 : les relevés du même jour faits après la saisie du kilométrage ne le rendent pas « trop bas »
        # Kilométrage non envoyé (date seule) ou ignoré : son heure de saisie en base
        mileage_written_at = stamps.get('start_mileage') or stored_time(sheet, 'start_mileage')
        context = {**self.get_serializer_context(), 'mileage_written_at': mileage_written_at}
        serializer = MutationInspectionSheetSerializer(sheet, data=data, partial=True, context=context)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        stamp(sheet, stamps)
        return self._sheet_response(self.get_queryset().get(pk=sheet.pk), ignored), 'sheet', sheet.pk

    def _replay(self, row):
        """Réponse d'une requête déjà traitée : l'objet tel qu'il est maintenant ; supprimé depuis : 404."""
        if row.kind == 'deleted':
            return Response(status=row.status_code)
        if row.kind == 'sheet':
            sheet = self.get_queryset().filter(pk=row.object_id).first()
            if sheet is None:
                raise NotFound()
            return self._sheet_response(sheet, row.ignored_fields, status_code=row.status_code)
        model, serializer = {
            'task': (InspectionTask, InspectionTaskSerializer),
            'damage': (InspectionDamage, InspectionDamageSerializer),
        }[row.kind]
        item = model.objects.filter(pk=row.object_id, sheet_id=self.kwargs.get('pk')).first()
        if item is None:
            raise NotFound()
        data = serializer(item, context=self.get_serializer_context()).data
        if row.status_code == 200:
            data['ignored_fields'] = row.ignored_fields
        return Response(data, status=row.status_code)

    def _keyed_create(self, request, sheet, kind, create_serializer, read_serializer):
        sheet = self._lock_open(sheet)
        data = self._body(request)
        serializer = create_serializer(data=data, context={'sheet': sheet})
        serializer.is_valid(raise_exception=True)
        item = serializer.save()
        times = self._written_times(request)
        when = written_time(times.get('description') or times.get('name'), timezone.now())
        stamp(sheet, {f'{kind}:{item.pk}': when})
        return Response(read_serializer(item, context=self.get_serializer_context()).data, status=201), kind, item.pk

    def _keyed_item(self, request, sheet, kind, model, item_pk, update_serializer, read_serializer, fields):
        """PATCH ou DELETE d'un dégât ou d'une opération avec clé. La saisie la plus récente gagne pour les textes (une
        heure par objet) ; les photos ajoutées ou retirées s'appliquent toujours. Objet déjà supprimé : 404."""
        sheet = self._lock_open(sheet)
        item = get_object_or_404(model, pk=item_pk, sheet=sheet)
        field_key = f'{kind}:{item.pk}'
        if request.method == 'DELETE':
            for photo in GaragePhoto.objects.filter(content_type=ContentType.objects.get_for_model(model), object_id=item.pk):
                _delete_photo(photo)
            item.delete()
            unstamp(sheet, field_key)
            return Response(status=204), 'deleted', None
        data = self._body(request)
        ignored, stamps = self._keep_newest(request, sheet, data, {field: field_key for field in fields})
        serializer = update_serializer(item, data=data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        stamp(sheet, stamps)
        response = read_serializer(item, context=self.get_serializer_context()).data
        response['ignored_fields'] = ignored
        return Response(response), kind, item.pk

    def perform_update(self, serializer):
        instance = serializer.instance
        was_validated = instance.status == 'validated'
        fields = ('start_date', 'oil_ok', 'coolant_ok', 'washer_ok', 'lights_ok', 'lights_notes',
                  'road_test_done', 'road_test_notes')

        def measurements():
            return [(m.catalog_task.name, m.level) for m in instance.wear_measurements.select_related('catalog_task')]

        snapshot = {f: getattr(instance, f) for f in fields} if was_validated else {}
        measurements_before = measurements() if was_validated else []
        updated = serializer.save()
        if was_validated:
            for field, old in snapshot.items():
                log_field_change(updated, field, old, getattr(updated, field), self.request.user)
            if updated.start_date != snapshot['start_date']:
                sync_sheet_mileage_date(updated, 'inspection')
            if 'wear_measurements' in serializer.validated_data:
                log_field_change(
                    updated, 'wear_measurements', format_measurements(measurements_before),
                    format_measurements(measurements()), self.request.user,
                )
            schedule_refresh(updated.vehicle_id)

    @extend_schema(
        parameters=[OpenApiParameter('vehicle', int, OpenApiParameter.QUERY, required=True)],
        responses=MeasurableTaskSerializer(many=True),
    )
    @action(detail=False, methods=['get'], url_path='measurable-tasks')
    def measurable_tasks(self, request):
        try:
            vehicle_id = int(request.query_params.get('vehicle', ''))
        except ValueError:
            raise serializers.ValidationError({'vehicle': "Le paramètre vehicle est requis (identifiant numérique)."})
        vehicle = Vehicle.objects.filter(pk=vehicle_id).first()
        if vehicle is None or not vehicle_in_garage_scope(request.user, vehicle):
            raise NotFound()
        return Response(MeasurableTaskSerializer(get_measurable_tasks(vehicle), many=True).data)

    @extend_schema(request=MutationInspectionTaskSerializer, responses={201: InspectionTaskSerializer},
                   parameters=[IDEMPOTENCY_HEADER])
    @action(detail=True, methods=['post'], url_path='tasks')
    def tasks(self, request, pk=None):
        sheet = self.get_object()
        key = request_key(request)
        if key is not None:
            return run_once(request, key, lambda: self._keyed_create(
                request, sheet, 'task', MutationInspectionTaskSerializer, InspectionTaskSerializer), self._replay)
        with transaction.atomic():
            # Fiche verrouillée d'abord, comme les envois avec clé : `stamp` réécrit `written_at` en entier
            return self._create_task(request, _lock_sheet(sheet))

    def _create_task(self, request, sheet):
        self._ensure_editable(sheet)
        serializer = MutationInspectionTaskSerializer(data=request.data, context={'sheet': sheet})
        serializer.is_valid(raise_exception=True)
        task = serializer.save()
        if sheet.status == 'validated':
            log_task_added(task, request.user)
        stamp(sheet, {f'task:{task.pk}': timezone.now()})
        return Response(InspectionTaskSerializer(task, context=self.get_serializer_context()).data, status=201)

    @extend_schema(request=UpdateInspectionTaskSerializer, responses={200: InspectionTaskSerializer, 204: None},
                   parameters=[IDEMPOTENCY_HEADER])
    @action(detail=True, methods=['patch', 'delete'], url_path=r'tasks/(?P<task_pk>\d+)')
    def task_detail(self, request, pk=None, task_pk=None):
        sheet = self.get_object()
        key = request_key(request)
        if key is not None:
            return run_once(request, key, lambda: self._keyed_item(
                request, sheet, 'task', InspectionTask, task_pk, UpdateInspectionTaskSerializer, InspectionTaskSerializer,
                ('name', 'description'),
            ), self._replay)
        with transaction.atomic():
            sheet = _lock_sheet(sheet)
            self._ensure_editable(sheet)
            task = get_object_or_404(InspectionTask, pk=task_pk, sheet=sheet)
            return self._item_detail(
                request, sheet, task, UpdateInspectionTaskSerializer, InspectionTaskSerializer,
                ('name', 'description'), log_task_deleted,
            )

    @extend_schema(request=MutationInspectionDamageSerializer, responses={201: InspectionDamageSerializer},
                   parameters=[IDEMPOTENCY_HEADER])
    @action(detail=True, methods=['post'], url_path='damages')
    def damages(self, request, pk=None):
        sheet = self.get_object()
        key = request_key(request)
        if key is not None:
            return run_once(request, key, lambda: self._keyed_create(
                request, sheet, 'damage', MutationInspectionDamageSerializer, InspectionDamageSerializer), self._replay)
        with transaction.atomic():
            return self._create_damage(request, _lock_sheet(sheet))

    def _create_damage(self, request, sheet):
        self._ensure_editable(sheet)
        serializer = MutationInspectionDamageSerializer(data=request.data, context={'sheet': sheet})
        serializer.is_valid(raise_exception=True)
        damage = serializer.save()
        if sheet.status == 'validated':
            log_damage_added(damage, request.user)
        stamp(sheet, {f'damage:{damage.pk}': timezone.now()})
        return Response(InspectionDamageSerializer(damage, context=self.get_serializer_context()).data, status=201)

    @extend_schema(request=UpdateInspectionDamageSerializer, responses={200: InspectionDamageSerializer, 204: None},
                   parameters=[IDEMPOTENCY_HEADER])
    @action(detail=True, methods=['patch', 'delete'], url_path=r'damages/(?P<damage_pk>\d+)')
    def damage_detail(self, request, pk=None, damage_pk=None):
        sheet = self.get_object()
        key = request_key(request)
        if key is not None:
            return run_once(request, key, lambda: self._keyed_item(
                request, sheet, 'damage', InspectionDamage, damage_pk, UpdateInspectionDamageSerializer,
                InspectionDamageSerializer, ('description',),
            ), self._replay)
        with transaction.atomic():
            sheet = _lock_sheet(sheet)
            self._ensure_editable(sheet)
            damage = get_object_or_404(InspectionDamage, pk=damage_pk, sheet=sheet)
            return self._item_detail(
                request, sheet, damage, UpdateInspectionDamageSerializer, InspectionDamageSerializer,
                ('description',), log_damage_deleted,
            )

    def _item_detail(self, request, sheet, item, update_serializer, read_serializer, fields, log_deleted):
        """PATCH / DELETE d'une tâche ou d'un dégât, tracé si la fiche est validée."""
        model = type(item)
        content_type = ContentType.objects.get_for_model(model)
        was_validated = sheet.status == 'validated'
        if request.method == 'DELETE':
            for photo in GaragePhoto.objects.filter(content_type=content_type, object_id=item.pk):
                _delete_photo(photo)
            if was_validated:
                log_deleted(item, request.user)
            item.delete()
            return Response(status=204)

        def photo_ids():
            return set(
                GaragePhoto.objects.filter(content_type=content_type, object_id=item.pk).values_list('id', flat=True)
            )

        snapshot = {f: getattr(item, f) for f in fields}
        photos_before = photo_ids() if was_validated else set()
        serializer = update_serializer(item, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        if any(field in serializer.validated_data for field in fields):
            prefix = 'task' if model is InspectionTask else 'damage'
            stamp(sheet, {f'{prefix}:{item.pk}': timezone.now()})
        if was_validated:
            for field in fields:
                if field in serializer.validated_data:
                    log_field_change(item, field, snapshot[field], getattr(item, field), request.user)
            photos_after = photo_ids()
            if photos_before != photos_after:
                log_field_change(
                    item, 'photos', format_photo_ids(photos_before), format_photo_ids(photos_after), request.user,
                )
        return Response(read_serializer(item, context=self.get_serializer_context()).data)

    @extend_schema(responses=AuditLogSerializer(many=True))
    @action(detail=True, methods=['get'], url_path='audit-log')
    def audit_log(self, request, pk=None):
        sheet = self.get_object()
        return Response(AuditLogSerializer(get_audit_logs_for_inspection(sheet), many=True).data)

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=['post'], url_path=r'tasks/(?P<task_pk>\d+)/dismiss')
    @transaction.atomic
    def dismiss_task(self, request, pk=None, task_pk=None):
        sheet = self.get_object()
        task = get_object_or_404(InspectionTask.objects.select_for_update(), pk=task_pk, sheet=sheet)
        dismiss_signalement(request, sheet, task, 'inspection')
        return Response(status=204)

    @_validate_schema(InspectionSheetSerializer, 'ValidatedInspectionSheetOrConfirmation')
    @extend_schema(parameters=[IDEMPOTENCY_HEADER])
    @action(detail=True, methods=['post'], url_path='validate')
    def validate(self, request, pk=None):
        sheet = self.get_object()
        params = ValidateSheetSerializer(data=request.data)
        params.is_valid(raise_exception=True)
        confirmed = params.validated_data.get('confirmed_conditions')
        key = request_key(request)
        if key is None:
            with transaction.atomic():
                locked = get_object_or_404(InspectionSheet.objects.select_for_update().select_related('vehicle'), pk=sheet.pk)
                if locked.status == 'validated':
                    raise serializers.ValidationError("Cette fiche est déjà validée.")
                self._ensure_not_expired(locked)
                response, _ = self._validate_sheet(request, locked, confirmed, timezone.now(), None)
                return response
        # Contrôle terminé hors ligne (story 6.1) : envoyé par la file, une seule fois, validé à l'heure du clic (D3)
        return run_once(request, key, lambda: self._keyed_validate(request, sheet, confirmed), self._replay)

    def _keyed_validate(self, request, sheet, confirmed):
        locked = self._lock_open(sheet)
        finished = finished_time(request, locked)
        response, validated = self._validate_sheet(request, locked, confirmed, finished or timezone.now(), finished)
        # Confirmation de maintenance demandée : rien n'est validé, la clé est annulée avec le reste (D8)
        return response, ('sheet' if validated else None), locked.pk

    def _validate_sheet(self, request, sheet, confirmed, validated_at, mileage_at):
        """Validation dans la transaction de l'appelant, fiche verrouillée. Renvoie (réponse, validée ?). `validated_at` :
        heure du clic pour un contrôle terminé hors ligne ; `mileage_at` : heure donnée à son relevé (D4)."""
        if sheet.start_mileage is None:
            raise serializers.ValidationError("Le kilométrage est requis avant de valider la fiche.")
        if sheet.start_date is None:
            raise serializers.ValidationError("La date est requise avant de valider la fiche.")
        measurements = list(sheet.wear_measurements.select_related('catalog_task'))
        check_measurements(sheet.vehicle, [{'catalog_task': m.catalog_task, 'level': m.level} for m in measurements])
        measured_ids = {m.catalog_task_id for m in measurements}
        missing = [task.name for task in get_measurable_tasks(sheet.vehicle) if task.id not in measured_ids]
        if missing:
            raise serializers.ValidationError({
                'wear_measurements': "Toutes les usures doivent être mesurées avant de valider la fiche. "
                                     f"Manquantes : {', '.join(missing)}."
            })

        with transaction.atomic():
            sheet.status = 'validated'
            sheet.validated_at = validated_at
            sheet.save(update_fields=['status', 'validated_at'])
            # D4 : le relevé est daté de la saisie du kilométrage si elle précède le clic. Sinon un relevé du même jour
            # fait entre les deux (retour de contrat à 11 h, kilométrage tapé à 10 h, « Terminer » à 12 h) passerait
            # pour plus ancien, et le kilométrage du véhicule reculerait.
            reading_at = mileage_at or validated_at
            typed_at = stored_time(sheet, 'start_mileage')
            if typed_at is not None and typed_at < reading_at:
                reading_at = typed_at
            warnings = create_sheet_mileage_entry(sheet, 'inspection', request.user, reading_at)
            confirmation = _confirm_maintenance(sheet, 'inspection', confirmed, request.user)
        if confirmation:
            sheet.status, sheet.validated_at = 'open', None
            return confirmation, False

        data = InspectionSheetSerializer(sheet, context=self.get_serializer_context()).data
        data['warnings'] = warnings
        return Response(data), True


class TechnicalControlViewSet(GarageMultiActionMixin, mixins.CreateModelMixin, mixins.ListModelMixin,
                              mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    """Contrôles techniques et contre-visites (story 4.1). Pas de suppression : le scan conservé fait preuve."""
    queryset = TechnicalControl.objects.select_related('created_by', 'original', 'vehicle').prefetch_related(
        Prefetch('defects', queryset=TechnicalControlDefect.objects.prefetch_related(
            Prefetch('signalements', queryset=TechnicalControlSignalement.objects.select_related('catalog_task')),
        )),
        'counter_visits',
    )
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend]
    filterset_fields = ['vehicle']

    def get_serializer_class(self):
        if self.action in MUTATION_ACTION:
            return MutationTechnicalControlSerializer
        return TechnicalControlSerializer

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        user = request.user
        if self.action == 'create':
            allowed = user.has_perm('garage.add_technicalcontrol')
        elif self.action in ('update', 'partial_update'):
            allowed = user.has_perm('garage.add_technicalcontrol') or user.has_perm('garage.change_technicalcontrol')
        elif self.action == 'dismiss_signalement':
            # Même droit que pour les signalements des fiches : on peut écarter depuis l'onglet Entretien sans voir les CT
            allowed = user.has_perm('garage.dismiss_signalement')
        else:
            allowed = user.has_perm('garage.view_technicalcontrol')
        if not allowed:
            raise PermissionDenied()

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=['post'], url_path=r'signalements/(?P<signalement_pk>\d+)/dismiss')
    @transaction.atomic
    def dismiss_signalement(self, request, pk=None, signalement_pk=None):
        """Écarte un signalement issu d'une défaillance de CT (story 4.2). Pas d'AuditLog : dismissed_at/by font trace."""
        control = self.get_object()
        signalement = get_object_or_404(
            TechnicalControlSignalement.objects.select_for_update(), pk=signalement_pk, technical_control=control,
        )
        mark_signalement_dismissed(request, control.vehicle, signalement, 'technical_control')
        return Response(status=204)

    def _read_response(self, serializer, status_code):
        data = TechnicalControlSerializer(serializer.instance, context=self.get_serializer_context()).data
        data['warnings'] = getattr(serializer, 'warnings', [])
        return Response(data, status=status_code)

    @extend_schema(responses={201: TechnicalControlSerializer})
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        schedule_refresh(serializer.instance.vehicle_id)
        return self._read_response(serializer, status.HTTP_201_CREATED)

    @extend_schema(responses=TechnicalControlSerializer)
    def partial_update(self, request, *args, **kwargs):
        return super().partial_update(request, *args, **kwargs)

    @extend_schema(responses=TechnicalControlSerializer)
    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        if not can_edit_technical_control(request.user, instance):
            raise PermissionDenied("Seul l'auteur du contrôle ou une personne autorisée peut le modifier.")
        serializer = self.get_serializer(instance, data=request.data, partial=kwargs.pop('partial', False))
        serializer.is_valid(raise_exception=True)
        serializer.save()
        schedule_refresh(instance.vehicle_id)
        instance._prefetched_objects_cache = {}  # défaillances remplacées : comme UpdateModelMixin de DRF
        return self._read_response(serializer, status.HTTP_200_OK)


class GarageConfigView(APIView):
    """Seuils d'usure exposés au front (plus de valeurs codées en dur)."""
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=MaintenanceConfigSerializer)
    def get(self, request):
        return Response(MaintenanceConfigSerializer(get_config()).data)


class VehicleStatusView(APIView):
    """Remise en disponible ou mise en maintenance d'un véhicule (story 4.4), sans donner le droit de modifier le reste de
    sa fiche : `garage.change_vehicle_status` (garagistes) ou `api.change_vehicle`. Véhicules de toutes ses Actions."""
    permission_classes = [IsAuthenticated]

    @extend_schema(request=VehicleStatusSerializer, responses=VehicleStatusSerializer)
    @transaction.atomic
    def post(self, request, pk):
        user = request.user
        if not (user.has_perm('garage.change_vehicle_status') or user.has_perm('api.change_vehicle')):
            raise PermissionDenied()
        vehicle = get_object_or_404(Vehicle.objects.select_for_update(), pk=pk)
        if not vehicle_in_garage_scope(user, vehicle):
            raise NotFound()
        serializer = VehicleStatusSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if vehicle.archived:
            raise serializers.ValidationError("Ce véhicule est archivé.")
        if vehicle.status == 'rented':
            raise serializers.ValidationError("Ce véhicule est loué : son statut changera au retour du contrat.")
        new_status = serializer.validated_data['status']

        def save():
            vehicle.status = new_status
            vehicle.save(update_fields=['status'])

        if new_status == 'available' and vehicle.status != 'available':
            set_available_checked(request, vehicle, save)
        else:
            save()
        schedule_refresh(vehicle.pk)
        return Response({'status': vehicle.status})


class MaintenanceViewSet(viewsets.ViewSet):
    """Synthèse d'entretien par tâche d'un véhicule (story 2.10). Calcul : garage/alerts.py."""
    permission_classes = [IsAuthenticated]

    @extend_schema(
        parameters=[OpenApiParameter('id', int, OpenApiParameter.PATH, description="Identifiant du véhicule")],
        responses=MaintenanceSummarySerializer,
    )
    def retrieve(self, request, pk=None):
        user = request.user
        if not user.has_perm('garage.view_vehicle'):
            raise PermissionDenied()
        try:
            vehicle = Vehicle.objects.get(pk=pk)
        except (Vehicle.DoesNotExist, ValueError):
            raise NotFound()
        if not vehicle_in_garage_scope(user, vehicle):
            raise PermissionDenied()
        data = load_maintenance_data([vehicle])
        summary = compute_maintenance_summary(data, vehicle, timezone.localdate(), get_config())
        return Response(MaintenanceSummarySerializer(summary, context={'request': request}).data)


DASHBOARD_LEVEL_ORDER = {'blocking': 0, 'imminent': 1, 'ongoing': 2, 'to_plan': 3}
GARAGE_VEHICLES_MAX_IDS = 20
VEHICLE_ID_MAX = 2**63 - 1  # bigint


def _garage_vehicles(user):
    """Véhicules non archivés du tableau de bord, dans la portée garage_actions (garage/scope.py)."""
    return Vehicle.objects.filter(archived=False, action__in=garage_actions(user))


def _vehicle_label(vehicle):
    return f'{vehicle.brand} {vehicle.modele}'


class DashboardView(APIView):
    """Tableau de bord garage (story 5.1) : véhicules avec une alerte ou une fiche d'intervention ouverte, du plus grave au
    moins grave puis par immatriculation. Niveaux et déclencheurs : get_fleet_alerts (garage/alerts.py), sans recalcul.
    Véhicules de toutes ses Actions avec garage.view_all_actions, sinon de l'Action courante (garage/scope.py)."""
    permission_classes = [IsAuthenticated]

    @extend_schema(responses=DashboardVehicleSerializer(many=True))
    def get(self, request):
        user = request.user
        if not user.has_perm('garage.view_dashboard'):
            raise PermissionDenied()
        vehicles = {vehicle.id: vehicle for vehicle in _garage_vehicles(user).select_related('action')}
        # Fin de la mise à disposition en cours (story 5.2), en une requête pour toute la flotte. Contrat en cours ou en
        # attente d'EDL ; s'il y en a plusieurs, le plus récent (le dernier du tri l'emporte dans le dict)
        mad_end = dict(
            Contract.objects.filter(vehicle_id__in=vehicles, status__in=('pending', 'waiting'))
            .order_by('start_date', 'id').values_list('vehicle_id', 'end_date')
        )
        items = []
        for alert in get_fleet_alerts(vehicles.values()):
            if alert['level'] == 'none':
                continue
            vehicle = vehicles[alert['vehicle_id']]
            items.append({
                'id': vehicle.id, 'imat': vehicle.imat, 'label': _vehicle_label(vehicle), 'type': vehicle.type,
                'status': vehicle.status, 'action_name': vehicle.action.name, 'mad_end_date': mad_end.get(vehicle.id),
                'level': alert['level'], 'triggers': alert['triggers'], 'to_plan': alert['to_plan'],
                'open_intervention_id': alert['open_intervention_id'],
            })
        items.sort(key=lambda item: (DASHBOARD_LEVEL_ORDER[item['level']], item['imat']))
        return Response(DashboardVehicleSerializer(items, many=True).data)


class GarageVehiclesPagination(LimitOffsetPagination):
    default_limit = GARAGE_VEHICLES_MAX_IDS
    max_limit = GARAGE_VEHICLES_MAX_IDS


class GarageVehiclesView(APIView):
    """Statut à jour des véhicules ouverts récemment sur le téléphone (story 5.2) : GET ?ids=1,2,3 (20 au plus).
    Même portée que DashboardView ; un véhicule archivé ou hors portée est absent de la réponse."""
    permission_classes = [IsAuthenticated]

    @extend_schema(
        parameters=[OpenApiParameter('ids', str, description="Ids des véhicules séparés par des virgules (20 au plus).")],
        responses=GarageVehiclePageSerializer,
    )
    def get(self, request):
        if not request.user.has_perm('garage.view_vehicle'):
            raise PermissionDenied()
        raw = [part for part in request.query_params.get('ids', '').split(',') if part.strip()]
        try:
            ids = [int(part) for part in raw]
        except ValueError:
            raise serializers.ValidationError({'ids': "Liste d'identifiants invalide."})
        if any(not 0 < id_ <= VEHICLE_ID_MAX for id_ in ids):  # hors plage : 400, pas une erreur de la base
            raise serializers.ValidationError({'ids': "Liste d'identifiants invalide."})
        if len(ids) > GARAGE_VEHICLES_MAX_IDS:
            raise serializers.ValidationError({'ids': f"{GARAGE_VEHICLES_MAX_IDS} véhicules au plus."})
        vehicles = _garage_vehicles(request.user).filter(id__in=ids) if ids else Vehicle.objects.none()
        # Réponse paginée (story 5.3, D5), une seule page : 20 ids au plus
        paginator = GarageVehiclesPagination()
        page = paginator.paginate_queryset(vehicles.order_by('id'), request, view=self)
        items = [{'id': v.id, 'imat': v.imat, 'label': _vehicle_label(v), 'status': v.status} for v in page]
        return paginator.get_paginated_response(GarageVehicleSerializer(items, many=True).data)
