"""Règles communes aux fiches d'intervention, de contrôle et aux contrôles techniques (kilométrage, date, relevé km)."""
from datetime import datetime, timezone as dt_timezone

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from api.models import Vehicle
from .models import MileageEntry


def check_start_mileage(vehicle, start_mileage, effective_start_date, field='start_mileage', written_at=None):
    """Refuse un kilométrage de départ inférieur à la référence connue à cette date (story 2.9).

    `field` : clé de l'erreur renvoyée (`mileage` pour un contrôle technique). `written_at` : heure de saisie du
    kilométrage d'un contrôle envoyé en retard (story 6.1, D4) ; les relevés du même jour faits après ne comptent pas."""
    reference = None
    if effective_start_date is not None:
        entries = MileageEntry.objects.filter(vehicle=vehicle, date__lte=effective_start_date)
        if written_at is not None:
            entries = entries.exclude(date=effective_start_date, created_at__gt=written_at)
        reference = (
            entries
            .order_by('-date', '-created_at', '-id')
            .first()
        )
    if reference is None and written_at is not None and MileageEntry.objects.filter(
            vehicle=vehicle, date=effective_start_date, created_at__gt=written_at).exists():
        # Seuls des relevés du même jour faits après la saisie existaient : `vehicle.kilometer` en vient, il n'est pas
        # une référence. Sans eux, la règle d'avant s'applique (revue de code)
        return
    if reference is not None:
        reference_km = reference.value
        reference_label = f"au kilométrage relevé le {reference.date:%d/%m/%Y}"
    else:
        reference_km = vehicle.kilometer
        reference_label = "au kilométrage actuel du véhicule"
    if start_mileage < reference_km:
        raise serializers.ValidationError({
            field: f"Le kilométrage ({start_mileage}) ne peut pas être inférieur "
                              f"{reference_label} ({reference_km})."
        })


def check_start_date_not_future(start_date, field='start_date', label="La date de début"):
    if start_date is not None and start_date > timezone.localdate():
        raise serializers.ValidationError({
            field: f"{label} ne peut pas être postérieure à aujourd'hui."
        })


def create_sheet_mileage_entry(sheet, source, user, created_at=None):
    """Crée le relevé km d'une fiche validée et renvoie la liste d'avertissements (non bloquants).

    Le kilométrage saisi est celui à l'entrée du véhicule : le relevé est daté à la date de début
    (et non de fin), sans quoi une fiche antidatée serait datée d'aujourd'hui et ferait reculer
    Vehicle.kilometer.
    """
    _, warnings = create_mileage_entry(sheet.vehicle, sheet.start_mileage, sheet.start_date, source, sheet.id, user, created_at)
    return warnings


def create_mileage_entry(vehicle, value, mileage_date, source, source_id, user, created_at=None):
    """Crée un relevé km et renvoie (relevé, avertissements) : `mileage_not_applied` si un relevé plus récent existe."""
    mileage_entry = MileageEntry.objects.create(
        vehicle=vehicle,
        value=value,
        date=mileage_date,
        source=source,
        source_id=source_id,
        author=user,
        # Contrôle terminé hors ligne : l'heure du clic, pour départager les relevés du même jour (story 6.1, D4)
        **({'created_at': created_at} if created_at is not None else {}),
    )

    more_recent_entry = (
        MileageEntry.objects
        .filter(vehicle=vehicle)
        .exclude(pk=mileage_entry.pk)
        .order_by('-date', '-created_at', '-id')
        .first()
    )
    warnings = []
    def rank(entry):
        # Un relevé sans heure (antérieur à la 0033) passe avant ceux du même jour : jamais une comparaison avec None
        return entry.date, entry.created_at or datetime.min.replace(tzinfo=dt_timezone.utc), entry.id
    if more_recent_entry and rank(more_recent_entry) > rank(mileage_entry):
        warnings.append({
            'code': 'mileage_not_applied',
            'message': f"Le kilométrage du véhicule n'a pas été mis à jour : une saisie plus récente "
                       f"({more_recent_entry.value} km au {more_recent_entry.date:%d/%m/%Y}) existe déjà. "
                       f"Si l'une des deux valeurs est erronée, corrigez-la depuis l'historique kilométrique "
                       f"du véhicule.",
            'more_recent_entry': {
                'value': more_recent_entry.value,
                'date': more_recent_entry.date.isoformat(),
            },
        })
    return mileage_entry, warnings


def sheet_mileage_chain(source, source_id):
    """Relevé km d'une fiche suivi de ses corrections successives (vide si la fiche n'en a pas)."""
    entry = MileageEntry.objects.filter(source=source, source_id=source_id, corrects__isnull=True).first()
    if entry is None:
        return []
    chain = [entry]
    while True:
        correction = MileageEntry.objects.filter(corrects=chain[-1]).first()
        if correction is None:
            return chain
        chain.append(correction)


def chain_root(entry):
    """Relevé d'origine d'une correction (le relevé lui-même s'il n'en corrige aucun)."""
    while entry.corrects_id:
        entry = entry.corrects
    return entry


def sync_sheet_mileage_date(sheet, source, new_date=None):
    """Reporte un changement de date d'une fiche validée (ou d'un contrôle technique) sur son relevé km
    et ses corrections. `new_date` : date à reporter, `sheet.start_date` par défaut."""
    new_date = new_date or sheet.start_date
    with transaction.atomic():
        chain = sheet_mileage_chain(source, sheet.id)
        if not chain:
            return
        MileageEntry.objects.filter(pk__in=[e.pk for e in chain]).update(date=new_date)
        latest = MileageEntry.objects.filter(
            vehicle=sheet.vehicle, is_corrected=False
        ).order_by('-date', '-created_at', '-id').first()
        if latest:
            Vehicle.objects.filter(pk=sheet.vehicle_id).update(kilometer=latest.value)
