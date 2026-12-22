"""Portée du module garage (story 5.3) : la seule règle qui décide quelles Actions un utilisateur voit.

Avec garage.view_all_actions (groupe « Garagiste ») : toutes ses Actions, sans changer d'Action. Sans ce droit :
l'Action courante. Le superutilisateur a tous les droits, donc toutes les Actions (User.get_actions)."""
from core.models import Action


def garage_actions(user):
    """Queryset des Actions visibles (vide sans Action courante)."""
    if user.has_perm('garage.view_all_actions'):
        return user.get_actions()
    if user.current_action_id is None:
        return Action.objects.none()
    return Action.objects.filter(pk=user.current_action_id)


def vehicle_in_garage_scope(user, vehicle):
    if user.has_perm('garage.view_all_actions'):
        return user.get_actions().filter(pk=vehicle.action_id).exists()
    return vehicle.action_id is not None and vehicle.action_id == user.current_action_id
