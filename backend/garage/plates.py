"""Plaques d'immatriculation (story 5.3) : en base, une plaque est stockée avec ou sans tirets (AB-123-CD, AB123CD).
Réutilisé par la lecture de plaque du bouton + (story 9.1)."""
import re

from django.db.models import Value
from django.db.models.functions import Replace, Upper

_SEPARATORS = re.compile(r'[-\s]+')


def normalize_plate(text):
    """Majuscules, sans tirets ni espaces : « ab 123-cd » → « AB123CD »."""
    return _SEPARATORS.sub('', text or '').upper()


def filter_by_plate(queryset, text, field='imat'):
    """Véhicules dont la plaque normalisée contient `text` normalisé. Partagé par la recherche de la page Véhicules
    et le filtre `plate` du bouton + (story 9.1, D10). Saisie vide une fois normalisée : None, rien à comparer."""
    plate = normalize_plate(text)
    if not plate:
        return None
    normalized = Upper(Replace(Replace(field, Value('-'), Value('')), Value(' '), Value('')))
    return queryset.annotate(imat_norm=normalized).filter(imat_norm__contains=plate)
