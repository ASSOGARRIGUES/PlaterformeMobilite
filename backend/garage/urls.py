from django.urls import path
from rest_framework.routers import DefaultRouter
from .views import TaskCatalogViewSet, MileageHistoryViewSet, InterventionSheetViewSet, InspectionSheetViewSet, MaintenanceViewSet, GarageConfigView, TechnicalControlViewSet, VehicleStatusView, NotificationViewSet

router = DefaultRouter()
router.register(r'task-catalog', TaskCatalogViewSet, basename='task-catalog')
router.register(r'mileage/(?P<vehicle_pk>[^/.]+)', MileageHistoryViewSet, basename='vehicle-mileage')
router.register(r'intervention', InterventionSheetViewSet, basename='intervention')
router.register(r'inspection', InspectionSheetViewSet, basename='inspection')
router.register(r'technical-control', TechnicalControlViewSet, basename='technical-control')
router.register(r'maintenance', MaintenanceViewSet, basename='maintenance')
router.register(r'notification', NotificationViewSet, basename='notification')

urlpatterns = [
    path('config/', GarageConfigView.as_view(), name='garage-config'),
    path('vehicle/<int:pk>/status/', VehicleStatusView.as_view(), name='garage-vehicle-status'),
] + router.urls
