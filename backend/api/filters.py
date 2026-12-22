import django_filters
from django.db.models import Q
from django_filters.rest_framework import FilterSet
from rest_framework.filters import OrderingFilter, SearchFilter

from .models import Vehicle


class StableOrderingFilter(OrderingFilter):
    """Ends every ordering with the id: without it, PostgreSQL may skip or repeat ties between pages."""

    def get_ordering(self, request, queryset, view):
        ordering = list(super().get_ordering(request, queryset, view) or [])
        descending = bool(ordering) and ordering[-1].startswith('-')
        return [*ordering, '-id' if descending else 'id']


class OrFilterSet(FilterSet):
    def OR(self, queryset, field_name, value):
        if not hasattr(self, "groups"):
            setattr(self, "groups", {})

        self.groups[field_name] = value
        return queryset

    @property
    def qs(self):
        base_queryset = super().qs

        if not hasattr(self, "groups"):
            return base_queryset

        query = Q()
        for key, value in self.groups.items():
            query |= Q(**{key: value})

        filtered = base_queryset.filter(query).distinct()
        return filtered


class VehicleFilter(OrFilterSet):
    status__or = django_filters.ChoiceFilter("status", choices=Vehicle.STATUS_CHOICES, method="OR", label="Status or")
    contracts__or = django_filters.NumberFilter("contracts", method="OR")
    plate = django_filters.CharFilter(method='filter_plate', label="Plaque, avec ou sans tirets")

    def filter_plate(self, queryset, name, value):
        from garage.plates import filter_by_plate

        by_plate = filter_by_plate(queryset, value)
        return queryset if by_plate is None else by_plate

    class Meta:
        model = Vehicle
        fields = {
            'id': ["in", "exact"],
            'fleet_id': ["in", "exact"],
            'action': ["in", "exact"],
            'status': ["in", "exact"],
            'contracts': ["in", "exact"],
            'fuel_type': ["in", "exact"],
            'transmission': ["in", "exact"],
            'type': ["in", "exact"],
        }






class VehicleSearchFilter(SearchFilter):
    """Recherche habituelle, plus la plaque normalisée (story 5.3) : « ab123 », « AB 123 » et « AB-123 » trouvent
    AB-123-CD comme AB123CD. Comparaison en base, sur la saisie brute normalisée."""

    def filter_queryset(self, request, queryset, view):
        from garage.plates import filter_by_plate

        found = super().filter_queryset(request, queryset, view)
        by_plate = filter_by_plate(queryset, request.query_params.get(self.search_param, ''))
        if by_plate is None:
            return found
        return queryset.filter(Q(pk__in=found.values('pk')) | Q(pk__in=by_plate.values('pk')))
