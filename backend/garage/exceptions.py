from rest_framework.exceptions import APIException


class BlockingConditionsError(APIException):
    """Action refusée par des conditions bloquantes (story 4.3) : 400 {"blocking_conditions": [...]}.

    Le détail est gardé tel quel (booléen `overridable` compris) : une ValidationError le transformerait en chaînes.
    """
    status_code = 400
    default_code = 'blocking_conditions'

    def __init__(self, conditions):
        super().__init__()
        self.detail = {'blocking_conditions': conditions}
