from .scope import garage_actions


class GarageMultiActionMixin:
    """
    Remplace le filtrage standard current_action pour les viewsets garage : les fiches des véhicules de
    garage_actions(user), soit toutes ses Actions avec garage.view_all_actions, sinon l'Action courante.
    """
    def get_queryset(self):
        return super().get_queryset().filter(vehicle__action__in=garage_actions(self.request.user))
