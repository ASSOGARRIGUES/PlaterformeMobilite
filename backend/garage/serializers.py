import re
from django.contrib.contenttypes.models import ContentType
from django.db import transaction
from django.utils import timezone
from drf_extra_fields.fields import Base64ImageField
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers
from api.models import Contract, Vehicle
from api.serializers import VehicleSerializer, UserSerializer, BlockingConditionSerializer as ApiBlockingConditionSerializer
from .models import (
    TaskCatalog, MileageEntry, InterventionSheet, InterventionTask, InterventionTaskPart, GaragePhoto, AuditLog,
    InspectionSheet, InspectionTask, InspectionDamage, InspectionWearMeasurement, MaintenanceConfig,
    TechnicalControl, TechnicalControlDefect, TechnicalControlRule, TechnicalControlSignalement,
)
from .fields import Base64ScanField
from .sheet_rules import (
    check_start_mileage, check_start_date_not_future, sheet_mileage_chain, create_mileage_entry,
    sync_sheet_mileage_date,
)
from .alerts import (
    get_config, TASK_STATUS_CHOICES, PLANNING_SOURCE_CHOICES, AXIS_CHOICES, SHEET_KIND_CHOICES, compute_ct_expiry,
    counter_visit_deadline_from, effective_ct_expiry, get_ct_rule, add_months, DASHBOARD_ALERT_LEVEL_CHOICES,
)


class TaskCatalogSerializer(serializers.ModelSerializer):
    class Meta:
        model = TaskCatalog
        fields = ['id', 'name', 'vehicle_types', 'km_periodicity', 'month_periodicity', 'is_critical', 'is_wear_task', 'icon']


class MileageEntrySerializer(serializers.ModelSerializer):
    CONTRACT_SOURCES = {'contract', 'contract_start', 'contract_end'}

    author_display = serializers.SerializerMethodField()
    beneficiary_display = serializers.SerializerMethodField()

    def get_author_display(self, obj):
        return f"{obj.author.first_name} {obj.author.last_name}".strip()

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_beneficiary_display(self, obj):
        if obj.source not in self.CONTRACT_SOURCES or not obj.source_id:
            return None
        contracts_by_id = self.context.get('contracts_by_id')
        if contracts_by_id is not None:
            contract = contracts_by_id.get(obj.source_id)
        else:
            contract = Contract.objects.select_related('beneficiary').filter(pk=obj.source_id).first()
        if contract is None:
            return None
        beneficiary = contract.beneficiary
        return f"{beneficiary.first_name} {beneficiary.last_name}".strip()

    class Meta:
        model = MileageEntry
        fields = ['id', 'value', 'date', 'source', 'source_id', 'author_display',
                  'beneficiary_display', 'is_corrected', 'corrects', 'correction_reason', 'created_at']
        read_only_fields = ['value', 'date', 'source', 'source_id', 'is_corrected', 'corrects', 'correction_reason']


class AuditLogSerializer(serializers.ModelSerializer):
    author_display = serializers.SerializerMethodField()

    def get_author_display(self, obj):
        return f"{obj.author.first_name} {obj.author.last_name}".strip()

    class Meta:
        model = AuditLog
        fields = ['id', 'author_display', 'created_at', 'action', 'field_name', 'old_value', 'new_value']


class MileageCorrectionSerializer(serializers.Serializer):
    entry = serializers.PrimaryKeyRelatedField(queryset=MileageEntry.objects.all())
    value = serializers.IntegerField(min_value=0)
    reason = serializers.CharField()

    def validate(self, attrs):
        entry = attrs['entry']
        vehicle_pk = self.context['vehicle_pk']
        if entry.vehicle_id != int(vehicle_pk):
            raise serializers.ValidationError({'entry': "Cette entrée n'appartient pas à ce véhicule."})
        return attrs


class InterventionTaskPartSerializer(serializers.ModelSerializer):
    class Meta:
        model = InterventionTaskPart
        fields = ['id', 'name', 'unit_price', 'quantity']


class GaragePhotoSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    url = serializers.URLField()


class InterventionTaskSerializer(serializers.ModelSerializer):
    parts = InterventionTaskPartSerializer(many=True, read_only=True)
    photos = serializers.SerializerMethodField()

    @extend_schema_field(GaragePhotoSerializer(many=True))
    def get_photos(self, obj):
        request = self.context.get('request')
        photos = GaragePhoto.objects.filter(
            content_type=ContentType.objects.get_for_model(InterventionTask),
            object_id=obj.pk,
        )
        result = []
        for photo in photos:
            url = photo.image.url
            if request is not None:
                url = request.build_absolute_uri(url)
            result.append({'id': photo.id, 'url': url})
        return result

    class Meta:
        model = InterventionTask
        fields = ['id', 'sheet', 'type', 'catalog_task', 'name', 'description', 'wear_level', 'parts', 'photos']
        read_only_fields = ['sheet']


def _validate_posed_wear(task_type, catalog_task, wear_level):
    """Une pièce posée (tâche d'usure réalisée) ne peut pas être sous le seuil d'alerte d'usure."""
    if task_type != 'done' or catalog_task is None or not catalog_task.is_wear_task or wear_level is None:
        return
    threshold = get_config().wear_alert_threshold
    if wear_level < threshold:
        raise serializers.ValidationError({
            'wear_level': f"Une pièce à {wear_level}/10 ne peut pas être posée : l'état minimum accepté "
                          f"est {threshold}/10 (seuil d'alerte d'usure)."
        })


class MutationInterventionTaskSerializer(serializers.ModelSerializer):
    parts = InterventionTaskPartSerializer(many=True, required=False)
    photos = serializers.ListField(child=Base64ImageField(), required=False, write_only=True)

    class Meta:
        model = InterventionTask
        fields = ['id', 'type', 'catalog_task', 'name', 'description', 'wear_level', 'parts', 'photos']

    def validate(self, attrs):
        if not attrs.get('catalog_task') and not (attrs.get('name') or '').strip():
            raise serializers.ValidationError({'name': "Le nom est requis pour une tâche libre."})
        _validate_posed_wear(attrs.get('type'), attrs.get('catalog_task'), attrs.get('wear_level'))
        return attrs

    def create(self, validated_data):
        parts_data = validated_data.pop('parts', [])
        photos_data = validated_data.pop('photos', [])
        sheet = self.context['sheet']
        with transaction.atomic():
            task = InterventionTask.objects.create(sheet=sheet, **validated_data)
            for part_data in parts_data:
                InterventionTaskPart.objects.create(task=task, **part_data)
            content_type = ContentType.objects.get_for_model(InterventionTask)
            for image in photos_data:
                GaragePhoto.objects.create(image=image, content_type=content_type, object_id=task.pk)
        return task


class UpdateInterventionTaskSerializer(serializers.Serializer):
    name = serializers.CharField(required=False, allow_blank=True)
    description = serializers.CharField(required=False, allow_blank=True)
    wear_level = serializers.IntegerField(required=False, allow_null=True, min_value=0, max_value=10)
    parts = InterventionTaskPartSerializer(many=True, required=False)
    add_photos = serializers.ListField(child=Base64ImageField(), required=False)
    remove_photo_ids = serializers.ListField(child=serializers.IntegerField(), required=False)

    def validate(self, attrs):
        if 'name' in attrs and not attrs['name'].strip() and not self.instance.catalog_task:
            raise serializers.ValidationError({'name': "Le nom est requis pour une tâche libre."})
        if 'wear_level' in attrs:
            _validate_posed_wear(self.instance.type, self.instance.catalog_task, attrs['wear_level'])
        return attrs

    def update(self, instance, validated_data):
        with transaction.atomic():
            if 'parts' in validated_data:
                instance.parts.all().delete()
                for part_data in validated_data['parts']:
                    InterventionTaskPart.objects.create(task=instance, **part_data)
            content_type = ContentType.objects.get_for_model(InterventionTask)
            for photo in GaragePhoto.objects.filter(
                pk__in=validated_data.get('remove_photo_ids', []), content_type=content_type, object_id=instance.pk,
            ):
                photo.image.delete(save=False)
                photo.delete()
            for image in validated_data.get('add_photos', []):
                GaragePhoto.objects.create(image=image, content_type=content_type, object_id=instance.pk)
            for field in ('name', 'description', 'wear_level'):
                if field in validated_data:
                    setattr(instance, field, validated_data[field])
            instance.save()
        return instance


class InterventionSheetSerializer(serializers.ModelSerializer):
    vehicle = VehicleSerializer(read_only=True)
    created_by = UserSerializer(read_only=True)
    tasks = InterventionTaskSerializer(many=True, read_only=True)

    class Meta:
        model = InterventionSheet
        fields = ['id', 'vehicle', 'created_by', 'current_step', 'status', 'start_mileage',
                  'start_date', 'end_date', 'created_at', 'updated_at', 'tasks']


class MutationInterventionSheetSerializer(serializers.ModelSerializer):
    vehicle = serializers.PrimaryKeyRelatedField(queryset=Vehicle.objects.none())

    class Meta:
        model = InterventionSheet
        fields = ['id', 'vehicle', 'current_step', 'status', 'start_mileage', 'start_date', 'end_date']
        read_only_fields = ['status']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        if request is not None:
            user = request.user
            if user.has_perm('garage.view_vehicle'):
                self.fields['vehicle'].queryset = Vehicle.objects.filter(action__in=user.actions.all())
            else:
                self.fields['vehicle'].queryset = Vehicle.objects.filter(action=user.current_action)

    def validate(self, attrs):
        if self.instance:
            if 'vehicle' in attrs and attrs['vehicle'] != self.instance.vehicle:
                raise serializers.ValidationError({
                    'vehicle': "Le véhicule d'une fiche ne peut pas être modifié après sa création."
                })
            if (
                self.instance.status == 'validated'
                and 'start_mileage' in attrs
                and attrs['start_mileage'] != self.instance.start_mileage
            ):
                raise serializers.ValidationError({
                    'start_mileage': "Le kilométrage d'une fiche validée ne peut être modifié que via la "
                                      "correction kilométrique (voir l'historique du véhicule)."
                })
            if (
                self.instance.status == 'validated'
                and 'current_step' in attrs
                and attrs['current_step'] != self.instance.current_step
            ):
                raise serializers.ValidationError({
                    'current_step': "L'étape d'une fiche validée ne peut pas être modifiée."
                })
            # `'start_date' in attrs` et non `effective_start_date` : ce dernier traite un None
            # explicite comme « non fourni » et ne détecterait pas l'effacement.
            if (
                self.instance.status == 'validated'
                and 'start_date' in attrs
                and attrs['start_date'] is None
            ):
                raise serializers.ValidationError({
                    'start_date': "La date de début d'une fiche validée ne peut pas être effacée : "
                                  "elle date les tâches réalisées."
                })
        else:
            vehicle = attrs.get('vehicle')
            if vehicle is not None and InterventionSheet.objects.filter(vehicle=vehicle, status='open').exists():
                raise serializers.ValidationError({
                    'vehicle': "Une fiche d'intervention est déjà ouverte pour ce véhicule."
                })

        start_date = attrs.get('start_date')
        effective_start_date = start_date if start_date is not None else (self.instance.start_date if self.instance else None)

        start_mileage = attrs.get('start_mileage')
        if start_mileage is not None:
            vehicle = attrs.get('vehicle') or (self.instance.vehicle if self.instance else None)
            if vehicle is not None:
                check_start_mileage(vehicle, start_mileage, effective_start_date)

        check_start_date_not_future(start_date)
        today = timezone.localdate()
        end_date = attrs.get('end_date')
        if end_date is not None and end_date > today:
            raise serializers.ValidationError({
                'end_date': "La date de fin ne peut pas être postérieure à aujourd'hui."
            })
        effective_end_date = end_date if end_date is not None else (self.instance.end_date if self.instance else None)
        if (
            (start_date is not None or end_date is not None)
            and effective_start_date is not None
            and effective_end_date is not None
            and effective_end_date < effective_start_date
        ):
            raise serializers.ValidationError({
                'end_date': "La date de fin ne peut pas être antérieure à la date de début."
            })
        return attrs

    def create(self, validated_data):
        validated_data['created_by'] = self.context['request'].user
        validated_data['status'] = 'open'
        validated_data['current_step'] = 1
        return super().create(validated_data)


# ── Fiche de contrôle (story 3.1) ────────────────────────────────────────────

def _photos_of(instance, request):
    photos = GaragePhoto.objects.filter(
        content_type=ContentType.objects.get_for_model(type(instance)), object_id=instance.pk,
    )
    return [
        {'id': photo.id, 'url': request.build_absolute_uri(photo.image.url) if request is not None else photo.image.url}
        for photo in photos
    ]


def _add_photos(instance, images):
    content_type = ContentType.objects.get_for_model(type(instance))
    for image in images:
        GaragePhoto.objects.create(image=image, content_type=content_type, object_id=instance.pk)


def _remove_photos(instance, photo_ids):
    content_type = ContentType.objects.get_for_model(type(instance))
    for photo in GaragePhoto.objects.filter(pk__in=photo_ids, content_type=content_type, object_id=instance.pk):
        photo.image.delete(save=False)
        photo.delete()


def get_measurable_tasks(vehicle):
    """Tâches du catalogue mesurées en contrôle, non archivées et applicables au type du véhicule.

    Filtre du type en Python (comme alerts.py) : le filtre JSON de SQLite est fragile.
    """
    tasks = TaskCatalog.objects.filter(measured_in_inspection=True, archived=False).order_by('name', 'id')
    return [task for task in tasks if vehicle.type in (task.vehicle_types or [])]


class MeasurableTaskSerializer(serializers.ModelSerializer):
    class Meta:
        model = TaskCatalog
        fields = ['id', 'name', 'icon']


class InspectionWearMeasurementSerializer(serializers.ModelSerializer):
    catalog_task_name = serializers.CharField(source='catalog_task.name', read_only=True)
    catalog_task_icon = serializers.ChoiceField(source='catalog_task.icon', choices=TaskCatalog.ICON_CHOICES, read_only=True)

    class Meta:
        model = InspectionWearMeasurement
        fields = ['id', 'catalog_task', 'catalog_task_name', 'catalog_task_icon', 'level']


class InspectionDamageSerializer(serializers.ModelSerializer):
    photos = serializers.SerializerMethodField()

    @extend_schema_field(GaragePhotoSerializer(many=True))
    def get_photos(self, obj):
        return _photos_of(obj, self.context.get('request'))

    class Meta:
        model = InspectionDamage
        fields = ['id', 'sheet', 'description', 'photos']
        read_only_fields = ['sheet']


class InspectionTaskSerializer(serializers.ModelSerializer):
    photos = serializers.SerializerMethodField()
    # `name` est vide pour une tâche du catalogue : libellé lisible même si elle a quitté le catalogue chargé
    catalog_task_name = serializers.CharField(source='catalog_task.name', read_only=True, allow_null=True)

    @extend_schema_field(GaragePhotoSerializer(many=True))
    def get_photos(self, obj):
        return _photos_of(obj, self.context.get('request'))

    class Meta:
        model = InspectionTask
        fields = ['id', 'sheet', 'catalog_task', 'catalog_task_name', 'name', 'description', 'dismissed_at', 'photos']
        read_only_fields = ['sheet', 'dismissed_at']


class MutationInspectionTaskSerializer(serializers.ModelSerializer):
    photos = serializers.ListField(child=Base64ImageField(), required=False, write_only=True)

    class Meta:
        model = InspectionTask
        fields = ['id', 'catalog_task', 'name', 'description', 'photos']

    def validate(self, attrs):
        catalog_task = attrs.get('catalog_task')
        if not catalog_task and not (attrs.get('name') or '').strip():
            raise serializers.ValidationError({'name': "Le nom est requis pour une tâche libre."})
        if catalog_task:
            vehicle = self.context['sheet'].vehicle
            if catalog_task.archived or vehicle.type not in (catalog_task.vehicle_types or []):
                raise serializers.ValidationError({
                    'catalog_task': f"« {catalog_task.name} » n'est pas disponible pour ce véhicule."
                })
            attrs['name'] = ''
        return attrs

    def create(self, validated_data):
        photos = validated_data.pop('photos', [])
        with transaction.atomic():
            task = InspectionTask.objects.create(sheet=self.context['sheet'], **validated_data)
            _add_photos(task, photos)
        return task


class UpdateInspectionTaskSerializer(serializers.Serializer):
    name = serializers.CharField(required=False, allow_blank=True)
    description = serializers.CharField(required=False, allow_blank=True)
    add_photos = serializers.ListField(child=Base64ImageField(), required=False)
    remove_photo_ids = serializers.ListField(child=serializers.IntegerField(), required=False)

    def validate(self, attrs):
        if 'name' in attrs and not attrs['name'].strip() and not self.instance.catalog_task:
            raise serializers.ValidationError({'name': "Le nom est requis pour une tâche libre."})
        return attrs

    def update(self, instance, validated_data):
        with transaction.atomic():
            _remove_photos(instance, validated_data.get('remove_photo_ids', []))
            _add_photos(instance, validated_data.get('add_photos', []))
            for field in ('name', 'description'):
                if field in validated_data:
                    setattr(instance, field, validated_data[field])
            instance.save()
        return instance


class MutationInspectionDamageSerializer(serializers.ModelSerializer):
    photos = serializers.ListField(child=Base64ImageField(), required=False, write_only=True)

    class Meta:
        model = InspectionDamage
        fields = ['id', 'description', 'photos']

    def create(self, validated_data):
        photos = validated_data.pop('photos', [])
        with transaction.atomic():
            damage = InspectionDamage.objects.create(sheet=self.context['sheet'], **validated_data)
            _add_photos(damage, photos)
        return damage


class UpdateInspectionDamageSerializer(serializers.Serializer):
    description = serializers.CharField(required=False)
    add_photos = serializers.ListField(child=Base64ImageField(), required=False)
    remove_photo_ids = serializers.ListField(child=serializers.IntegerField(), required=False)

    def update(self, instance, validated_data):
        with transaction.atomic():
            _remove_photos(instance, validated_data.get('remove_photo_ids', []))
            _add_photos(instance, validated_data.get('add_photos', []))
            if 'description' in validated_data:
                instance.description = validated_data['description']
                instance.save()
        return instance


class InspectionMileageEntrySerializer(serializers.Serializer):
    id = serializers.IntegerField()
    value = serializers.IntegerField()


class VehicleStatusSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=[('available', 'Disponible'), ('maintenance', 'En maintenance')])
    override_reason = serializers.CharField(
        required=False, allow_blank=True, write_only=True, help_text="Raison de l'outrepassement d'un blocage (responsables)",
    )


class InspectionSheetSerializer(serializers.ModelSerializer):
    vehicle = VehicleSerializer(read_only=True)
    created_by = UserSerializer(read_only=True)
    wear_measurements = InspectionWearMeasurementSerializer(many=True, read_only=True)
    damages = InspectionDamageSerializer(many=True, read_only=True)
    tasks = InspectionTaskSerializer(many=True, read_only=True)
    is_expired = serializers.SerializerMethodField()
    expires_at = serializers.SerializerMethodField()
    mileage_entry = serializers.SerializerMethodField()

    def _config(self):
        # self.context est partagé avec le sérialiseur racine : une seule lecture de la config par requête
        if 'maintenance_config' not in self.context:  # setdefault évaluerait get_config() à chaque appel
            self.context['maintenance_config'] = get_config()
        return self.context['maintenance_config']

    @extend_schema_field(InspectionMileageEntrySerializer(allow_null=True))
    def get_mileage_entry(self, obj):
        """Relevé km courant (non corrigé) de la fiche validée : celui que la correction kilométrique vise."""
        view = self.context.get('view')
        if obj.status != 'validated' or (view is not None and view.action == 'list'):
            return None  # liste : non calculé (≥ 2 requêtes par fiche), seul le détail s'en sert
        chain = sheet_mileage_chain('inspection', obj.id)
        return {'id': chain[-1].id, 'value': chain[-1].value} if chain else None

    def get_is_expired(self, obj) -> bool:
        return obj.is_expired(self._config())

    def get_expires_at(self, obj) -> serializers.DateTimeField(allow_null=True):
        return obj.expires_at(self._config()) if obj.status == 'open' else None

    class Meta:
        model = InspectionSheet
        fields = ['id', 'vehicle', 'created_by', 'current_step', 'status', 'start_mileage', 'start_date',
                  'oil_ok', 'coolant_ok', 'washer_ok', 'lights_ok', 'lights_notes', 'road_test_done',
                  'road_test_notes', 'validated_at', 'created_at', 'updated_at', 'is_expired', 'expires_at',
                  'mileage_entry', 'wear_measurements', 'damages', 'tasks']
        read_only_fields = ['validated_at']


class MutationWearMeasurementSerializer(serializers.ModelSerializer):
    class Meta:
        model = InspectionWearMeasurement
        fields = ['catalog_task', 'level']
        validators = []  # l'unicité (fiche, tâche) est contrôlée dans la fiche


def check_measurements_complete(measurements):
    """En PATCH (partial), DRF dispense les champs imbriqués d'être renseignés : on les exige ici."""
    if any('catalog_task' not in m or 'level' not in m for m in measurements):
        raise serializers.ValidationError({
            'wear_measurements': "Chaque mesure doit indiquer la tâche et un niveau d'usure."
        })


def check_measurements(vehicle, measurements, unchanged_ids=frozenset()):
    """Chaque mesure doit viser une tâche mesurée en contrôle, applicable au véhicule, une seule fois.

    `unchanged_ids` : tâches dont la mesure est déjà enregistrée à l'identique, dispensées du contrôle
    d'éligibilité (une tâche archivée depuis ne doit pas bloquer l'édition de la fiche).
    """
    allowed_ids = {task.id for task in get_measurable_tasks(vehicle)}
    seen = set()
    for measurement in measurements:
        task = measurement['catalog_task']
        if task.id not in allowed_ids and task.id not in unchanged_ids:
            raise serializers.ValidationError({
                'wear_measurements': f"« {task.name} » ne peut pas être mesurée en contrôle pour ce véhicule."
            })
        if task.id in seen:
            raise serializers.ValidationError({
                'wear_measurements': f"« {task.name} » est mesurée plusieurs fois."
            })
        seen.add(task.id)


class MutationInspectionSheetSerializer(serializers.ModelSerializer):
    vehicle = serializers.PrimaryKeyRelatedField(queryset=Vehicle.objects.none())
    current_step = serializers.IntegerField(min_value=1, max_value=7, required=False)
    wear_measurements = MutationWearMeasurementSerializer(many=True, required=False)

    class Meta:
        model = InspectionSheet
        fields = ['id', 'vehicle', 'current_step', 'status', 'start_mileage', 'start_date', 'oil_ok', 'coolant_ok',
                  'washer_ok', 'lights_ok', 'lights_notes', 'road_test_done', 'road_test_notes',
                  'wear_measurements']
        read_only_fields = ['status']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        if request is not None and request.user.is_authenticated:  # anonyme : génération du schéma OpenAPI
            user = request.user
            if user.has_perm('garage.view_vehicle'):
                self.fields['vehicle'].queryset = Vehicle.objects.filter(action__in=user.get_actions())
            else:
                self.fields['vehicle'].queryset = Vehicle.objects.filter(action=user.current_action)

    def validate(self, attrs):
        validated = self.instance is not None and self.instance.status == 'validated'
        if self.instance:
            if 'vehicle' in attrs and attrs['vehicle'] != self.instance.vehicle:
                raise serializers.ValidationError({
                    'vehicle': "Le véhicule d'une fiche ne peut pas être modifié après sa création."
                })
            if validated and 'start_mileage' in attrs and attrs['start_mileage'] != self.instance.start_mileage:
                raise serializers.ValidationError({
                    'start_mileage': "Le kilométrage d'une fiche validée ne peut être modifié que via la "
                                      "correction kilométrique (voir l'historique du véhicule)."
                })
            if validated and 'current_step' in attrs and attrs['current_step'] != self.instance.current_step:
                raise serializers.ValidationError({
                    'current_step': "L'étape d'une fiche validée ne peut pas être modifiée."
                })
            if validated and 'start_date' in attrs and attrs['start_date'] is None:
                raise serializers.ValidationError({
                    'start_date': "La date de début d'une fiche validée ne peut pas être effacée."
                })
        else:
            self._check_no_open_sheet(attrs.get('vehicle'))

        vehicle = attrs.get('vehicle') or (self.instance.vehicle if self.instance else None)
        start_date = attrs.get('start_date')
        if start_date is not None:
            effective_start_date = start_date
        else:
            effective_start_date = self.instance.start_date if self.instance else timezone.localdate()
        start_mileage = attrs.get('start_mileage', self.instance.start_mileage if self.instance else None)
        if start_mileage is not None and vehicle is not None and ('start_mileage' in attrs or 'start_date' in attrs):
            check_start_mileage(vehicle, start_mileage, effective_start_date)
        check_start_date_not_future(start_date)
        if 'wear_measurements' in attrs and vehicle is not None:
            check_measurements_complete(attrs['wear_measurements'])
            unchanged_ids = set()
            if self.instance:
                existing = {(m.catalog_task_id, m.level) for m in self.instance.wear_measurements.all()}
                unchanged_ids = {
                    m['catalog_task'].id for m in attrs['wear_measurements']
                    if (m['catalog_task'].id, m['level']) in existing
                }
            if validated:
                kept = {m['catalog_task'].id for m in attrs['wear_measurements']}
                removed = [m.catalog_task.name for m in self.instance.wear_measurements.all()
                           if m.catalog_task_id not in kept]
                if removed:
                    raise serializers.ValidationError({
                        'wear_measurements': f"La mesure « {removed[0]} » ne peut pas être retirée d'une fiche validée."
                    })
            check_measurements(vehicle, attrs['wear_measurements'], unchanged_ids)
        return attrs

    @staticmethod
    def _check_no_open_sheet(vehicle):
        if vehicle is None:
            return
        config = get_config()
        open_sheets = InspectionSheet.objects.filter(vehicle=vehicle, status='open')
        if any(not sheet.is_expired(config) for sheet in open_sheets):
            raise serializers.ValidationError({'vehicle': "Une fiche de contrôle est déjà ouverte pour ce véhicule."})

    def create(self, validated_data):
        measurements = validated_data.pop('wear_measurements', [])
        validated_data['created_by'] = self.context['request'].user
        validated_data['status'] = 'open'
        validated_data.setdefault('current_step', 1)
        if validated_data.get('start_date') is None:
            validated_data['start_date'] = timezone.localdate()
        with transaction.atomic():
            # Verrou sur le véhicule : deux créations simultanées ne peuvent pas ouvrir deux fiches.
            vehicle = Vehicle.objects.select_for_update().get(pk=validated_data['vehicle'].pk)
            self._check_no_open_sheet(vehicle)
            sheet = super().create(validated_data)
            self._replace_measurements(sheet, measurements)
        return sheet

    def update(self, instance, validated_data):
        measurements = validated_data.pop('wear_measurements', None)
        with transaction.atomic():
            sheet = super().update(instance, validated_data)
            if measurements is not None:
                self._replace_measurements(sheet, measurements)
        return sheet

    @staticmethod
    def _replace_measurements(sheet, measurements):
        sheet.wear_measurements.all().delete()
        InspectionWearMeasurement.objects.bulk_create(
            InspectionWearMeasurement(sheet=sheet, catalog_task=m['catalog_task'], level=m['level'])
            for m in measurements
        )


class TechnicalControlRuleSerializer(serializers.ModelSerializer):
    class Meta:
        model = TechnicalControlRule
        fields = ['vehicle_type', 'required', 'periodicity_months']


class MaintenanceConfigSerializer(serializers.ModelSerializer):
    ct_rules = serializers.SerializerMethodField()

    @extend_schema_field(TechnicalControlRuleSerializer(many=True))
    def get_ct_rules(self, obj):
        return TechnicalControlRuleSerializer(TechnicalControlRule.objects.all(), many=True).data

    class Meta:
        model = MaintenanceConfig
        fields = ['wear_alert_threshold', 'wear_critical_threshold', 'inspection_edit_days', 'ct_alert_days',
                  'ct_major_defects_block', 'ct_rules']


# ── Synthèse d'entretien (story 2.10) — sérialiseurs de réponse uniquement ────

class MaintenanceKmAxisSerializer(serializers.Serializer):
    lifespan = serializers.IntegerField()
    due = serializers.IntegerField()
    remaining = serializers.IntegerField()
    progress = serializers.FloatField()
    soon = serializers.IntegerField(allow_null=True)


class MaintenanceMonthsAxisSerializer(serializers.Serializer):
    lifespan = serializers.IntegerField()
    due = serializers.DateField()
    remaining_days = serializers.IntegerField()
    progress = serializers.FloatField()
    soon = serializers.IntegerField(allow_null=True)


class MaintenanceRealizationSerializer(serializers.Serializer):
    sheet_id = serializers.IntegerField()
    task_id = serializers.IntegerField()
    date = serializers.DateField()
    km = serializers.IntegerField(allow_null=True)
    wear_level = serializers.IntegerField(allow_null=True)


class MaintenanceSignalementSerializer(serializers.Serializer):
    task_id = serializers.IntegerField()
    sheet_id = serializers.IntegerField()
    sheet_kind = serializers.ChoiceField(choices=SHEET_KIND_CHOICES)
    sheet_date = serializers.DateField()
    catalog_task_id = serializers.IntegerField(allow_null=True)
    name = serializers.CharField()
    description = serializers.CharField(allow_blank=True)
    source = serializers.ChoiceField(choices=PLANNING_SOURCE_CHOICES)
    author_display = serializers.CharField(allow_blank=True)
    photos = serializers.SerializerMethodField()

    @extend_schema_field(serializers.ListField(child=serializers.URLField()))
    def get_photos(self, obj):
        request = self.context.get('request')
        return [request.build_absolute_uri(url) if request is not None else url for url in obj['photos']]


class MaintenancePeriodicitySerializer(serializers.Serializer):
    km = serializers.IntegerField(allow_null=True)
    months = serializers.IntegerField(allow_null=True)


class MaintenanceMeasurementSerializer(serializers.Serializer):
    sheet_id = serializers.IntegerField()
    date = serializers.DateField()
    km = serializers.IntegerField(allow_null=True)
    level = serializers.IntegerField()


class MaintenanceTaskSerializer(serializers.Serializer):
    catalog_task_id = serializers.IntegerField()
    name = serializers.CharField()
    icon = serializers.ChoiceField(choices=TaskCatalog.ICON_CHOICES)
    periodicity = MaintenancePeriodicitySerializer()
    is_critical = serializers.BooleanField()
    is_wear_task = serializers.BooleanField()
    status = serializers.ChoiceField(choices=TASK_STATUS_CHOICES)
    source = serializers.ChoiceField(choices=PLANNING_SOURCE_CHOICES, allow_null=True)
    last_realization = MaintenanceRealizationSerializer(allow_null=True)
    last_measurement = MaintenanceMeasurementSerializer(allow_null=True)
    measure_prevails = serializers.BooleanField()
    km = MaintenanceKmAxisSerializer(allow_null=True)
    months = MaintenanceMonthsAxisSerializer(allow_null=True)
    main_axis = serializers.ChoiceField(choices=AXIS_CHOICES, allow_null=True)
    signalements = MaintenanceSignalementSerializer(many=True)


class MaintenanceOtherWorkSerializer(serializers.Serializer):
    key = serializers.CharField()
    catalog_task_id = serializers.IntegerField(allow_null=True)
    name = serializers.CharField()
    icon = serializers.ChoiceField(choices=TaskCatalog.ICON_CHOICES, allow_null=True)
    sheet_id = serializers.IntegerField()
    task_id = serializers.IntegerField()
    date = serializers.DateField()
    km = serializers.IntegerField(allow_null=True)
    wear_level = serializers.IntegerField(allow_null=True)


class MaintenanceSheetSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    status = serializers.ChoiceField(choices=InterventionSheet.STATUS_CHOICES)
    start_date = serializers.DateField(allow_null=True)
    end_date = serializers.DateField(allow_null=True)
    start_mileage = serializers.IntegerField(allow_null=True)
    created_by_display = serializers.CharField()
    done_count = serializers.IntegerField()
    planned_count = serializers.IntegerField()


class MaintenanceCountsSerializer(serializers.Serializer):
    overdue = serializers.IntegerField()
    to_plan = serializers.IntegerField()
    up_to_date = serializers.IntegerField()
    not_recorded = serializers.IntegerField()
    other_work = serializers.IntegerField()
    sheets = serializers.IntegerField()


class MaintenanceSummarySerializer(serializers.Serializer):
    vehicle_id = serializers.IntegerField()
    current_km = serializers.IntegerField()
    today = serializers.DateField()
    tasks = MaintenanceTaskSerializer(many=True)
    signalements = MaintenanceSignalementSerializer(many=True)
    other_work = MaintenanceOtherWorkSerializer(many=True)
    sheets = MaintenanceSheetSerializer(many=True)
    counts = MaintenanceCountsSerializer()


# ── Contrôles techniques (story 4.1) ─────────────────────────────────────────

def can_edit_technical_control(user, control):
    """Auteur qui peut ajouter des CT, ou détenteur de change_technicalcontrol (D9). Aucune condition de groupe."""
    if user.has_perm('garage.change_technicalcontrol'):
        return True
    return control.created_by_id == user.id and user.has_perm('garage.add_technicalcontrol')


class TechnicalControlSignalementSerializer(serializers.ModelSerializer):
    # id facultatif en écriture : un signalement envoyé avec son id est conservé tel quel (il ne change plus)
    id = serializers.IntegerField(required=False)
    # Toutes les tâches : une tâche archivée depuis reste acceptée sur un signalement déjà enregistré (sinon le CT ne
    # se modifierait plus) ; un nouveau signalement est contrôlé dans _check_defects (non archivée, applicable).
    catalog_task = serializers.PrimaryKeyRelatedField(queryset=TaskCatalog.objects.all(), required=False, allow_null=True)
    catalog_task_name = serializers.CharField(source='catalog_task.name', read_only=True, default=None)
    name = serializers.CharField(required=False, allow_blank=True, max_length=255)

    class Meta:
        model = TechnicalControlSignalement
        fields = ['id', 'catalog_task', 'catalog_task_name', 'name', 'dismissed_at']
        read_only_fields = ['dismissed_at']


class TechnicalControlDefectSerializer(serializers.ModelSerializer):
    # id facultatif en écriture : une défaillance envoyée avec son id est mise à jour (story 4.2, D7)
    id = serializers.IntegerField(required=False)
    # Absent d'une défaillance existante : ses signalements restent inchangés
    signalements = TechnicalControlSignalementSerializer(many=True, required=False)

    class Meta:
        model = TechnicalControlDefect
        fields = ['id', 'severity', 'label', 'code', 'signalements']

    # Règles qui dépendent de la défaillance existante (PATCH partiel) : MutationTechnicalControlSerializer._check_defects


class TechnicalControlDefectCountsSerializer(serializers.Serializer):
    critical = serializers.IntegerField()
    major = serializers.IntegerField()
    minor = serializers.IntegerField()


class TechnicalControlLinkSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    date = serializers.DateField()
    result = serializers.ChoiceField(choices=TechnicalControl.RESULT_CHOICES)


class TechnicalControlScanSerializer(serializers.Serializer):
    url = serializers.CharField()
    kind = serializers.ChoiceField(choices=[('pdf', 'PDF'), ('image', 'Photo')])
    size = serializers.IntegerField(allow_null=True)


class TechnicalControlSerializer(serializers.ModelSerializer):
    created_by = UserSerializer(read_only=True)
    defects = TechnicalControlDefectSerializer(many=True, read_only=True)
    defect_counts = serializers.SerializerMethodField()
    original = serializers.SerializerMethodField()
    counter_visit = serializers.SerializerMethodField()
    scan = serializers.SerializerMethodField()
    can_edit = serializers.SerializerMethodField()
    mileage_entry = serializers.SerializerMethodField()
    expiry_date = serializers.SerializerMethodField()

    @extend_schema_field(serializers.DateField(allow_null=True))
    def get_expiry_date(self, obj):
        """Date en vigueur (recalculée avec la règle actuelle si elle était calculée) ; règles lues une fois par requête."""
        if 'ct_rules' not in self.context:
            self.context['ct_rules'] = list(TechnicalControlRule.objects.all())
        expiry = effective_ct_expiry(obj, get_ct_rule(obj.vehicle.type, self.context['ct_rules']))
        return expiry.isoformat() if expiry else None

    @extend_schema_field(TechnicalControlDefectCountsSerializer)
    def get_defect_counts(self, obj):
        counts = {'critical': 0, 'major': 0, 'minor': 0}
        for defect in obj.defects.all():
            counts[defect.severity] += 1
        return counts

    @extend_schema_field(TechnicalControlLinkSerializer(allow_null=True))
    def get_original(self, obj):
        original = obj.original
        return TechnicalControlLinkSerializer(original).data if original else None

    @extend_schema_field(TechnicalControlLinkSerializer(allow_null=True))
    def get_counter_visit(self, obj):
        """Dernière contre-visite rattachée à ce CT (null s'il n'en a pas)."""
        follow = max(obj.counter_visits.all(), key=lambda cv: (cv.date, cv.id), default=None)
        return TechnicalControlLinkSerializer(follow).data if follow else None

    @extend_schema_field(TechnicalControlScanSerializer)
    def get_scan(self, obj):
        """Lien signé et temporaire (stockage protégé, v1.10.6) : jamais exposé hors de ce serializer."""
        request = self.context.get('request')
        url = obj.scan.url
        try:
            size = obj.scan.size
        except OSError:
            size = None
        return {
            'url': request.build_absolute_uri(url) if request is not None else url,
            'kind': 'pdf' if obj.scan.name.lower().endswith('.pdf') else 'image',
            'size': size,
        }

    def get_can_edit(self, obj) -> bool:
        request = self.context.get('request')
        return request is not None and can_edit_technical_control(request.user, obj)

    @extend_schema_field(InspectionMileageEntrySerializer(allow_null=True))
    def get_mileage_entry(self, obj):
        """Relevé km courant (non corrigé) du contrôle, visé par la correction kilométrique (détail seulement)."""
        view = self.context.get('view')
        if view is not None and view.action == 'list':
            return None
        chain = sheet_mileage_chain('technical_control', obj.id)
        return {'id': chain[-1].id, 'value': chain[-1].value} if chain else None

    class Meta:
        model = TechnicalControl
        fields = ['id', 'vehicle', 'created_by', 'kind', 'original', 'counter_visit', 'date', 'result',
                  'expiry_date', 'expiry_date_source', 'mileage', 'mileage_entry', 'plate_read', 'center',
                  'report_number', 'scan', 'defects', 'defect_counts', 'can_edit', 'created_at', 'updated_at']


class MutationTechnicalControlSerializer(serializers.ModelSerializer):
    vehicle = serializers.PrimaryKeyRelatedField(queryset=Vehicle.objects.none())
    original = serializers.PrimaryKeyRelatedField(
        queryset=TechnicalControl.objects.none(), required=False, allow_null=True,
    )
    scan = Base64ScanField(required=False, allow_null=True)
    defects = TechnicalControlDefectSerializer(many=True, required=False)

    class Meta:
        model = TechnicalControl
        fields = ['id', 'vehicle', 'kind', 'original', 'date', 'result', 'expiry_date', 'mileage', 'plate_read',
                  'center', 'report_number', 'scan', 'defects']

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get('request')
        if request is not None and request.user.is_authenticated:  # anonyme : génération du schéma OpenAPI
            user = request.user
            if user.has_perm('garage.view_vehicle'):
                vehicles = Vehicle.objects.filter(action__in=user.get_actions())
            else:
                vehicles = Vehicle.objects.filter(action=user.current_action)
            self.fields['vehicle'].queryset = vehicles
            self.fields['original'].queryset = TechnicalControl.objects.select_related('vehicle').filter(
                vehicle__in=vehicles,
            )

    def validate(self, attrs):
        instance = self.instance
        if instance is not None:
            if 'vehicle' in attrs and attrs['vehicle'] != instance.vehicle:
                raise serializers.ValidationError({
                    'vehicle': "Le véhicule d'un contrôle technique ne peut pas être modifié."
                })
            if 'mileage' in attrs and attrs['mileage'] != instance.mileage:
                raise serializers.ValidationError({
                    'mileage': "Le kilométrage d'un contrôle technique ne peut être modifié que via la "
                               "correction kilométrique (voir l'historique du véhicule)."
                })
            if 'scan' in attrs and attrs['scan'] is None:
                raise serializers.ValidationError({'scan': "Le scan du PV ne peut pas être retiré, seulement remplacé."})
        else:
            if attrs.get('scan') is None:
                raise serializers.ValidationError({'scan': "Le scan du procès-verbal est obligatoire."})
            for field in ('date', 'result', 'mileage'):
                if attrs.get(field) is None:
                    raise serializers.ValidationError({field: "Ce champ est obligatoire."})

        def current(field, default=None):
            return attrs[field] if field in attrs else getattr(instance, field, default)

        vehicle = current('vehicle')
        kind = current('kind', 'periodic')
        control_date = current('date')
        if kind == 'counter_visit':
            original = current('original')
            if original is None:
                raise serializers.ValidationError({'original': "Une contre-visite doit désigner son CT d'origine."})
            if (original.vehicle_id != vehicle.id or original.kind != 'periodic' or original.result == 'favorable'
                    or (instance is not None and original.pk == instance.pk)):
                raise serializers.ValidationError({
                    'original': "Le CT d'origine doit être un CT périodique défavorable du même véhicule."
                })
            if control_date < original.date:
                raise serializers.ValidationError({
                    'date': "La date de la contre-visite ne peut pas précéder celle du CT d'origine."
                })
            if control_date > counter_visit_deadline_from(original.date):
                raise serializers.ValidationError({
                    'date': "Le délai de 2 mois pour la contre-visite est dépassé : un nouveau contrôle technique "
                            "complet est nécessaire. Enregistrez-le comme un CT périodique."
                })
            if current('result') == 'favorable' and original.counter_visits.filter(result='favorable').exclude(
                    pk=getattr(instance, 'pk', None)).exists():
                raise serializers.ValidationError({'original': "Ce CT a déjà une contre-visite favorable."})
        else:
            attrs['original'] = None
        if instance is not None and instance.kind == 'periodic':
            self._check_counter_visits_kept(instance, kind, current('result'), control_date)
        # En modification, chaque contrôle ne porte que sur les champs envoyés : l'étape « suivi d'entretien » n'envoie
        # que les défaillances, et un CT enregistré avant ces règles ne doit pas devenir impossible à modifier.
        def sent(*fields):
            return instance is None or any(field in attrs for field in fields)
        if sent('expiry_date', 'date', 'result'):
            self._check_expiry_date(attrs, instance, current('result'), control_date)
        if sent('plate_read'):
            self._check_plate(current('plate_read', ''), vehicle)
        if sent('kind', 'date', 'report_number'):
            self._check_duplicate(instance, vehicle, kind, control_date, current('report_number', ''))
        if 'defects' in attrs:
            self._check_defects(attrs['defects'], instance, vehicle)

        check_start_date_not_future(attrs.get('date'), field='date', label="La date du contrôle technique")
        if instance is None:
            check_start_mileage(vehicle, attrs['mileage'], control_date, field='mileage')
        elif 'date' in attrs and attrs['date'] != instance.date:
            check_start_mileage(vehicle, instance.mileage, control_date, field='date')
        return attrs

    @staticmethod
    def _check_counter_visits_kept(instance, kind, result, control_date):
        """Un CT qui a des contre-visites reste un CT périodique défavorable, daté dans leur délai de 2 mois."""
        counter_visits = list(instance.counter_visits.all())
        if not counter_visits:
            return
        if kind != 'periodic' or result == 'favorable':
            raise serializers.ValidationError({
                'result' if kind == 'periodic' else 'kind':
                    "Ce CT a des contre-visites : il doit rester un CT périodique défavorable."
            })
        if any(cv.date < control_date or cv.date > counter_visit_deadline_from(control_date) for cv in counter_visits):
            raise serializers.ValidationError({
                'date': "Ses contre-visites doivent rester dans les 2 mois qui suivent la date du CT."
            })

    @staticmethod
    def _check_plate(plate, vehicle):
        """Immatriculation lue sur le PV obligatoire et identique à celle du véhicule : on n'enregistre jamais le PV
        d'un autre véhicule (décision de Simon du 2026-12-12). Comparaison sans blancs (espaces insécables compris) ni
        tirets, en majuscules : la même règle que le formulaire (`platesDiffer`)."""
        def normalize(value):
            return re.sub(r'[\s-]', '', value or '').upper()
        if not normalize(plate):
            raise serializers.ValidationError({'plate_read': "L'immatriculation lue sur le PV est obligatoire."})
        if normalize(plate) != normalize(vehicle.imat):
            raise serializers.ValidationError({
                'plate_read': f"L'immatriculation du PV ne correspond pas à celle du véhicule ({vehicle.imat}) : "
                              "ce PV n'est pas celui de ce véhicule."
            })

    @staticmethod
    def _check_duplicate(instance, vehicle, kind, control_date, report_number):
        """Le même CT n'est pas enregistré deux fois : même genre à la même date, ou même n° de PV, sur ce véhicule."""
        others = TechnicalControl.objects.filter(vehicle=vehicle).exclude(pk=getattr(instance, 'pk', None))
        if others.filter(kind=kind, date=control_date).exists():
            label = 'Une contre-visite est déjà enregistrée' if kind == 'counter_visit' else 'Un CT est déjà enregistré'
            raise serializers.ValidationError({'date': f"{label} à cette date pour ce véhicule."})
        if (report_number or '').strip() and others.filter(report_number__iexact=report_number.strip()).exists():
            raise serializers.ValidationError({'report_number': "Ce n° de PV est déjà enregistré pour ce véhicule."})

    @staticmethod
    def _check_expiry_date(attrs, instance, result, control_date):
        """Une date de validité lue sur le PV (A) ne peut pas précéder la date du contrôle, ni tomber moins de 6 mois
        après : impossible pour un CT favorable (le plus souvent une erreur de lecture du PV)."""
        if result != 'favorable':
            return
        if 'expiry_date' in attrs:
            expiry = attrs['expiry_date']
        elif instance is not None and instance.expiry_date_source == 'read':
            expiry = instance.expiry_date
        else:
            expiry = None
        if expiry is not None and control_date is not None and expiry < control_date:
            raise serializers.ValidationError({
                'expiry_date': "La date limite de validité ne peut pas précéder la date du contrôle."
            })
        if expiry is not None and control_date is not None and expiry < add_months(control_date, 6):
            raise serializers.ValidationError({
                'expiry_date': "Cette date limite de validité est incohérente pour un CT favorable (moins de 6 mois "
                               "après le contrôle) : vérifiez la date lue sur le PV, ou utilisez la date calculée."
            })

    def _apply_expiry(self, validated_data):
        """Date limite (D4) : calculée si absente ou égale au calcul, sinon gardée telle que lue sur le PV."""
        instance = self.instance

        def current(field):
            return validated_data[field] if field in validated_data else getattr(instance, field, None)

        vehicle, original = current('vehicle'), current('original')
        rule = TechnicalControlRule.objects.filter(vehicle_type=vehicle.type).first()
        computed = compute_ct_expiry(
            current('kind') or 'periodic', current('date'), current('result'), original.date if original else None, rule,
        )
        if current('result') != 'favorable':
            sent = None  # S et R : délai légal, toujours calculé (décision du 2026-12-06)
        elif 'expiry_date' in validated_data:
            sent = validated_data['expiry_date']
        elif instance is not None and instance.expiry_date_source == 'read':
            sent = instance.expiry_date
        else:
            sent = None
        if sent is None or sent == computed:
            validated_data['expiry_date'], validated_data['expiry_date_source'] = computed, 'computed'
        else:
            validated_data['expiry_date'], validated_data['expiry_date_source'] = sent, 'read'

    @staticmethod
    def _check_defects(defects, instance, vehicle):
        """Défaillances en PATCH (D7) : ids de ce CT seulement ; un signalement créé ne change plus, mais se retire
        (décision de Simon du 2026-12-12). Un signalement porte une tâche du catalogue ou, par choix explicite, un nom
        de tâche libre."""
        existing = {d.id: d for d in instance.defects.prefetch_related('signalements')} if instance is not None else {}
        sent_ids = set()
        for defect in defects:
            defect_id = defect.get('id')
            current = None
            if defect_id is not None:
                if defect_id not in existing:
                    raise serializers.ValidationError({'defects': f"La défaillance {defect_id} n'appartient pas à ce contrôle."})
                if defect_id in sent_ids:
                    raise serializers.ValidationError({'defects': f"La défaillance {defect_id} est envoyée deux fois."})
                sent_ids.add(defect_id)
                current = existing[defect_id]
            elif not defect.get('severity') or not (defect.get('label') or '').strip():
                raise serializers.ValidationError({'defects': "Une nouvelle défaillance doit avoir une gravité et un libellé."})
            # Valeurs effectives : un PATCH partiel peut omettre des champs d'une défaillance existante
            severity = defect.get('severity', getattr(current, 'severity', None))
            saved = {sig.id: sig for sig in current.signalements.all()} if current is not None else {}
            sent = defect.get('signalements')
            if sent is None:
                sent = [{'id': sig_id} for sig_id in saved]
            if sent and severity == 'minor':
                raise serializers.ValidationError({
                    'defects': "Seule une défaillance majeure ou critique peut porter un signalement."
                })
            kept, tasks = set(), set()
            for sig in sent:
                sig_id = sig.get('id')
                if sig_id is not None:
                    if sig_id not in saved or sig_id in kept:
                        raise serializers.ValidationError({'defects': f"Le signalement {sig_id} n'appartient pas à cette défaillance."})
                    kept.add(sig_id)
                    task = saved[sig_id].catalog_task
                    if ('catalog_task' in sig and sig['catalog_task'] != task) \
                            or ('name' in sig and (sig['name'] or '').strip() != saved[sig_id].name):
                        # Changer la tâche clôturerait ou rouvrirait le signalement après coup
                        raise serializers.ValidationError({'defects': "Un signalement déjà créé ne peut pas être modifié."})
                else:
                    task, name = sig.get('catalog_task'), (sig.get('name') or '').strip()
                    if task is None and not name:
                        raise serializers.ValidationError({
                            'defects': "Choisissez une tâche du catalogue, ou nommez la tâche d'un signalement libre."
                        })
                    if task is not None and name:
                        raise serializers.ValidationError({
                            'defects': "Un signalement porte une tâche du catalogue ou un nom de tâche libre, pas les deux."
                        })
                    if task is not None and task.archived:
                        raise serializers.ValidationError({'defects': f"La tâche « {task.name} » est archivée."})
                    if task is not None and vehicle.type not in (task.vehicle_types or []):
                        raise serializers.ValidationError({
                            'defects': f"La tâche « {task.name} » ne s'applique pas à ce type de véhicule."
                        })
                if task is not None:
                    if task.id in tasks:
                        raise serializers.ValidationError({'defects': f"La tâche « {task.name} » est choisie deux fois."})
                    tasks.add(task.id)
            for sig_id, sig in saved.items():
                # Un signalement écarté non renvoyé reste attaché à la défaillance : sa tâche ne peut pas être reprise
                if sig_id not in kept and sig.dismissed_at is not None and sig.catalog_task_id in tasks:
                    raise serializers.ValidationError({
                        'defects': f"La tâche « {sig.catalog_task.name} » a déjà un signalement écarté sur cette défaillance."
                    })

    @staticmethod
    def _sync_defects(control, defects):
        """Met à jour par id, crée les nouvelles, supprime les absentes ; crée les nouveaux signalements et supprime
        ceux qui ne sont plus envoyés. Un signalement écarté n'est jamais supprimé : retiré ou privé de sa défaillance,
        il reste (sans défaillance) comme trace de l'écartement."""
        existing = {d.id: d for d in control.defects.all()}
        kept = set()
        fields = ['severity', 'label', 'code']
        for data in defects:
            data = dict(data)
            defect_id = data.pop('id', None)
            signalements = data.pop('signalements', None)
            if defect_id is not None and defect_id in existing:
                defect = existing[defect_id]
                for field in fields:
                    if field in data:
                        setattr(defect, field, data[field])
                defect.save(update_fields=fields)
                kept.add(defect_id)
            else:
                defect = TechnicalControlDefect.objects.create(technical_control=control, **data)
            if signalements is not None and defect_id is not None:
                kept_signalements = [sig['id'] for sig in signalements if sig.get('id') is not None]
                defect.signalements.exclude(id__in=kept_signalements).filter(dismissed_at__isnull=True).delete()
            for sig in signalements or []:
                if sig.get('id') is None:
                    task = sig.get('catalog_task')
                    TechnicalControlSignalement.objects.create(
                        technical_control=control, defect=defect, catalog_task=task,
                        name='' if task else (sig.get('name') or '').strip(),
                    )
        removed = control.defects.exclude(id__in=kept).filter(id__in=existing.keys())
        TechnicalControlSignalement.objects.filter(defect__in=removed, dismissed_at__isnull=True).delete()
        removed.delete()

    def create(self, validated_data):
        defects = validated_data.pop('defects', [])
        user = self.context['request'].user
        validated_data['created_by'] = user
        self._apply_expiry(validated_data)
        written = []
        try:
            with transaction.atomic():
                control = super().create(validated_data)
                written.append(control.scan)
                entry, self.warnings = create_mileage_entry(
                    control.vehicle, control.mileage, control.date, 'technical_control', control.id, user,
                )
                control.mileage_entry = entry
                control.save(update_fields=['mileage_entry'])
                self._sync_defects(control, defects)
        except Exception:
            self._delete_files(written)
            raise
        return control

    @staticmethod
    def _delete_files(files):
        """Retire du stockage les scans écrits par une transaction annulée (sinon orphelins)."""
        for file in files:
            if file.name:
                file.storage.delete(file.name)

    def update(self, instance, validated_data):
        defects = validated_data.pop('defects', None)
        old_date, old_scan_name, storage = instance.date, instance.scan.name, instance.scan.storage
        new_scan = validated_data.get('scan')
        self._apply_expiry(validated_data)
        written = []
        try:
            with transaction.atomic():
                control = super().update(instance, validated_data)
                if new_scan is not None and control.scan.name != old_scan_name:
                    written.append(control.scan)
                if control.date != old_date:
                    sync_sheet_mileage_date(control, 'technical_control', control.date)
                if defects is not None:
                    self._sync_defects(control, defects)
                if written and old_scan_name:
                    transaction.on_commit(lambda: storage.delete(old_scan_name))
        except Exception:
            self._delete_files(written)
            raise
        self.warnings = []
        return control


# ── Outrepassement d'un blocage (story 4.3) ──────────────────────────────────

class BlockingConditionSerializer(serializers.Serializer):
    key = serializers.CharField()
    code = serializers.CharField()
    label = serializers.CharField()
    action = serializers.CharField()
    overridable = serializers.BooleanField()


# ── Avertissement à la validation d'une fiche (story 4.6) ────────────────────

class ValidateSheetSerializer(serializers.Serializer):
    confirmed_conditions = serializers.ListField(
        child=serializers.CharField(), required=False,
        help_text="Clés (`key`) des conditions bloquantes montrées au garagiste par une première réponse "
                  "requires_confirmation. La fiche n'est validée que si elles sont exactement les conditions actives ; "
                  "sinon, nouvelle demande de confirmation avec la liste à jour.",
    )


class ValidateInterventionSheetSerializer(ValidateSheetSerializer):
    """Corps de validate/ d'une intervention (schéma) : le contenu de la fiche, enregistré dans la même transaction que la
    validation et contrôlé par MutationInterventionSheetSerializer, puis la confirmation."""
    current_step = serializers.IntegerField(required=False)
    start_mileage = serializers.IntegerField(required=False)
    start_date = serializers.DateField(required=False)
    end_date = serializers.DateField(required=False, allow_null=True)


class MaintenanceConfirmationSerializer(serializers.Serializer):
    """Réponse sans écriture : la fiche mettrait le véhicule en maintenance (ou au retour, s'il est loué)."""
    requires_confirmation = serializers.BooleanField()
    # Celui d'api (story 4.4) : deux classes du même nom donneraient deux composants « BlockingCondition » en conflit
    blocking_conditions = ApiBlockingConditionSerializer(many=True)
    vehicle_rented = serializers.BooleanField()


class AlertTriggerSerializer(serializers.Serializer):
    """Déclencheur d'alerte calculé par garage/alerts.py (story 4.3), texte métier prêt à afficher."""
    code = serializers.CharField()
    key = serializers.CharField()
    label = serializers.CharField()
    # Story 5.2 : ce qu'il faut faire (None pour un « à prévoir ») et l'échéance comparable, en jours (négatif : dépassée,
    # None : sans échéance), qui ordonne la liste des travaux
    action = serializers.CharField(allow_null=True)
    due_in_days = serializers.IntegerField(allow_null=True)
    # Texte court du tableau de bord : « Vidange » / « en retard de 1 200 km » (le texte complet reste `label`)
    title = serializers.CharField()
    detail = serializers.CharField()


class DashboardVehicleSerializer(serializers.Serializer):
    """Véhicule du tableau de bord garage (story 5.1) : niveau et déclencheurs de get_fleet_alerts, sans recalcul."""
    id = serializers.IntegerField()
    imat = serializers.CharField()
    label = serializers.CharField()
    mad_end_date = serializers.DateField(allow_null=True)
    type = serializers.ChoiceField(choices=Vehicle.VEHICLE_TYPE_CHOICES)
    status = serializers.ChoiceField(choices=Vehicle.STATUS_CHOICES)
    action_name = serializers.CharField()
    level = serializers.ChoiceField(choices=DASHBOARD_ALERT_LEVEL_CHOICES)
    triggers = AlertTriggerSerializer(many=True)
    to_plan = AlertTriggerSerializer(many=True)
    open_intervention_id = serializers.IntegerField(allow_null=True)


class GarageVehicleSerializer(serializers.Serializer):
    """Statut à jour des véhicules ouverts récemment sur le téléphone (story 5.2)."""
    id = serializers.IntegerField()
    imat = serializers.CharField()
    label = serializers.CharField()
    status = serializers.ChoiceField(choices=Vehicle.STATUS_CHOICES)
