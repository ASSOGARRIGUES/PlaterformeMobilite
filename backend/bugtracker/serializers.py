from rest_framework import serializers

from .fields import Base64TextFileField
from .models import Bug
from api.serializers import UserSerializer


class BugSerializer(serializers.ModelSerializer):
    logfile = Base64TextFileField(required=False)
    reporter = UserSerializer(read_only=True)
    class Meta:
        model = Bug
        fields = '__all__'

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # Le journal de la console peut contenir des données personnelles : réservé à l'équipe technique.
        request = self.context.get('request')
        if request is None or not request.user.is_staff:
            data['logfile'] = None
        return data

    def create(self, validated_data):
        validated_data['reporter'] = self.context['request'].user
        return super().create(validated_data)

