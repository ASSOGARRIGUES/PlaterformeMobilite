"""Envois de la fiche de contrôle saisie hors ligne (story 6.1).

- **Une seule fois** : une requête porte un en-tête `Idempotency-Key` (UUID). La clé est insérée en premier, dans la même
  transaction que la modification ; rejouée, la requête renvoie le résultat de la première (objet sérialisé de nouveau :
  le corps n'est pas gardé, il contient des URL de photos signées). Deux requêtes simultanées avec la même clé : la
  seconde échoue sur la contrainte unique avant d'avoir rien écrit, puis relit le résultat de la première.
- **La saisie la plus récente gagne (D5)** : chaque champ porte l'heure où il a été écrit sur l'appareil
  (`written_at`) ; un champ plus ancien que celui en base est ignoré et cité dans `ignored_fields`.
"""
import datetime
import uuid

from django.db import IntegrityError, transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import serializers
from rest_framework.exceptions import APIException

from .models import IdempotentRequest

HEADER = 'HTTP_IDEMPOTENCY_KEY'
FINISHED_HEADER = 'HTTP_X_FINISHED_AT'


class SheetConflict(APIException):
    """409 avec un code lisible par l'envoi : la fiche n'accepte plus de saisies (validée, expirée)."""
    status_code = 409

    def __init__(self, code, message):
        super().__init__({'code': code, 'message': message})


def request_key(request):
    """Clé de la requête, None sans en-tête (comportement d'avant la 6.1) ; 400 si elle n'est pas un UUID."""
    raw = request.META.get(HEADER)
    if raw in (None, ''):
        return None
    try:
        return uuid.UUID(str(raw))
    except ValueError:
        raise serializers.ValidationError({'idempotency_key': "En-tête Idempotency-Key mal formé : un UUID est attendu."})


def _replayed(request, key, replay):
    row = IdempotentRequest.objects.filter(user=request.user, key=key, status_code__isnull=False).first()
    return None if row is None else replay(row)


def run_once(request, key, mutate, replay):
    """Exécute `mutate()` une seule fois pour (utilisateur, clé).

    `mutate()` s'exécute dans la transaction de la clé et renvoie `(response, kind, object_id)`. `kind` à None : la
    modification est annulée avec la clé (validation qui demande une confirmation : la rejouer ne doit pas la faire
    passer pour faite). `replay(row)` construit la réponse d'une requête déjà traitée.

    L'`IntegrityError` est attrapée hors du bloc atomique : PostgreSQL refuse toute lecture dans une transaction en erreur.
    """
    done = _replayed(request, key, replay)
    if done is not None:
        return done
    try:
        with transaction.atomic():
            row = IdempotentRequest.objects.create(user=request.user, key=key, kind='sheet')
            response, kind, object_id = mutate()
            if kind is None:
                transaction.set_rollback(True)
            else:
                row.kind, row.object_id, row.status_code = kind, object_id, response.status_code
                # Champs ignorés (D5) : à renvoyer au rejeu, sinon l'appareil croirait sa valeur acceptée
                data = response.data if isinstance(response.data, dict) else {}
                row.ignored_fields = list(data.get('ignored_fields') or [])
                row.save(update_fields=['kind', 'object_id', 'status_code', 'ignored_fields'])
    except IntegrityError:
        done = _replayed(request, key, replay)
        if done is not None:
            return done
        raise
    return response


def written_time(value, now):
    """Heure de saisie envoyée par l'appareil, comparée en date et heure (jamais en texte) ; absente ou illisible :
    maintenant ; dans le futur (horloge du téléphone en avance) : ramenée à maintenant."""
    try:
        parsed = parse_datetime(value) if isinstance(value, str) else None
    except ValueError:  # bon format, date impossible (30 février)
        parsed = None
    if parsed is None:
        return now
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, datetime.timezone.utc)
    return min(parsed, now)


def finished_time(request, sheet):
    """Heure du clic sur « Terminer » d'un contrôle terminé hors ligne (en-tête `X-Finished-At`, story 6.1, D3), bornée
    entre l'ouverture de la fiche et maintenant ; None sans en-tête. Toutes les requêtes d'une fiche terminée la
    portent : après 24 h, leur expiration se juge à cette heure, pas à l'arrivée."""
    raw = request.META.get(FINISHED_HEADER)
    if raw in (None, ''):
        return None
    return max(written_time(raw, timezone.now()), sheet.created_at)


def stored_time(sheet, field_key):
    """Heure de saisie d'un champ enregistrée en base, None si aucune."""
    raw = sheet.written_at.get(field_key) if isinstance(sheet.written_at, dict) else None
    return written_time(raw, timezone.now()) if raw else None


def is_older(sheet, field_key, when):
    """Le champ a été écrit en base après `when` (saisie plus récente, autre appareil)."""
    stored = stored_time(sheet, field_key)
    return stored is not None and stored > when


def stamp(sheet, times):
    """Ajoute des heures de saisie (`{clé: datetime}`) et les enregistre ; la fiche doit être verrouillée par l'appelant."""
    if not times:
        return
    sheet.written_at = {**(sheet.written_at or {}), **{key: when.isoformat() for key, when in times.items()}}
    type(sheet).objects.filter(pk=sheet.pk).update(written_at=sheet.written_at)


def unstamp(sheet, field_key):
    if field_key in (sheet.written_at or {}):
        sheet.written_at = {key: value for key, value in sheet.written_at.items() if key != field_key}
        type(sheet).objects.filter(pk=sheet.pk).update(written_at=sheet.written_at)
