from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import OpenApiParameter, extend_schema_field, extend_schema
from rest_framework import viewsets, permissions, serializers, status
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.filters import SearchFilter, OrderingFilter
from rest_framework.response import Response

from .filters import StableOrderingFilter, VehicleFilter, VehicleSearchFilter
from .permissions import CanAddContract, CanViewContract, ModelPermissionsWithView
from .models import Vehicle, Beneficiary, Contract, Parking, Payment
from .serializers import VehicleSerializer, BeneficiarySerializer, ContractSerializer, UserSerializer, \
    EndContractSerializer, CancelEndContractSerializer, CancelEndRefusalSerializer, ParkingSerializer, MutationContractSerializer, MutationVehicleSerializer, PaymentSerializer, \
    ContractPaymentSummarySerializer, WhoAmISerializer, WhoAmIPreferencesSerializer, UserActionSerializer, UserActionUpdateSerializer, \
    ShortVehicleSerializer, VehicleActionTransferSerializer, ContractGroupByRefStatsSerializer, ReferentGroupSerializer, \
    RenewContractSerializer, ContractReturnCheckSerializer, ContractBlockingCheckQuerySerializer, \
    ContractBlockingCheckSerializer
from core.models import Action


def check_blocking(request, conditions):
    """Story 4.3 : refuse l'action (400 blocking_conditions) si une condition bloquante n'est pas outrepassée. Un
    responsable outrepasse en renvoyant la même requête avec `override_reason` (décision de Simon du 2026-12-12) ;
    sans le droit, 403. Renvoie (raison, clés outrepassées) pour record_override, une fois l'action faite."""
    from garage.alerts import resolve_blocking
    from garage.exceptions import BlockingConditionsError
    reason = request.data.get('override_reason') if hasattr(request.data, 'get') else None
    reason = (reason or '').strip() if isinstance(reason, str) else ''
    if reason and conditions and not request.user.has_perm('garage.override_maintenance_block'):
        raise PermissionDenied("Seul un responsable peut outrepasser un blocage.")
    blocking, keys = resolve_blocking(conditions, reason)
    if blocking:
        raise BlockingConditionsError(blocking)
    return reason, keys


def check_contract_blocking(request, vehicle, end_date, include_status=True, kilometer=None):
    """Story 4.3 (FR-7.4) : création, prolongation ou renouvellement de contrat. Import tardif de garage."""
    from garage.alerts import get_contract_blocking_conditions
    return check_blocking(
        request, get_contract_blocking_conditions(vehicle, end_date, include_status=include_status, kilometer=kilometer),
    )


def record_contract_override(request, vehicle, checked, vehicle_status, contract):
    from garage.alerts import OVERRIDE_CONTEXT_CONTRACT, record_override
    reason, keys = checked
    record_override(vehicle, request.user, reason, OVERRIDE_CONTEXT_CONTRACT, keys, vehicle_status, contract)


def set_available_checked(request, vehicle, save, **sent_values):
    """Remise en disponible (FR-7.3) : refusée tant qu'une condition bloquante n'est pas couverte, `save` sinon. Évaluée
    avec les valeurs envoyées en même temps (kilométrage, type). Commune à la fiche véhicule et au module garage."""
    from garage.alerts import OVERRIDE_CONTEXT_SET_AVAILABLE, blocking_for_set_available, record_override
    reason, keys = check_blocking(request, blocking_for_set_available(vehicle, **sent_values))
    previous_status = vehicle.status
    with transaction.atomic():
        save()
        record_override(vehicle, request.user, reason, OVERRIDE_CONTEXT_SET_AVAILABLE, keys, previous_status)


MUTATION_ACTION = ['create', 'update', 'partial_update']
RETRIEVE_ACTION = ['retrieve', 'list']

class ArchivableModelViewSet(viewsets.ModelViewSet):
    archive_related_exclusions = []

    def get_queryset(self):
        #if archived is not equal to 1 in the query params, return only non archived instances
        if self.action == 'list':
            if self.request.query_params.get('archived') == '0':
                return self.queryset.filter(archived=False)
            elif self.request.query_params.get('archived') == '1':
                return self.queryset.filter(archived=True)
            elif self.request.query_params.get('archived__in'):
                query = self.request.query_params.get('archived__in')
                if '0' in query and '1' in query:
                    return self.queryset

            return self.queryset.filter(archived=False)
        return self.queryset

    # validate_archived is a method that should be implemented in the child class
    def validate_archived(self, instance):
        if instance.archived:
            return False, {"error": "already_archived", "message": "Instance already archived", "details": []}
        return True, {}

    def archive_patch(self, request, pk=None):
        instance = self.get_object()

        if not self.validate_archived(instance)[0]:
            return Response({'details': 'cannot archive this instance'}, status=400)

        instance.archived = True
        # Retrieve all instance relying on the current instance
        for related_meta in instance._meta.related_objects:
            accessor = related_meta.get_accessor_name()
            if accessor in self.archive_related_exclusions:
                continue
            for related in getattr(instance, accessor).all():
                related.archived = True
                related.save()
        instance.save()
        return Response({'details': 'archived'}, status=200)

    def archive_get(self, request):
        validate = self.validate_archived(self.get_object())
        validate[1]['can_archive'] = validate[0]
        return Response(validate[1], status=200)


    @action(detail=True, methods=['patch', 'get'])
    def archive(self, request, pk=None):
        if request.method == 'PATCH':
            return self.archive_patch(request, pk)
        return self.archive_get(request)


    # action for archive get
    @action(detail=False, methods=['get'])
    def get_archived(self, request):
        queryset = self.get_queryset().filter(archived=True)
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data)


    @action(detail=True, methods=['patch'])
    def unarchive(self, request, pk=None):
        instance = self.get_object()
        instance.archived = False
        #Retrieve all instance relying on the current instance
        for related_meta in instance._meta.related_objects:
            accessor = related_meta.get_accessor_name()
            if accessor in self.archive_related_exclusions:
                continue
            for related in getattr(instance, accessor).all():
                related.archived = False
                related.save()
        instance.save()
        return Response({'details': 'unarchived'}, status=200)

class VehicleViewSet(ArchivableModelViewSet):
    queryset = Vehicle.objects.all()
    serializer_class = VehicleSerializer
    permission_classes = (permissions.DjangoModelPermissions,)

    filter_backends = [VehicleSearchFilter, StableOrderingFilter, DjangoFilterBackend]
    search_fields = ['brand', 'fleet_id', 'fuel_type', 'imat', 'kilometer', 'modele', 'status', 'transmission', 'type', 'year', 'color']
    filterset_class = VehicleFilter

    def get_queryset(self):
        from django.db.models import Prefetch
        from garage.models import TechnicalControl

        queryset = super().get_queryset().select_related('action', 'parking').prefetch_related(
            'parking__actions',
            Prefetch(
                'technical_controls', queryset=TechnicalControl.objects.select_related('original'),
                to_attr='prefetched_technical_controls',
            ),
        )
        if self.action in ('retrieve', 'list', 'update', 'partial_update', 'archive', 'unarchive', 'get_archived'):
            # Story 5.3 : lecture, modification et archivage sur toutes ses Actions avec garage.view_all_actions (le
            # garagiste n'a pas de sélecteur d'Action) ; transfert et suppression restent sur l'Action courante
            from garage.scope import garage_actions
            return queryset.filter(action__in=garage_actions(self.request.user))
        user_currect_action = self.request.user.current_action
        if user_currect_action:
            return queryset.filter(action=user_currect_action)
        return queryset.none()

    def list(self, request, *args, **kwargs):
        # Story 5.3 : « À faire » calculé sur la page renvoyée seulement, en un nombre constant de requêtes
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        records = list(page if page is not None else queryset)
        context = self.get_serializer_context()
        if request.user.has_perm('garage.view_vehicle'):
            from garage.alerts import get_fleet_alerts
            # Véhicules archivés : rien « À faire », comme au tableau de bord
            active = [record for record in records if not record.archived]
            context['vehicle_alerts'] = {alert['vehicle_id']: alert for alert in get_fleet_alerts(active)}
        serializer = self.get_serializer_class()(records, many=True, context=context)
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)

    def get_serializer_class(self):
        if self.action in MUTATION_ACTION:
            return MutationVehicleSerializer
        elif self.action == "get_all_ids":
            return ShortVehicleSerializer
        elif self.action == "action_transfer":
            return VehicleActionTransferSerializer

        return super().get_serializer_class()

    def perform_update(self, serializer):
        # Story 4.3 (FR-7.3) : remise en disponible refusée tant qu'une condition bloquante n'est pas couverte
        instance = serializer.instance
        data = serializer.validated_data
        if data.get('status') == 'available' and instance.status != 'available':
            save = super().perform_update
            set_available_checked(self.request, instance, lambda: save(serializer),
                                  kilometer=data.get('kilometer'), type=data.get('type'))
        else:
            super().perform_update(serializer)
        from garage.notifications import schedule_refresh
        schedule_refresh(instance.pk)

    def validate_archived(self, instance):
        super_validate = super().validate_archived(instance)
        if not super_validate[0]:
            return super_validate

        if instance.status == "rented":
            return False, {"error": "bad_status", "message": "Le véhicule est actuellement à dispo", "details": []}

        # Story 5.3 : l'archivage archive aussi ses contrats. Sans api.change_contract (garagistes), refusé dès qu'il en
        # a, avant la liste des contrats impayés (pas de données de contrat pour qui ne les voit pas)
        if not self.request.user.has_perm('api.change_contract') and instance.contracts.filter(archived=False).exists():
            return False, {"error": "contracts_permission", "details": [],
                           "message": "Ce véhicule est encore enregistré sur des contrats non archivés."}

        # retrieve related contracts
        error = []
        for contract in instance.contracts.filter(archived=False):
            if contract.status != 'payed':
                contractSerializer = ContractSerializer()
                error.append({"contract": contractSerializer.to_representation(contract)})

        if error:
            return False, {"error": "contracts_bad_status", "message": "Il existe des contrats non payés", "details": error}

        return True, {}

    def archive_patch(self, request, pk=None):
        response = super().archive_patch(request, pk)
        from garage.notifications import schedule_refresh
        schedule_refresh(pk)
        return response

    @action(detail=True, methods=['patch'])
    def unarchive(self, request, pk=None):
        # Story 5.3 : le désarchivage désarchive aussi ses contrats, même règle que l'archivage
        if not request.user.has_perm('api.change_contract') and self.get_object().contracts.exists():
            # Même forme que le refus d'archivage (validate_archived)
            return Response({'error': 'contracts_permission', 'details': [],
                             'message': "Ce véhicule a des contrats : seul un référent peut le désarchiver."},
                            status=400)
        return super().unarchive(request, pk)

    @action(detail=False, methods=['get'])
    def get_all_ids(self, request):
        queryset = Vehicle.objects.all()
        # Apply filtering
        queryset = self.filter_queryset(queryset)

        # Apply pagination
        page = self.paginate_queryset(queryset)
        serializer = ShortVehicleSerializer(page, many=True)
        return self.get_paginated_response(serializer.data)  # Ensure paginated response structure

    @action(detail=True, methods=['post'])
    def action_transfer(self, request, pk=None):

        #Check if user has the permission can_transfer_vehicle
        if not request.user.has_perm('api.can_transfer_vehicle'):
            return Response({"error": "no_permission", "message": "Vous n'avez pas la permission de transférer le véhicule."}, status=403)

        vehicle = self.get_object()

        target_action = get_object_or_404(Action, pk=request.data['action'])

        #Check if user has the right to transfer the vehicle
        if not request.user.actions.filter(pk=target_action.pk).exists() and not request.user.is_superuser:
            return Response({"error": "no_permission", "message": "Vous n'avez pas accès à cette action."}, status=403)

        serializer = VehicleActionTransferSerializer(vehicle, data=request.data)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=400)



class BeneficiaryViewSet(ArchivableModelViewSet):
    queryset = Beneficiary.objects.all()
    serializer_class = BeneficiarySerializer
    permission_classes = (ModelPermissionsWithView,)

    filter_backends = [SearchFilter, StableOrderingFilter, DjangoFilterBackend]
    search_fields = ['first_name', 'last_name', 'email', 'phone', 'address', 'city', 'postal_code']
    filterset_fields = {
        'id': ['in', 'exact'],
        'first_name': ['in', 'exact'],
        'last_name': ['in', 'exact'],
        'email': ['in', 'exact'],
        'phone': ['in', 'exact'],
        'address': ['in', 'exact'],
        'city': ['in', 'exact'],
        'postal_code': ['in', 'exact'],
    }

    def get_queryset(self):
        queryset = super().get_queryset().select_related('action')
        user_currect_action = self.request.user.current_action
        if user_currect_action:
            return queryset.filter(action=user_currect_action)
        return queryset.none()

    def validate_archived(self, instance):
        super_validate = super().validate_archived(instance)
        if not super_validate[0]:
            return super_validate

        # retrieve related contracts
        error = []
        for contract in instance.contracts.filter(archived=False):
            if contract.status != 'payed':
                contractSerializer = ContractSerializer()
                error.append({"contract": contractSerializer.to_representation(contract)})

        if error:
            return False, {"error": "contracts_bad_status", "message": "Il existe des contrats non payés",
                           "details": error}

        return True, {}


class CancelEndPermission(permissions.DjangoModelPermissions):
    # Cancelling a closing requires the same right as deleting a contract
    perms_map = {method: ['%(app_label)s.delete_%(model_name)s'] for method in ('GET', 'POST')} | {'OPTIONS': []}


class ContractViewSet(ArchivableModelViewSet):
    archive_related_exclusions = ['renewals']

    queryset = Contract.objects.all()
    serializer_class = ContractSerializer
    permission_classes = (ModelPermissionsWithView,)

    filter_backends = [SearchFilter, StableOrderingFilter,DjangoFilterBackend]
    search_fields = ['id', 'vehicle__brand', 'vehicle__modele', 'vehicle__fleet_id', 'beneficiary__first_name',
                     'beneficiary__last_name', 'start_date', 'end_date', 'referent__first_name', 'referent__last_name']
    filterset_fields = {
        'beneficiary': ["in", "exact"],
        'vehicle': ["in", "exact"],
        'referent': ["in", "exact"],
        'status': ["in", "exact"],
        'start_date': ['gte', 'lte', 'gt', 'lt'],
        'end_date': ['gte', 'lte', 'gt', 'lt']
    }

    def get_queryset(self):
        queryset = super().get_queryset()
        queryset = queryset.select_related('renewed_from').prefetch_related('renewals')
        if self.action in RETRIEVE_ACTION:
            # Every relation nested by ContractSerializer, otherwise each contract costs about ten queries
            queryset = queryset.select_related(
                'action', 'vehicle__action', 'vehicle__parking', 'beneficiary__action',
                'referent', 'created_by', 'ended_by',
            ).prefetch_related('vehicle__parking__actions')
        user_currect_action = self.request.user.current_action
        if user_currect_action:
            return queryset.filter(action=user_currect_action)
        return queryset.none()

    def get_serializer_class(self):
        if self.action in MUTATION_ACTION:
            return MutationContractSerializer

        return super().get_serializer_class()

    @transaction.atomic
    def perform_create(self, serializer):
        data = serializer.validated_data
        # Verrou : deux créations simultanées sur le même véhicule ne passent pas toutes deux le contrôle
        vehicle = Vehicle.objects.select_for_update().get(pk=data['vehicle'].pk)
        checked = check_contract_blocking(self.request, vehicle, data['end_date'], kilometer=data.get('start_kilometer'))
        previous_status = vehicle.status
        super().perform_create(serializer)
        record_contract_override(self.request, vehicle, checked, previous_status, serializer.instance)
        from garage.notifications import schedule_refresh
        schedule_refresh(vehicle.pk)

    @transaction.atomic
    def perform_update(self, serializer):
        instance = serializer.instance
        data = serializer.validated_data
        new_vehicle = data.get('vehicle')
        checked, checked_vehicle, previous_status = None, None, None
        if new_vehicle is not None and new_vehicle.pk != instance.vehicle_id:
            # Contrat déplacé sur un autre véhicule : contrôle complet de ce véhicule
            checked = check_contract_blocking(self.request, new_vehicle, data.get('end_date', instance.end_date))
            checked_vehicle, previous_status = new_vehicle, new_vehicle.status
        elif instance.status in ('pending', 'waiting'):
            # Prolongation (end_date repoussée) d'un contrat en cours : mêmes conditions, sans « en maintenance »
            # (il est loué). Un contrat clos ou payé se corrige sans contrôle.
            new_end = data.get('end_date')
            if new_end is not None and new_end > instance.end_date:
                checked = check_contract_blocking(self.request, instance.vehicle, new_end, include_status=False)
                checked_vehicle, previous_status = instance.vehicle, instance.vehicle.status
        super().perform_update(serializer)
        if checked:
            record_contract_override(self.request, checked_vehicle, checked, previous_status, instance)

    # Override the destroy method to add a time limit
    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        # Get the object
        instance = self.get_object()

        # Check if the object was created more than 15 minutes ago
        time_diff = timezone.now() - instance.created_at
        if time_diff > timedelta(minutes=15):
            # If it was created more than 15 minutes ago, deny deletion
            raise PermissionDenied("Vous ne pouvez pas supprimer un contrat créé il y a plus de 15 minutes")

        # Revue 8.3 (décision de Simon du 2026-12-17) : l'annulation de la clôture rétablit l'historique kilométrique
        if instance.status not in ('pending', 'waiting'):
            return Response({'error': "Ce contrat est clôturé. Annulez d'abord la clôture, puis supprimez-le."}, status=400)

        # If within the time limit, proceed with deletion
        # The vehicle is only released if this contract was the one renting it
        active = ('pending', 'waiting')
        rented_by_another = instance.vehicle.contracts.filter(status__in=active).exclude(pk=instance.pk).exists()
        if instance.status in active and not rented_by_another:
            # Story 4.3 (décision de Simon du 2026-12-12) : le véhicule retrouve son statut d'avant le contrat. Un véhicule
            # en maintenance n'a pu être loué que par un outrepassement, qui garde ce statut ; sinon il était disponible.
            override = instance.maintenance_overrides.filter(vehicle_status='maintenance').first()
            instance.vehicle.status = 'maintenance' if override else 'available'
            instance.vehicle.save()
        self._delete_start_mileage(instance)
        response = super().destroy(request, *args, **kwargs)
        from garage.notifications import schedule_refresh
        schedule_refresh(instance.vehicle_id)
        return response

    @staticmethod
    def _delete_start_mileage(contract):
        """Retire le relevé de départ d'un contrat supprimé (story 8.3), sauf s'il a été corrigé. Celui d'un renouvellement
        est parfois daté dans le futur : il resterait le plus récent et fausserait les kilométrages suivants."""
        from garage.models import MileageEntry
        vehicle = contract.vehicle
        entry = MileageEntry.objects.filter(source='contract_start', source_id=contract.pk, is_corrected=False).first()
        if entry is None:
            return
        entry.delete()
        latest = vehicle.mileage_entries.filter(is_corrected=False).first()
        if latest and vehicle.kilometer == entry.value:
            vehicle.kilometer = latest.value
            vehicle.save()

    def validate_archived(self, instance):
        super_validate = super().validate_archived(instance)
        if not super_validate[0]:
            return super_validate

        if instance.status != "payed":
            return False, {"error": "bad_status", "message": "Le contrat n'est pas payé", "details": []}
        return True, {}


    @action(detail=True, methods=['get'])
    def get_contract_pdf(self, request, pk=None):
        contract = self.get_object()
        pdf = contract.render_contract_pdf()
        return HttpResponse(pdf, content_type='application/pdf')

    @action(detail=True, methods=['get'])
    def get_bill_pdf(self, request, pk=None):
        contract = self.get_object()
        pdf = contract.render_bill_pdf()
        return HttpResponse(pdf, content_type='application/pdf')


    @action(detail=True, methods=['get'], url_path='renewal_history')
    def renewal_history(self, request, pk=None):
        contract = self.get_object()
        root = contract
        seen = set()
        while root.renewed_from_id and root.pk not in seen:
            seen.add(root.pk)
            root = root.renewed_from
        chain = []
        current = root
        seen = set()
        while current and current.pk not in seen:
            seen.add(current.pk)
            chain.append(current)
            current = current.renewals.first()
        serializer = ContractSerializer(chain, many=True, context={'request': request})
        return Response(serializer.data)

    @action(detail=True, methods=['post'], url_path='renew')
    def renew(self, request, pk=None):
        source = self.get_object()
        if source.status != 'pending':
            return Response(
                {'error': 'Seul un contrat "En cours" peut être renouvelé.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if source.renewals.filter(status__in=['pending', 'waiting']).exists():
            return Response(
                {'error': 'Ce contrat possède déjà un renouvellement actif.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        end_serializer = EndContractSerializer(source, data=request.data.get('closing', {}))
        end_serializer.is_valid(raise_exception=True)

        serializer = RenewContractSerializer(
            data=request.data,
            context={'request': request, 'source_contract': source, 'end_serializer': end_serializer},
        )
        serializer.is_valid(raise_exception=True)
        # Kilométrage de retour du contrat clôturé : il compte pour la règle des 8 000 km du contrat suivant
        checked = check_contract_blocking(request, source.vehicle, serializer.validated_data['end_date'],
                                          include_status=False, kilometer=end_serializer.validated_data.get('end_kilometer'))
        previous_status = source.vehicle.status
        with transaction.atomic():
            new_contract = serializer.save()
            record_contract_override(request, source.vehicle, checked, previous_status, new_contract)
        from garage.notifications import schedule_refresh
        schedule_refresh(source.vehicle_id)
        return Response(
            ContractSerializer(new_contract, context={'request': request}).data,
            status=201,
        )

    @extend_schema(parameters=[ContractBlockingCheckQuerySerializer], responses=ContractBlockingCheckSerializer)
    @action(detail=False, methods=['get'], url_path='blocking-check', permission_classes=[CanAddContract],
            pagination_class=None, filter_backends=[])
    def blocking_check(self, request):
        """Story 4.4 : conditions qui bloqueraient la création d'un contrat (`vehicle`) ou le renouvellement de
        `renewed_from`, annoncées pendant la saisie. Même calcul que l'envoi final, sans rien écrire."""
        from garage.alerts import get_contract_blocking_conditions
        query = ContractBlockingCheckQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        params = query.validated_data
        renewed_from = params.get('renewed_from')
        if renewed_from is not None:
            vehicle = get_object_or_404(self.get_queryset(), pk=renewed_from).vehicle
        else:
            vehicle = get_object_or_404(Vehicle, pk=params['vehicle'], action=request.user.current_action)
        conditions = get_contract_blocking_conditions(
            vehicle, params.get('end_date'), include_status=renewed_from is None, kilometer=params.get('kilometer'),
        )
        return Response(ContractBlockingCheckSerializer({'blocking_conditions': conditions}).data)

    @extend_schema(
        parameters=[OpenApiParameter('end_kilometer', int, OpenApiParameter.QUERY, required=False)],
        responses=ContractReturnCheckSerializer,
    )
    @action(detail=True, methods=['get'], url_path='return-check')
    def return_check(self, request, pk=None):
        """Story 4.4 : ce qui fera passer le véhicule en maintenance à la clôture, avec le kilométrage de retour saisi."""
        from garage.alerts import get_return_check
        try:
            kilometer = int(request.query_params['end_kilometer'])
        except (KeyError, ValueError):
            kilometer = None
        check = get_return_check(self.get_object(), kilometer)
        return Response(ContractReturnCheckSerializer(check).data)

    @action(detail=True, methods=['get', 'patch'], serializer_class=EndContractSerializer)
    def end(self, request, pk=None):
        contract = self.get_object()
        if request.method == 'GET':
            serializer = EndContractSerializer(contract)
            return Response(serializer.data)
        elif request.method == 'PATCH':
            from garage.models import MileageEntry

            with transaction.atomic():
                # Locked like cancel_end (vehicle, then contract): two simultaneous closings cannot both pass the check
                vehicle = Vehicle.objects.select_for_update().get(pk=contract.vehicle_id)
                contract = Contract.objects.select_for_update().get(pk=contract.pk)
                contract.vehicle = vehicle
                if contract.status not in ('pending', 'waiting'):
                    error = 'Ce contrat est déjà clôturé.'
                    if contract.ended_by and contract.ended_at:
                        ended_at = timezone.localtime(contract.ended_at)
                        error = f"Ce contrat a déjà été clôturé par {contract.ended_by.get_full_name()} le {ended_at:%d/%m/%Y à %H:%M}."
                    return Response({'error': error}, status=400)
                serializer = EndContractSerializer(contract, data=request.data)
                if not serializer.is_valid():
                    return Response(serializer.errors, status=400)
                serializer.save()
                contract.status = 'over'
                contract.ended_at = timezone.now()
                contract.ended_by = request.user
                # Posé ici aussi : le signal de MileageEntry ne suit pas si un relevé est daté dans le futur
                contract.vehicle.kilometer = contract.end_kilometer
                contract.vehicle.status = 'available'
                contract.save()
                contract.vehicle.save()
                MileageEntry.objects.create(
                    vehicle=contract.vehicle,
                    value=contract.end_kilometer,
                    date=contract.ended_at.date(),
                    source='contract_end',
                    source_id=contract.id,
                    author=request.user,
                )
                contract.updateIfPaid()
                # Story 4.3 : au retour, un véhicule à problème repasse en maintenance (kilométrage de retour compris)
                from garage.alerts import apply_automatic_maintenance
                from garage.notifications import notify_return_maintenance, schedule_refresh
                contract.vehicle.refresh_from_db()
                if apply_automatic_maintenance(contract.vehicle):
                    notify_return_maintenance(contract, request.user)
                # Revue 8.3 : l'annulation est refusée si ce statut a changé depuis
                contract.before_end = {**contract.before_end, 'vehicle_status_at_end': contract.vehicle.status}
                contract.save(update_fields=['before_end'])
                schedule_refresh(contract.vehicle_id)
            return Response(serializer.data, status=200)

    @extend_schema(request=None, responses={200: CancelEndContractSerializer, 400: CancelEndRefusalSerializer})
    @action(detail=True, methods=['get', 'post'], url_path='cancel-end', permission_classes=[CancelEndPermission],
            serializer_class=CancelEndContractSerializer)
    def cancel_end(self, request, pk=None):
        contract = self.get_object()
        if request.method == 'POST':
            with transaction.atomic():
                # Locked without join: PostgreSQL refuses FOR UPDATE on a nullable relation
                vehicle = Vehicle.objects.select_for_update().get(pk=contract.vehicle_id)
                contract = Contract.objects.select_for_update().get(pk=contract.pk)
                contract.vehicle = vehicle
                refusal = contract.get_cancel_end_refusal()
                if refusal:
                    return Response(refusal, status=400)
                ended_at = contract.ended_at
                contract.cancel_end(request.user)
                from garage.notifications import reopen_after_cancel_end, schedule_refresh
                reopen_after_cancel_end(vehicle.pk, ended_at)
                schedule_refresh(vehicle.pk)
        return Response(CancelEndContractSerializer(contract, context={'request': request}).data)


class PaymentViewSet(viewsets.ModelViewSet):
    serializer_class = PaymentSerializer
    permission_classes = (ModelPermissionsWithView,)
    queryset = Payment.objects.none()  # modèle lu par les permissions ; la vraie liste vient de get_queryset

    def _contract(self):
        """Contrat de l'URL, limité à l'Action courante (404 sinon : pas de lecture d'une Action à l'autre)."""
        return get_object_or_404(Contract, pk=self.kwargs['contract_pk'], action=self.request.user.current_action)

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Payment.objects.none()
        return Payment.objects.filter(contract=self._contract())

    def get_serializer_context(self):
        return {"contract": self._contract(), "request": self.request}

    def dispatch(self, request, *args, **kwargs):
        # call the initial method of the parent class and check if the contract is payed
        response = super().dispatch(request, *args, **kwargs)
        if response.status_code < 400:
            contract = get_object_or_404(Contract, pk=self.kwargs['contract_pk'])
            contract.updateIfPaid()
        return response

    def destroy(self, request, *args, **kwargs):
        payment = self.get_object()

        if not payment.editable:
            return Response({"error": "not_editable", "message": "Le paiement n'est pas supprimable"}, status=400)
        contract = payment.contract
        response = super().destroy(request, *args, **kwargs)
        contract.updateIfPaid()
        return response

    @action(detail=False, methods=['get'], serializer_class=ContractPaymentSummarySerializer)
    def summary(self, request, *args, **kwargs):
        contract = self._contract()
        serializer = ContractPaymentSummarySerializer(contract)
        return Response(serializer.data)

    @action(detail=True, methods=['get'])
    def get_participation_pdf(self, request, pk=None, contract_pk=None):
        payment = self.get_object()
        pdf = payment.render_participation_pdf()
        return HttpResponse(pdf, content_type='application/pdf')


class UserViewSet(viewsets.ModelViewSet):
    queryset = get_user_model().objects.all()
    serializer_class = UserSerializer
    permission_classes = (permissions.DjangoModelPermissions,)

    filter_backends = [SearchFilter, OrderingFilter, DjangoFilterBackend]
    search_fields = ['username', 'email', 'first_name', 'last_name', 'actions__name']
    filterset_fields = {
        'actions': ['in', 'exact'],
    }


#WhoAmIViewSet is a viewset that returns the current user information using the WhoAmISerializer

class WhoAmIViewSet(viewsets.ViewSet):
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = WhoAmISerializer
    def list(self, request):
        serializer = WhoAmISerializer(request.user)
        return Response(serializer.data)

    @extend_schema(request=WhoAmIPreferencesSerializer, responses=WhoAmISerializer)
    @action(detail=False, methods=['patch'], serializer_class=WhoAmIPreferencesSerializer)
    def preferences(self, request):
        serializer = WhoAmIPreferencesSerializer(request.user, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(WhoAmISerializer(request.user).data)

#UserAction viewset is a viewset that returns the actions of the current user and the currenlty selected action
class UserActionViewSet(viewsets.ViewSet):
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = UserActionSerializer

    def get_serializer_class(self):
        if self.action in MUTATION_ACTION:
            return UserActionUpdateSerializer
        return UserActionSerializer

    def list(self, request):
        user = request.user
        serializer = UserActionSerializer(user)
        return Response(serializer.data)

    def create(self, request):
        #Use the UserActionUpdateSerializer
        serializer = UserActionUpdateSerializer(request.user, data=request.data)
        if serializer.is_valid():
            serializer.save()
            return Response(serializer.data)
        return Response(serializer.errors, status=400)



class ParkingViewSet(viewsets.ModelViewSet):
    permission_classes = (permissions.DjangoModelPermissions,)
    serializer_class = ParkingSerializer
    queryset = Parking.objects.all()

    filter_backends = [OrderingFilter, DjangoFilterBackend]
    filterset_fields = {
        'actions': ['in', 'exact'],
    }



###################
### Stats views ###
###################

class VehicleStatsViewSet(viewsets.ViewSet):
    permission_classes = (permissions.IsAuthenticated,)

    @extend_schema(
    responses={200: serializers.DictField()}
    )
    def list(self, request):
        queryset = Vehicle.objects.all()
        current_action = self.request.user.current_action
        if current_action:
            queryset = queryset.filter(action=current_action)

        total = queryset.count()
        available = queryset.filter(status='available').count()
        rented = queryset.filter(status='rented').count()
        maintenance = queryset.filter(status='maintenance').count()

        return Response({"total": total, "available": available, "rented": rented, "maintenance": maintenance})


class ContractStatsViewSet(viewsets.ViewSet):
    permission_classes = (CanViewContract,)

    @extend_schema(
    responses={200: serializers.DictField()}
    )
    def list(self, request):
        base_qs = Contract.objects.all()
        current_action = self.request.user.current_action
        if current_action:
            base_qs = base_qs.filter(action=current_action)

        queryset = base_qs.filter(archived=False)
        total = queryset.count()
        payed = queryset.filter(status='payed').count()
        pending = queryset.filter(status='pending').count()
        waiting = queryset.filter(status='waiting').count()
        over = queryset.filter(status='over').count()

        current_stats = {"total": total, "payed": payed, "pending": pending, "waiting": waiting, "over": over}

        queryset = base_qs.filter(archived=True)
        total = queryset.count()
        payed = queryset.filter(status='payed').count()
        not_payed = queryset.filter(~Q(status='payed')).count()

        archived_stats = {"total": total, "payed": payed, "not_payed": not_payed}

        return Response({"current": current_stats, "archived": archived_stats})

    @extend_schema(
        request=ReferentGroupSerializer(many=True),
        responses={200: serializers.DictField()}
    )
    @action(detail=False, methods=['post'])
    def ongoing_grouped(self, request):
        queryset = Contract.objects.filter(Q(status="pending") | Q(status="waiting"), Q(archived=False))
        user_currect_action = self.request.user.current_action
        if user_currect_action:
            queryset = queryset.filter(action=user_currect_action)

        serializer = ReferentGroupSerializer(data=request.data, many=True)
        if serializer.is_valid():
            groupedStats = {}
            for group in serializer.validated_data:
                ref_list = group['referents']
                filtered_qs = queryset.filter(referent__in=ref_list)
                groupedStats[group['id']] = filtered_qs.count()
            return Response(groupedStats)
        return Response(serializer.errors, status=400)

