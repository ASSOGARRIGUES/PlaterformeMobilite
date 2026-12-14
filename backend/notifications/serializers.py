from rest_framework import serializers

from api.models import Contract, Vehicle
from core.serializers import ActionSerializer
from .models import Notification


class NotificationVehicleSerializer(serializers.ModelSerializer):
    action = ActionSerializer(read_only=True)

    class Meta:
        model = Vehicle
        fields = ['id', 'imat', 'action']


class NotificationContractSerializer(serializers.ModelSerializer):
    class Meta:
        model = Contract
        fields = ['id', 'action']
        read_only_fields = fields


class NotificationSerializer(serializers.ModelSerializer):
    """`action` du véhicule et du contrat : le front change d'Action avant d'ouvrir un lien (elles peuvent différer
    après un transfert de véhicule)."""
    vehicle = NotificationVehicleSerializer(read_only=True, allow_null=True)
    contract = NotificationContractSerializer(read_only=True, allow_null=True)

    class Meta:
        model = Notification
        fields = ['id', 'kind', 'message', 'critical', 'created_at', 'vehicle', 'contract']
        read_only_fields = fields
