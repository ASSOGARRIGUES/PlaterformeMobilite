import filetype
from drf_extra_fields.fields import Base64FileField
from rest_framework.exceptions import ValidationError

SCAN_MAX_BYTES = 2 * 1024 * 1024


class Base64ScanField(Base64FileField):
    """Scan d'un procès-verbal en base64 : PDF ou photo (JPEG, PNG, WebP), 2 Mo au plus.

    Le type est lu dans les octets du fichier, jamais dans l'en-tête `data:` envoyé par le client.
    """
    ALLOWED_TYPES = ['pdf', 'jpg', 'png', 'webp']
    INVALID_FILE_MESSAGE = "Le scan du PV n'a pas pu être lu."
    INVALID_TYPE_MESSAGE = "Format non accepté : importez un PDF ou prenez le PV en photo (JPEG, PNG ou WebP)."

    def get_file_extension(self, filename, decoded_file):
        kind = filetype.guess(decoded_file)
        return kind.extension if kind else None

    def to_internal_value(self, data):
        file = super().to_internal_value(data)
        if file is not None and file.size > SCAN_MAX_BYTES:
            if file.name.endswith('.pdf'):
                message = ("Ce PDF dépasse la limite de 2 Mo. Prenez plutôt le PV en photo : "
                           "elle est compressée automatiquement.")
            else:
                message = "Cette photo dépasse la limite de 2 Mo."
            raise ValidationError(message)
        return file
