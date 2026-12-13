from django.conf import settings
from django.db import models


class NotificationConfig(models.Model):
    """Réglages des notifications, une seule ligne."""
    emails_enabled = models.BooleanField(
        "envoyer les e-mails", default=True,
        help_text="Décoché : plus aucun e-mail de notification. Les notifications dans l'application continuent, et les "
                  "e-mails en attente ne partiront pas à la réactivation."
    )

    class Meta:
        verbose_name = "Configuration des notifications"
        verbose_name_plural = "Configuration des notifications"

    def __str__(self):
        return "Configuration des notifications"

    @classmethod
    def get(cls):
        return cls.objects.get_or_create(pk=1)[0]

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)
        if not self.emails_enabled:
            # Coupure : les e-mails en attente ne partiront pas non plus à la réactivation
            Notification.objects.filter(email_status='pending').update(email_status='disabled')


class Notification(models.Model):
    """Événement signalé à un destinataire, dans l'application et par e-mail. Créé seulement par
    notifications.services.notify. Distinct des annonces de version envoyées à tous (inappcom)."""
    # Liste des genres connus de l'application (libellés de l'admin, icônes du front). Qui est prévenu, quand et avec
    # quel texte : décidé par l'app qui appelle notify (ex. garage/notifications.py), jamais ici.
    KIND_CHOICES = [
        ('ct_expiring', 'CT bientôt expiré (véhicule loué)'),
        ('ct_immobilized', 'CT immobilisant (véhicule loué)'),
        ('ct_reminder', 'Rappel : CT immobilisant, véhicule pas rentré'),
        ('counter_visit_due', 'Contre-visite à faire'),
        ('counter_visit_deadline', 'Contre-visite : délai dépassé'),
        ('blocking_condition', "Condition bloquante à la validation d'une fiche"),
        ('return_maintenance', 'Passage en maintenance au retour'),
    ]
    EMAIL_STATUS_CHOICES = [
        ('pending', 'À envoyer'),
        ('sent', 'Envoyé'),
        ('disabled', 'Non envoyé (e-mails coupés)'),
        ('cancelled', 'Annulé'),
        ('resolved', "Non envoyé (réglé avant l'envoi)"),
    ]

    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='notifications')
    vehicle = models.ForeignKey(
        'api.Vehicle', null=True, blank=True, on_delete=models.CASCADE, related_name='notifications',
    )
    contract = models.ForeignKey(
        'api.Contract', null=True, blank=True, on_delete=models.SET_NULL, related_name='notifications',
    )
    kind = models.CharField(max_length=30, choices=KIND_CHOICES)
    message = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)
    critical = models.BooleanField(
        "critique", default=False, help_text="Danger ou interdiction légale : mise en avant, en tête de liste et dans l'e-mail",
    )
    read_at = models.DateTimeField("lue le", null=True, blank=True)
    resolved_at = models.DateTimeField(
        "réglée le", null=True, blank=True,
        help_text="Le problème n'existe plus, que la notification ait été lue ou non. Posée par l'app qui l'a créée",
    )
    dedup_key = models.CharField(max_length=100, help_text="Identifie l'événement : une seule notification par destinataire")
    series = models.CharField(
        max_length=100, blank=True, db_index=True,
        help_text="Commun à une notification et à ses rappels : annuler l'une arrête toute la série",
    )
    email_subject = models.CharField(max_length=200)
    email_note = models.TextField(blank=True, help_text="Phrase ajoutée à l'e-mail seulement")
    email_status = models.CharField(max_length=10, choices=EMAIL_STATUS_CHOICES, default='pending')
    emailed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Notification"
        verbose_name_plural = "Notifications"
        ordering = ['-created_at', '-id']
        constraints = [
            models.UniqueConstraint(fields=['recipient', 'dedup_key'], name='unique_notification_per_recipient'),
        ]

    def __str__(self):
        return f"{self.get_kind_display()} — {self.recipient}"
