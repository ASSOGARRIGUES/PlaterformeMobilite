from rest_framework import permissions


class ModelPermissionsWithView(permissions.DjangoModelPermissions):
    """
    `DjangoModelPermissions` ne contrôle que l'écriture : toute personne connectée peut lire. Ici la lecture (GET, HEAD)
    exige aussi la permission `view_<modèle>` (contrats, bénéficiaires, paiements : données personnelles et financières).
    """
    perms_map = {
        **permissions.DjangoModelPermissions.perms_map,
        'GET': ['%(app_label)s.view_%(model_name)s'],
        'HEAD': ['%(app_label)s.view_%(model_name)s'],
    }


class CanViewContract(permissions.BasePermission):
    """Statistiques de contrats : connecté et `api.view_contract`."""

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.has_perm('api.view_contract'))


class CanAddContract(permissions.BasePermission):
    """Aperçu des blocages d'un contrat : même droit que sa création ou son renouvellement (`api.add_contract`)."""

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.has_perm('api.add_contract'))
