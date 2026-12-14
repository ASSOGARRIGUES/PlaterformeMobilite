from django.contrib import admin

from .models import Notification, NotificationConfig
from .services import cancel_notifications


@admin.register(NotificationConfig)
class NotificationConfigAdmin(admin.ModelAdmin):
    def has_add_permission(self, request):
        return not NotificationConfig.objects.exists()

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    """Notifications envoyées : consultation, et annulation des e-mails et rappels par un superutilisateur."""
    list_display = ('created_at', 'kind', 'vehicle', 'recipient', 'critical', 'email_status', 'emailed_at', 'read_at', 'resolved_at')
    list_filter = (
        'kind', 'critical', ('read_at', admin.EmptyFieldListFilter), ('resolved_at', admin.EmptyFieldListFilter), 'email_status',
        'created_at',
    )
    search_fields = ('vehicle__imat', 'recipient__email', 'recipient__last_name')
    list_select_related = ('vehicle', 'recipient')
    actions = ['cancel_emails_and_reminders']

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        # Jamais depuis ces pages. Ailleurs, Django pose la question avant de supprimer en cascade (compte, véhicule)
        match = request.resolver_match
        if match and (match.url_name or '').startswith('notifications_notification_'):
            return False
        return super().has_delete_permission(request, obj)

    def has_cancel_permission(self, request):
        return request.user.is_active and request.user.is_superuser

    # Permission propre à l'action : sans droit de modification, Django masquerait une action qui l'exige
    @admin.action(description="Annuler les e-mails et les rappels", permissions=['cancel'])
    def cancel_emails_and_reminders(self, request, queryset):
        cancel_notifications(list(queryset))
        self.message_user(request, "E-mails en attente et rappels annulés pour les notifications choisies.")
