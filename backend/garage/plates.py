"""Plaques d'immatriculation (story 5.3) : en base, une plaque est stockée avec ou sans tirets (AB-123-CD, AB123CD).
Réutilisé par la lecture de plaque du bouton + (story 9.1)."""
import re

_SEPARATORS = re.compile(r'[-\s]+')


def normalize_plate(text):
    """Majuscules, sans tirets ni espaces : « ab 123-cd » → « AB123CD »."""
    return _SEPARATORS.sub('', text or '').upper()
