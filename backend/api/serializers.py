from datetime import date

from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone
from django.db.models import Q
from drf_extra_fields.fields import Base64ImageField
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from .models import Vehicle, Beneficiary, Contract, Parking, Payment
from core.models import Action
from core.serializers import ActionSerializer


class DynamicDepthSerializer(serializers.ModelSerializer):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.Meta.depth = self.context.get('depth', 0)

class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = get_user_model()
        fields = ['id', 'username', 'email', 'first_name', 'last_name']


class ParkingSerializer(serializers.ModelSerializer):
    class Meta:
        model = Parking
        fields = '__all__'


class VehicleTechnicalControlSerializer(serializers.Serializer):
    """Statut du CT d'un véhicule, calculé par garage.alerts (choix identiques, vérifiés par un test)."""
    STATUS_CHOICES = [
        ('valid', 'Valide'), ('expiring_soon', 'Expire bientôt'), ('counter_visit_pending', 'Contre-visite en attente'),
        ('immobilized', 'Immobilisé'), ('not_required', 'Non requis'),
    ]
    REASON_CHOICES = [
        ('expired', 'CT expiré'), ('critical_defects', 'Défaillances critiques'),
        ('counter_visit_overdue', 'Contre-visite non faite'),
    ]
    KIND_CHOICES = [('periodic', 'CT périodique'), ('counter_visit', 'Contre-visite')]
    RESULT_CHOICES = [
        ('favorable', 'Favorable'), ('major_defects', 'Défavorable — défaillances majeures'),
        ('critical_defects', 'Défavorable — défaillances critiques'),
    ]

    id = serializers.IntegerField(allow_null=True)
    date = serializers.DateField(allow_null=True)
    kind = serializers.ChoiceField(choices=KIND_CHOICES, allow_null=True)
    result = serializers.ChoiceField(choices=RESULT_CHOICES, allow_null=True)
    expiry_date = serializers.DateField(allow_null=True)
    status = serializers.ChoiceField(choices=STATUS_CHOICES)
    immobilized_reason = serializers.ChoiceField(choices=REASON_CHOICES, allow_null=True)
    counter_visit_deadline = serializers.DateField(allow_null=True)
    # Explication du calcul (info-bulle, revue epic 4) : date du CT d'origine d'une contre-visite, validité lue ou calculée
    original_date = serializers.DateField(allow_null=True)
    expiry_date_read = serializers.BooleanField()


class VehicleTodoSerializer(serializers.Serializer):
    """Colonne « À faire » de la liste des véhicules (story 5.3) : garage.alerts.vehicle_todo."""
    kind = serializers.ChoiceField(choices=[('stop', 'Empêche la MàD'), ('soon', 'Bientôt'), ('open', 'Fiche ouverte')])
    label = serializers.CharField()


class VehicleSerializer(DynamicDepthSerializer):
    photo = Base64ImageField(required=False)
    parking = ParkingSerializer(read_only=True)
    action = ActionSerializer(read_only=True)
    technical_control = serializers.SerializerMethodField()
    todo = serializers.SerializerMethodField()

    @extend_schema_field(VehicleTodoSerializer(allow_null=True))
    def get_todo(self, obj):
        """« À faire » (story 5.3) : seulement dans la liste des véhicules, pour qui a garage.view_vehicle. Les alertes
        de la page sont calculées une fois par VehicleViewSet.list et passées par le contexte ; None ailleurs."""
        alerts = self.context.get('vehicle_alerts')
        if alerts is None:
            return None
        from garage.alerts import vehicle_todo
        return vehicle_todo(alerts.get(obj.id))

    @extend_schema_field(VehicleTechnicalControlSerializer(allow_null=True))
    def get_technical_control(self, obj):
        """Statut du CT (story 4.1). Visible par toute personne qui voit le véhicule ; jamais de lien vers le scan.

        Calculé à partir de `prefetched_technical_controls` s'il est posé (VehicleViewSet), sinon par une
        requête, sauf dans une liste sans prefetch (contrats, fiches, actions comme `get_archived`) où il vaut None.
        """
        from django.utils import timezone
        from garage.alerts import get_config, get_ct_rule, technical_control_summary
        from garage.models import TechnicalControl, TechnicalControlRule

        controls = getattr(obj, 'prefetched_technical_controls', None)
        if controls is None:
            view = self.context.get('view')
            in_list = isinstance(self.parent, serializers.ListSerializer)
            if in_list or (view is not None and view.action == 'list'):
                return None
            controls = list(TechnicalControl.objects.filter(vehicle=obj).select_related('original'))
        if 'ct_rules' not in self.context:  # une lecture par requête, contexte partagé avec le sérialiseur racine
            self.context['ct_rules'] = list(TechnicalControlRule.objects.all())
            self.context['ct_config'] = get_config()
        summary = technical_control_summary(
            controls, get_ct_rule(obj.type, self.context['ct_rules']), timezone.localdate(), self.context['ct_config'],
        )
        return VehicleTechnicalControlSerializer(summary).data if summary else None

    @transaction.atomic
    def create(self, validated_data):
        from garage.models import MileageEntry

        validated_data['action'] = self.context['request'].user.current_action
        vehicle = super().create(validated_data)
        MileageEntry.objects.create(
            vehicle=vehicle,
            value=vehicle.kilometer,
            date=date.today(),
            source='creation',
            author=self.context['request'].user,
        )
        return vehicle

    @transaction.atomic
    def update(self, instance, validated_data):
        from garage.models import MileageEntry

        new_kilometer = validated_data.pop('kilometer', None)
        vehicle = super().update(instance, validated_data)
        if new_kilometer is not None and new_kilometer != vehicle.kilometer:
            MileageEntry.objects.create(
                vehicle=vehicle,
                value=new_kilometer,
                date=date.today(),
                source='manual_edit',
                author=self.context['request'].user,
            )
            vehicle.refresh_from_db()
        return vehicle

    class Meta:
        model = Vehicle
        fields = '__all__'


class MutationVehicleSerializer(VehicleSerializer):
    parking = serializers.PrimaryKeyRelatedField(queryset=Parking.objects.all(), required=False)

    class Meta(VehicleSerializer.Meta):
        # Story 5.3 : l'archivage passe par archive/unarchive (règles des contrats, cascade), jamais par un PATCH
        read_only_fields = ['archived']

    def validate_status(self, value):
        if self.instance is not None and self.instance.status == 'rented' and value != 'rented':
            raise serializers.ValidationError("Ce véhicule est loué : son statut changera au retour du contrat.")
        # Story 5.3 : « loué » vient seulement d'un contrat ; posé à la main, le véhicule ne pourrait plus en sortir
        if value == 'rented' and (self.instance is None or self.instance.status != 'rented'):
            raise serializers.ValidationError("Un véhicule passe en MàD par un contrat.")
        return value

    def validate_parking(self, value):
        # Story 5.3 : la modification couvre toutes les Actions d'un garagiste ; le parking reste un de l'Action du véhicule
        request = self.context['request']
        action_id = self.instance.action_id if self.instance is not None else request.user.current_action_id
        if value is not None and not value.actions.filter(pk=action_id).exists():
            raise serializers.ValidationError("Ce parking n'appartient pas à l'Action du véhicule.")
        return value

class VehicleActionTransferSerializer(serializers.ModelSerializer):
    action = serializers.PrimaryKeyRelatedField(queryset=Action.objects.all())
    parking = serializers.PrimaryKeyRelatedField(queryset=Parking.objects.all(), required=False)

    class Meta:
        model = Vehicle
        fields = ['parking', 'action']

    def validate(self, attrs):
        # Check if vehicle can be moved to the target action --> No ongoing contracts
        if self.instance.status == 'rented':
            contract = self.instance.contracts.filter(Q(status='waiting') | Q(status='pending')).first()
            contract_id = contract.id if contract is not None else 'inconnu'
            raise serializers.ValidationError(f"Le véhicule est actuellement en location (Contrat n°{contract_id}) et ne peut pas être déplacé.")

        return super().validate(attrs)

    def validate_action(self, value):
        if value is not None and value == self.instance.action:
            raise serializers.ValidationError("Le véhicule est déjà dans l'action cible.")
        return value
    def validate_parking(self, value):
        try:
            target_action = Action.objects.get(pk=self.initial_data['action'])
        except Action.DoesNotExist:
            raise serializers.ValidationError("Action cible inconnue")

        if value is not None and target_action not in value.actions.all():
            raise serializers.ValidationError("Le parking sélectionné n'est pas dans l'action cible.")
        return value

    def update(self, instance, validated_data):
        if 'action' in validated_data:
            instance.action = validated_data['action']
        if 'parking' in validated_data:
            instance.parking = validated_data['parking']
        instance.save()
        return instance

# Read only serializer for a short vehicle representation (id, fleet_id, action)
class ShortVehicleSerializer(serializers.ModelSerializer):
    action = ActionSerializer(read_only=True)

    class Meta:
        model = Vehicle
        fields = ['id', 'fleet_id', 'action']

class BeneficiarySerializer(serializers.ModelSerializer):
    action = ActionSerializer(read_only=True)
    class Meta:
        model = Beneficiary
        fields = '__all__'

    def create(self, validated_data):
        validated_data['action'] = self.context['request'].user.current_action
        return super().create(validated_data)


class PaymentSerializer(serializers.ModelSerializer):
    created_at = serializers.DateTimeField(read_only=True)
    created_by = UserSerializer(read_only=True)
    editable = serializers.BooleanField(read_only=True)

    class Meta:
        model = Payment
        exclude = ['contract']

    def is_valid(self, *, raise_exception=False):
        # check the contract is not none
        contract = self.context['contract']
        if contract is None:
            raise serializers.ValidationError("Le paiement doit être associé à un contrat")

        if contract.archived:
            raise serializers.ValidationError("Le contrat est archivé, aucun paiement ne peut être effectué")

        # call the parent validate method
        return super().is_valid(raise_exception=raise_exception)

    def validate_amount(self, value):
        contract = self.context['contract']
        if value <= 0:
            raise serializers.ValidationError("Le montant doit être supérieur à 0")

        return value

    def update(self, instance, validated_data):
        # If a more recent payment has been made for the contract, the payment should be rejected
        if instance.contract.payments.filter(created_at__gt=instance.created_at).exists():
            raise serializers.ValidationError("Un paiement plus récent a déjà été effectué pour ce contrat")

        # Calculate the new total amount of payments for the contract (by removing the old amount and adding the new one) and check if it doesn't exceed the total price of the contract
        if instance.contract.getPaymentsSum() - instance.amount + validated_data['amount'] > instance.contract.price - instance.contract.discount:
            raise serializers.ValidationError("Le montant total des paiements ne peut pas dépasser le prix total du contrat")

        return super().update(instance, validated_data)

    def create(self, validated_data):
        contract = self.context['contract']

        if contract.status == "payed":
            raise serializers.ValidationError("Aucun nouveau paiement ne peut-être effectué pour un contrat déjà payé")

        # Check if the total amount of payments doesn't exceed the total price of the contract
        if contract.getPaymentsSum() + validated_data['amount'] > contract.price - contract.discount:
            raise serializers.ValidationError("Le montant total des paiements ne peut pas dépasser le prix total du contrat")

        validated_data['created_by'] = self.context['request'].user
        validated_data['contract'] = contract
        return super().create(validated_data)



class ContractPaymentSummarySerializer(serializers.ModelSerializer):
    payments_sum = serializers.SerializerMethodField(read_only=True)
    total_due = serializers.SerializerMethodField(read_only=True)
    price = serializers.IntegerField(read_only=True)
    discount = serializers.IntegerField(read_only=True)
    nb_payments = serializers.SerializerMethodField(read_only=True)
    is_payed = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = Contract
        fields = ['payments_sum', 'total_due', 'price', 'discount', "nb_payments", "is_payed"]

    def get_payments_sum(self, obj) -> int:
        return obj.getPaymentsSum()

    def get_total_due(self, obj) -> int:
        return obj.price - obj.discount

    def get_nb_payments(self, obj) -> int:
        return obj.payments.count()

    def get_is_payed(self, obj) -> bool:
        return obj.status == 'payed'


class ContractSerializer(serializers.ModelSerializer):
    start_kilometer = serializers.IntegerField(required=False)
    end_kilometer = serializers.IntegerField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    created_by = UserSerializer(read_only=True)
    ended_by = UserSerializer(read_only=True)
    referent = UserSerializer()
    action = ActionSerializer(read_only=True)
    vehicle = VehicleSerializer()
    beneficiary = BeneficiarySerializer()
    renewed_from_id = serializers.IntegerField(read_only=True, allow_null=True)
    active_renewal_id = serializers.SerializerMethodField(read_only=True)
    root_contract_id = serializers.SerializerMethodField(read_only=True)
    root_contract_created_at = serializers.SerializerMethodField(read_only=True)
    root_contract_deposit = serializers.SerializerMethodField(read_only=True)
    root_contract_deposit_payment_mode = serializers.SerializerMethodField(read_only=True)
    root_contract_deposit_check_number = serializers.SerializerMethodField(read_only=True)

    @extend_schema_field(serializers.IntegerField(allow_null=True))
    def get_active_renewal_id(self, obj):
        renewal = obj.renewals.filter(status__in=['pending', 'waiting']).first()
        return renewal.id if renewal else None

    def _get_root(self, obj):
        if not hasattr(self, '_root_cache'):
            self._root_cache = {}
        if obj.pk not in self._root_cache:
            root = obj
            seen = set()
            while root.renewed_from_id and root.pk not in seen:
                seen.add(root.pk)
                root = root.renewed_from
            self._root_cache[obj.pk] = root
        return self._root_cache[obj.pk]

    @extend_schema_field(serializers.IntegerField())
    def get_root_contract_id(self, obj):
        return self._get_root(obj).id

    @extend_schema_field(serializers.DateTimeField())
    def get_root_contract_created_at(self, obj):
        return self._get_root(obj).created_at

    @extend_schema_field(serializers.FloatField())
    def get_root_contract_deposit(self, obj):
        return self._get_root(obj).deposit

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_root_contract_deposit_payment_mode(self, obj):
        return self._get_root(obj).depositPaymentMode

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_root_contract_deposit_check_number(self, obj):
        return self._get_root(obj).deposit_check_number

    class Meta:
        model = Contract
        exclude = ['before_end']
        read_only_fields = ['end_cancelled_by', 'end_cancelled_at']

    @transaction.atomic
    def create(self, validated_data):
        from garage.models import MileageEntry

        validated_data['created_by'] = self.context['request'].user
        validated_data['action'] = self.context['request'].user.current_action
        has_start_kilometer = 'start_kilometer' in validated_data
        if not has_start_kilometer:
            validated_data['start_kilometer'] = validated_data['vehicle'].kilometer
        contract = super().create(validated_data)
        contract.vehicle.status = 'rented'
        contract.vehicle.save()
        # si le km de départ a été renseigné explicitement, on trace une entrée
        # d'historique ; Vehicle.kilometer est synchronisé par le signal associé
        if has_start_kilometer:
            MileageEntry.objects.create(
                vehicle=contract.vehicle,
                value=validated_data['start_kilometer'],
                date=contract.start_date,
                source='contract_start',
                source_id=contract.id,
                author=self.context['request'].user,
            )
        return contract

    def validate_vehicle(self, value):
        # Story 4.3 : un véhicule en maintenance passe ici ; la vue le bloque (condition « status_maintenance »,
        # outrepassable par un responsable). Un véhicule loué reste refusé.
        if value.status not in ('available', 'maintenance'):
            raise serializers.ValidationError("Le véhicule n'est pas disponible")
        # Story 5.3 : un garagiste voit les véhicules de toutes ses Actions ; un contrat reste sur l'Action courante
        if value.action_id != self.context['request'].user.current_action_id:
            raise serializers.ValidationError("Le véhicule n'est pas sur l'Action courante.")
        return value

    def validate_referent(self, value):
        action = self.context['request'].user.current_action
        if not value.actions.filter(pk=action.pk).exists():
            raise serializers.ValidationError("Le référent selectionné n'a pas accès à l'action "+action.name)
        return value


class MutationContractSerializer(ContractSerializer):
    vehicle = serializers.PrimaryKeyRelatedField(queryset=Vehicle.objects.all())
    beneficiary = serializers.PrimaryKeyRelatedField(queryset=Beneficiary.objects.all())
    referent = serializers.PrimaryKeyRelatedField(queryset=get_user_model().objects.all())


class RenewContractSerializer(MutationContractSerializer):
    """Serializer pour le renouvellement d'un contrat existant.

    Le véhicule et le bénéficiaire sont imposés par le contrat source.
    Les données de clôture sont validées en amont via EndContractSerializer (context['end_serializer']).
    La clôture est effectuée ici sans repasser le véhicule en 'available'.
    """

    def validate_vehicle(self, value):
        source = self.context['source_contract']
        if value != source.vehicle:
            raise serializers.ValidationError("Le véhicule doit être identique à celui du contrat renouvelé.")
        # On bypass la validation 'available' car le véhicule est encore loué sur l'ancien contrat
        return value

    def validate_beneficiary(self, value):
        source = self.context['source_contract']
        if value != source.beneficiary:
            raise serializers.ValidationError("Le bénéficiaire doit être identique à celui du contrat renouvelé.")
        return value

    def validate(self, attrs):
        attrs = super().validate(attrs)
        source = self.context['source_contract']
        effective_close_date = max(source.end_date, date.today())
        start_date = attrs.get('start_date')
        if start_date and start_date < effective_close_date:
            raise serializers.ValidationError({
                'start_date': (
                    f"La date de début doit être au minimum le {effective_close_date.strftime('%d/%m/%Y')} "
                    f"(date de fin effective du contrat précédent)."
                )
            })
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        from garage.models import MileageEntry

        source = self.context['source_contract']
        end_serializer = self.context['end_serializer']

        end_serializer.save(status='over', ended_at=timezone.now(), ended_by=self.context['request'].user)

        MileageEntry.objects.create(
            vehicle=source.vehicle,
            value=source.end_kilometer,
            date=source.ended_at.date(),
            source='contract_end',
            source_id=source.id,
            author=self.context['request'].user,
        )

        validated_data['status'] = 'pending'
        validated_data['renewed_from'] = source
        validated_data.setdefault('start_kilometer', source.end_kilometer)

        # super().create() gère created_by, action, vehicle.status='rented' et trace
        # la MileageEntry contract_start ; Vehicle.kilometer suit via le signal
        return super().create(validated_data)


class EndContractSerializer(serializers.ModelSerializer):
    vehicle = VehicleSerializer(read_only=True)
    beneficiary = BeneficiarySerializer(read_only=True)
    end_kilometer = serializers.IntegerField()
    price = serializers.IntegerField()
    deposit = serializers.IntegerField()
    discount = serializers.IntegerField()
    max_kilometer = serializers.IntegerField(read_only=True)
    start_kilometer = serializers.IntegerField(read_only=True)
    vehicle_kilometer = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = Contract
        fields = ['id', 'vehicle', 'beneficiary', 'start_date', 'end_date', 'created_at',
                  'price', 'deposit', 'discount',  'end_kilometer', 'start_kilometer', 'max_kilometer', 'vehicle_kilometer']
        read_only_fields = ['start_date', 'end_date', 'created_at']

    def update(self, instance, validated_data):
        # Keep what the closing overwrites, so that it can be cancelled
        instance.before_end = {
            'status': instance.status,
            'price': instance.price,
            'deposit': instance.deposit,
            'discount': instance.discount,
            'vehicle_kilometer': instance.vehicle.kilometer,
        }
        return super().update(instance, validated_data)

    def get_vehicle_kilometer(self, obj) -> int:
        return obj.vehicle.kilometer

    def validate_end_kilometer(self, value):
        if value < self.instance.start_kilometer:
            raise serializers.ValidationError("Le kilométrage de fin doit être supérieur au kilométrage de début")
        if self.instance.vehicle.kilometer > value:
            raise serializers.ValidationError("Le kilométrage de fin est inférieur au kilométrage actuel du véhicule")

        return value


class BlockingConditionSerializer(serializers.Serializer):
    """Condition bloquante calculée par garage/alerts.py (stories 4.3 et 4.4)."""
    key = serializers.CharField()
    code = serializers.CharField()
    label = serializers.CharField()
    action = serializers.CharField()
    overridable = serializers.BooleanField()


class ContractOverrideSerializer(serializers.Serializer):
    reason = serializers.CharField()
    created_at = serializers.DateTimeField()
    created_by = serializers.SerializerMethodField()

    def get_created_by(self, obj) -> str:
        return f"{obj.created_by.first_name} {obj.created_by.last_name}".strip() or obj.created_by.email


class ContractReturnCheckSerializer(serializers.Serializer):
    blocking_conditions = BlockingConditionSerializer(many=True)
    overrides = ContractOverrideSerializer(many=True)


class ContractBlockingCheckQuerySerializer(serializers.Serializer):
    """`vehicle` pour une création, `renewed_from` (contrat renouvelé) pour un renouvellement."""
    vehicle = serializers.IntegerField(required=False)
    renewed_from = serializers.IntegerField(required=False)
    kilometer = serializers.IntegerField(required=False, help_text="Kilométrage initial, ou final du contrat renouvelé")
    end_date = serializers.DateField(required=False)

    def validate(self, attrs):
        if 'vehicle' not in attrs and 'renewed_from' not in attrs:
            raise serializers.ValidationError({'vehicle': "Le véhicule est requis."})
        return attrs


class ContractBlockingCheckSerializer(serializers.Serializer):
    blocking_conditions = BlockingConditionSerializer(many=True)


class CancelEndRefusalSerializer(serializers.Serializer):
    code = serializers.CharField()
    error = serializers.CharField()
    contract_id = serializers.IntegerField(allow_null=True)


class CancelEndContractSerializer(serializers.ModelSerializer):
    """Aperçu de l'annulation d'une clôture : valeurs actuelles, valeurs rétablies et refus éventuel."""
    vehicle = VehicleSerializer(read_only=True)
    beneficiary = BeneficiarySerializer(read_only=True)
    restored_status = serializers.SerializerMethodField()
    restored_price = serializers.SerializerMethodField()
    restored_deposit = serializers.SerializerMethodField()
    restored_discount = serializers.SerializerMethodField()
    restored_vehicle_kilometer = serializers.SerializerMethodField()
    payments_sum = serializers.SerializerMethodField()
    refusal = serializers.SerializerMethodField()

    class Meta:
        model = Contract
        fields = ['id', 'vehicle', 'beneficiary', 'start_date', 'end_date', 'status', 'price', 'deposit', 'discount',
                  'restored_status', 'restored_price', 'restored_deposit', 'restored_discount', 'restored_vehicle_kilometer',
                  'payments_sum', 'refusal']
        read_only_fields = fields

    def _restored(self, obj, key):
        return (obj.before_end or {}).get(key)

    def get_restored_status(self, obj) -> str | None:
        return self._restored(obj, 'status')

    def get_restored_price(self, obj) -> int | None:
        return self._restored(obj, 'price')

    def get_restored_deposit(self, obj) -> int | None:
        return self._restored(obj, 'deposit')

    def get_restored_discount(self, obj) -> int | None:
        return self._restored(obj, 'discount')

    def get_restored_vehicle_kilometer(self, obj) -> int:
        return obj.vehicle_kilometer_after_cancel_end()

    def get_payments_sum(self, obj) -> int:
        return obj.getPaymentsSum()

    @extend_schema_field(CancelEndRefusalSerializer(allow_null=True))
    def get_refusal(self, obj):
        return obj.get_cancel_end_refusal()


# WhoAmISerializer is used to get the current user information in the frontend --> it should return {'id', 'username', 'email', 'first_name', 'last_name'}
class WhoAmISerializer(serializers.ModelSerializer):
    permissions = serializers.SerializerMethodField()

    @extend_schema_field(serializers.ListField)
    def get_permissions(self, obj):
        return obj.get_all_permissions()

    class Meta:
        model = get_user_model()
        fields = ['id', 'username', 'email', 'first_name', 'last_name', 'is_superuser', 'permissions', 'actions', 'current_action',
                  'inspection_wear_input']
        read_only_fields = ['inspection_wear_input']


# Seul champ du compte modifiable par l'utilisateur lui-même
class WhoAmIPreferencesSerializer(serializers.ModelSerializer):
    class Meta:
        model = get_user_model()
        fields = ['inspection_wear_input']


#UserActionSerializer is used to get the actions of the current user in the frontend and the currenlty selected action
class UserActionSerializer(serializers.ModelSerializer):
    actions = serializers.SerializerMethodField()
    current_action = ActionSerializer()
    class Meta:
        model = get_user_model()
        fields = ['actions', 'current_action']

    @extend_schema_field(ActionSerializer(many=True))
    def get_actions(self, obj):
        if obj.is_superuser:
            return ActionSerializer(Action.objects.all(), many=True).data
        return ActionSerializer(obj.actions, many=True).data

class UserActionUpdateSerializer(serializers.ModelSerializer):
    current_action = serializers.PrimaryKeyRelatedField(queryset=Action.objects.all(), required=False)
    class Meta:
        model = get_user_model()
        fields = ['current_action']

    def validate_current_action(self, value):
        if not self.instance.get_actions().filter(pk=value.pk).exists():
            raise serializers.ValidationError("Vous n'avez pas accès à cette action.")
        return value

    def update(self, instance, validated_data):
        instance.current_action = validated_data.get('current_action', instance.current_action)
        instance.save()
        return instance



#########################
### Stats serializers ###
#########################


class ReferentGroupSerializer(serializers.Serializer):
    referents = serializers.PrimaryKeyRelatedField(queryset=get_user_model().objects.all(), many=True)
    id = serializers.IntegerField()

class ContractGroupByRefStatsSerializer(serializers.Serializer):
    """
       The ContractGroupByRefStatsSerializer is used to serialize the referent group to produce the stats for grouped contracts.
       This serialiser will be used as an input for the ongoing_grouped action in the ContractStatsViewSet.

       It is a list of list of referent. Each referent represented by its id.
    """
    groups = ReferentGroupSerializer(many=True)

