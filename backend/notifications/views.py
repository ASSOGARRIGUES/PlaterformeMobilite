import django_filters
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import Notification
from .serializers import NotificationSerializer


class NotificationFilter(django_filters.rest_framework.FilterSet):
    unread = django_filters.BooleanFilter(field_name='read_at', lookup_expr='isnull')

    class Meta:
        model = Notification
        fields = ['unread']


class NotificationViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):
    """Mes notifications, toutes Actions confondues : filtrées sur le destinataire, pas sur
    `current_action`."""
    queryset = Notification.objects.select_related('vehicle__action', 'contract')
    serializer_class = NotificationSerializer
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend]
    filterset_class = NotificationFilter

    def get_queryset(self):
        if getattr(self, 'swagger_fake_view', False):
            return Notification.objects.none()
        return super().get_queryset().filter(recipient=self.request.user)

    @extend_schema(request=None, responses={204: None})
    @action(detail=True, methods=['post'], url_path='read')
    def read(self, request, pk=None):
        notification = self.get_object()
        if notification.read_at is None:
            notification.read_at = timezone.now()
            notification.save(update_fields=['read_at'])
        return Response(status=204)

    @extend_schema(request=None, responses={204: None})
    @action(detail=False, methods=['post'], url_path='read-all')
    def read_all(self, request):
        self.get_queryset().filter(read_at__isnull=True).update(read_at=timezone.now())
        return Response(status=204)
