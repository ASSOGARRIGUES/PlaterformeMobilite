"""Médias protégés par URL signée qui expire.

Les fichiers téléversés (photos de véhicule, journaux de bug…) ne sont plus servis en accès libre sous /media/.
Le stockage par défaut renvoie, pour tout FileField / ImageField, une URL signée qui expire :

    /api/media/<chemin>?exp=<horodatage>&sig=<signature>

L'URL n'est remise que par l'API, après authentification et contrôle des droits sur l'objet ; elle sert
ensuite telle quelle dans une balise <img>, qui ne peut pas envoyer le jeton JWT. La vue `protected_media`
vérifie la signature et l'expiration puis, en production, délègue l'envoi à nginx (X-Accel-Redirect vers un
emplacement `internal`). En développement, Django envoie le fichier lui-même.

L'expiration est arrondie à l'heure : pendant une heure, un même fichier a la même URL, ce qui laisse le
navigateur la garder en cache.
"""
import mimetypes
import os
import time
from urllib.parse import quote, urlencode

from django.conf import settings
from django.core import signing
from django.core.exceptions import SuspiciousFileOperation
from django.core.files.storage import FileSystemStorage
from django.http import FileResponse, Http404, HttpResponse, HttpResponseForbidden
from django.utils._os import safe_join
from django.utils.crypto import constant_time_compare

SALT = 'mobiliteNew.media.protected'
HOUR = 3600

# Types affichés dans le navigateur ; tout le reste est proposé au téléchargement.
INLINE_CONTENT_TYPES = {'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'}


def _signature(name, exp):
    return signing.Signer(salt=SALT).signature(f'{name}:{exp}')


def compute_expiry(now=None):
    """Fin de l'heure en cours + MEDIA_URL_TTL_HOURS (validité de TTL à TTL + 1 heure)."""
    now = int(time.time() if now is None else now)
    return (now // HOUR + 1) * HOUR + settings.MEDIA_URL_TTL_HOURS * HOUR


def signed_media_url(name, now=None):
    name = name.replace('\\', '/').lstrip('/')
    exp = compute_expiry(now)
    return f"{settings.PROTECTED_MEDIA_URL}{quote(name)}?{urlencode({'exp': exp, 'sig': _signature(name, exp)})}"


class ProtectedMediaStorage(FileSystemStorage):
    """Stockage par défaut : mêmes fichiers sur disque, URL signées au lieu de /media/."""

    def url(self, name):
        if name is None:
            raise ValueError("This file is not accessible via a URL.")
        return signed_media_url(name)


def protected_media(request, path):
    exp = request.GET.get('exp', '')
    sig = request.GET.get('sig', '')
    now = int(time.time())
    if not exp.isdigit() or int(exp) <= now or not constant_time_compare(sig, _signature(path, exp)):
        return HttpResponseForbidden()

    try:
        full_path = safe_join(settings.MEDIA_ROOT, path)
    except SuspiciousFileOperation:
        raise Http404()
    if not os.path.isfile(full_path):
        raise Http404()

    content_type = mimetypes.guess_type(full_path)[0] or 'application/octet-stream'
    if settings.MEDIA_X_ACCEL:
        response = HttpResponse(content_type=content_type)
        response['X-Accel-Redirect'] = settings.MEDIA_X_ACCEL_PREFIX + quote(path)
    else:
        response = FileResponse(open(full_path, 'rb'), content_type=content_type)

    disposition = 'inline' if content_type in INLINE_CONTENT_TYPES else 'attachment'
    response['Content-Disposition'] = f"{disposition}; filename*=UTF-8''{quote(os.path.basename(path))}"
    response['Cache-Control'] = f'private, max-age={int(exp) - now}'
    response['X-Content-Type-Options'] = 'nosniff'
    return response
