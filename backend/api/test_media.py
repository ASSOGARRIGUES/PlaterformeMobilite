"""Médias protégés (mobiliteNew/media.py) : URL signées, vue, journaux de bug, non-régression des PDF."""
import base64
import shutil
import tempfile
import time
from io import BytesIO
from unittest import mock
from urllib.parse import parse_qs, urlparse

from django.contrib.auth.models import Permission
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APITestCase

from api.tests import (
    make_action, make_beneficiary, make_contract, make_parking, make_payment, make_user, make_vehicle,
)
from bugtracker.models import Bug
from mobiliteNew.media import HOUR, ProtectedMediaStorage, compute_expiry, signed_media_url

MEDIA_ROOT = tempfile.mkdtemp(prefix='media-tests-')


def png_bytes():
    buffer = BytesIO()
    Image.new('RGB', (4, 4), 'red').save(buffer, format='PNG')
    return buffer.getvalue()


def split(url):
    parsed = urlparse(url)
    return parsed.path, {k: v[0] for k, v in parse_qs(parsed.query).items()}


@override_settings(MEDIA_ROOT=MEDIA_ROOT, MEDIA_X_ACCEL=False, MEDIA_URL_TTL_HOURS=6)
class MediaTestBase(TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA_ROOT, ignore_errors=True)

    def save_file(self, name='vehicles/photo.png', content=None):
        return default_storage.save(name, ContentFile(content if content is not None else png_bytes()))


class SignedUrlTest(MediaTestBase):
    def test_default_storage_is_protected(self):
        self.assertIsInstance(default_storage, ProtectedMediaStorage)

    def test_url_is_signed_and_not_public_media(self):
        name = self.save_file()
        url = default_storage.url(name)
        path, query = split(url)
        self.assertEqual(path, f'/api/media/{name}')
        self.assertIn('exp', query)
        self.assertIn('sig', query)
        self.assertNotIn('/media/vehicles', url.replace('/api/media/', ''))

    def test_url_is_stable_within_the_hour(self):
        start = 1_700_000_000 // HOUR * HOUR
        self.assertEqual(signed_media_url('a.png', now=start + 1), signed_media_url('a.png', now=start + HOUR - 1))
        self.assertNotEqual(signed_media_url('a.png', now=start + 1), signed_media_url('a.png', now=start + HOUR + 1))

    def test_expiry_is_between_ttl_and_ttl_plus_one_hour(self):
        now = 1_700_000_123
        remaining = compute_expiry(now) - now
        self.assertGreater(remaining, 6 * HOUR)
        self.assertLessEqual(remaining, 7 * HOUR)


class ProtectedMediaViewTest(MediaTestBase):
    def test_valid_signature_serves_file(self):
        name = self.save_file()
        response = self.client.get(default_storage.url(name))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(b''.join(response.streaming_content), png_bytes())
        self.assertEqual(response['Content-Type'], 'image/png')
        self.assertTrue(response['Content-Disposition'].startswith('inline'))
        self.assertTrue(response['Cache-Control'].startswith('private, max-age='))
        self.assertEqual(response['X-Content-Type-Options'], 'nosniff')

    def test_text_file_is_downloaded_not_displayed(self):
        name = self.save_file('logs/log.txt', b'console log')
        response = self.client.get(default_storage.url(name))
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response['Content-Disposition'].startswith('attachment'))

    def test_missing_signature_is_forbidden(self):
        name = self.save_file()
        self.assertEqual(self.client.get(f'/api/media/{name}').status_code, 403)

    def test_tampered_signature_is_forbidden(self):
        name = self.save_file()
        path, query = split(default_storage.url(name))
        query['sig'] = query['sig'][:-1] + ('A' if query['sig'][-1] != 'A' else 'B')
        self.assertEqual(self.client.get(path, query).status_code, 403)

    def test_tampered_expiry_is_forbidden(self):
        name = self.save_file()
        path, query = split(default_storage.url(name))
        query['exp'] = str(int(query['exp']) + HOUR)
        self.assertEqual(self.client.get(path, query).status_code, 403)

    def test_signature_of_another_file_is_forbidden(self):
        name = self.save_file('vehicles/a.png')
        other = self.save_file('vehicles/b.png')
        _, query = split(default_storage.url(name))
        self.assertEqual(self.client.get(f'/api/media/{other}', query).status_code, 403)

    def test_expired_url_is_forbidden(self):
        name = self.save_file()
        url = default_storage.url(name)
        _, query = split(url)
        with mock.patch('mobiliteNew.media.time.time', return_value=int(query['exp']) + 1):
            self.assertEqual(self.client.get(url).status_code, 403)

    def test_path_traversal_is_rejected(self):
        # Même correctement signé, un chemin qui sort de MEDIA_ROOT n'est jamais servi.
        for name in ('../settings.py', '../../etc/passwd', '/etc/passwd'):
            with self.subTest(name=name):
                path, query = split(signed_media_url(name))
                response = self.client.get(f'/api/media/{name}', query)
                self.assertIn(response.status_code, (403, 404))

    def test_missing_file_is_404(self):
        path, query = split(signed_media_url('vehicles/absent.png'))
        self.assertEqual(self.client.get(path, query).status_code, 404)

    def test_public_media_url_is_not_served(self):
        name = self.save_file()
        self.assertEqual(self.client.get(f'/media/{name}').status_code, 404)

    @override_settings(MEDIA_X_ACCEL=True)
    def test_production_delegates_to_nginx(self):
        name = self.save_file('vehicles/photo é.png')
        response = self.client.get(default_storage.url(name))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['X-Accel-Redirect'], '/protected-media/vehicles/photo%20%C3%A9.png')
        self.assertEqual(response.content, b'')
        self.assertEqual(response['Content-Type'], 'image/png')


@override_settings(MEDIA_ROOT=MEDIA_ROOT, MEDIA_X_ACCEL=False)
class VehiclePhotoApiTest(APITestCase):
    def setUp(self):
        self.action = make_action()
        self.parking = make_parking(action=self.action)
        self.user = make_user(action=self.action, superuser=True)
        self.client.force_authenticate(self.user)
        self.vehicle = make_vehicle(self.action, self.parking)

    def test_uploaded_photo_is_returned_as_signed_url_and_served(self):
        photo = 'data:image/png;base64,' + base64.b64encode(png_bytes()).decode()
        response = self.client.patch(f'/api/vehicle/{self.vehicle.pk}/', {'photo': photo}, format='json')
        self.assertEqual(response.status_code, 200, response.data)

        url = self.client.get(f'/api/vehicle/{self.vehicle.pk}/').data['photo']
        path, query = split(url)
        self.assertTrue(path.startswith('/api/media/vehicles/'))
        self.assertIn('sig', query)

        self.client.force_authenticate(None)  # une balise <img> n'envoie pas le jeton
        self.assertEqual(self.client.get(path, query).status_code, 200)

    def test_vehicle_without_photo_has_no_url(self):
        self.assertIn(self.client.get(f'/api/vehicle/{self.vehicle.pk}/').data['photo'], (None, ''))


@override_settings(MEDIA_ROOT=MEDIA_ROOT, MEDIA_X_ACCEL=False)
class BugLogfileVisibilityTest(APITestCase):
    def setUp(self):
        self.bug = Bug.objects.create(description='Bug', targeted_version='1.0')
        self.bug.logfile.save('log.txt', ContentFile(b'console log'))

    def test_staff_gets_signed_logfile_url(self):
        self.client.force_authenticate(make_user('staff@test.com', superuser=True))
        data = self.client.get(f'/api/bugtracker/bug/{self.bug.pk}/').data
        self.assertIn('/api/media/logs/', data['logfile'])

    def test_non_staff_with_view_bug_gets_no_logfile(self):
        user = make_user('referent@test.com', perms=('view_bug',))
        self.client.force_authenticate(user)
        response = self.client.get(f'/api/bugtracker/bug/{self.bug.pk}/')
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data['logfile'])
        listed = self.client.get('/api/bugtracker/bug/').data['results']
        self.assertTrue(all(item['logfile'] is None for item in listed))


class PdfNonRegressionTest(TestCase):
    """Les 6 PDF (contrat, facture, participation × Garrigues / En Chemin) se génèrent toujours."""

    def test_all_pdfs_render(self):
        for action_name in ('Garrigues', 'En Chemin'):
            with self.subTest(action=action_name):
                action = make_action(action_name)
                parking = make_parking(name=f'P {action_name}', action=action)
                user = make_user(f'{action_name.replace(" ", "")}@test.com', action=action)
                vehicle = make_vehicle(action, parking, fleet_id=hash(action_name) % 100000)
                beneficiary = make_beneficiary(action, email=f'{action_name.replace(" ", "")}-b@test.com')
                contract = make_contract(vehicle, beneficiary, user, action)
                payment = make_payment(contract, user=user)
                for pdf in (contract.render_contract_pdf(), contract.render_bill_pdf(),
                            payment.render_participation_pdf()):
                    self.assertIsNotNone(pdf)
                    self.assertTrue(pdf.content.startswith(b'%PDF'))
