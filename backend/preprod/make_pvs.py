"""PV de contrôle technique FICTIFS pour la démo de la lecture automatique (story 4.2), un par véhicule du jeu.

Texte calqué sur les gabarits anonymisés des tests (frontend/src/__tests__/fixtures/pv/), valeurs tirées du jeu
de démo au moment du reset (date du jour, kilométrage du véhicule). Chaque page porte « SPÉCIMEN — document fictif
de démonstration, sans valeur » en filigrane (image, hors couche texte) et en pied de page : aucun centre, numéro
d'agrément, VIN ou numéro d'imprimé réels. Sortie : preprod/assets/pv/ (ignoré par git), régénérée par le seed.
"""
from datetime import timedelta
from io import BytesIO
from pathlib import Path

from django.utils import timezone

OUT = Path(__file__).parent / 'assets' / 'pv'
PLATE_OF_REAL_PV = 'DT-044-WJ'  # a son vrai PV d'essai (_bmad-output/test-artifacts/pv-ct/)

MAJOR_DEFECTS = [
    "1.1.14.a.2. TAMBOURS DE FREINS, DISQUES DE FREINS : Disque ou tambour usé AVG, AVD",
    "5.2.3.d.2. PNEUMATIQUES : Pneumatique gravement endommagé ARD",
]
MINOR_DEFECT = "4.5.2.a.1. RÉGLAGE (FEUX DE BROUILLARD AVANT) : Mauvaise orientation AVG"


def _d(day):
    return day.strftime('%d/%m/%Y')


def _lines(vehicle, kind, day, result, expiry, km, number, original=None):
    nature = 'CV VLTP' if kind == 'counter_visit' else 'Contrôle technique périodique'
    result_label = {'favorable': 'Favorable', 'major_defects': 'Défavorable pour défaillances majeures'}[result]
    lines = [
        'PROCÈS-VERBAL', 'DE CONTRÔLE TECHNIQUE', "N° D'IMPRIMÉ : X 000000000   EXEMPLAIRE REMIS A L'USAGER",
        'NATURE DU CONTROLE   (3) DATE DU CONTRÔLE   N° DU PROCES-VERBAL',
        f'{nature}   {_d(day)}   {number}',
        '(7) RÉSULTAT DU CONTRÔLE   (6) DÉFAILLANCES ET NIVEAUX DE GRAVITE',
        f'{result_label}',
    ]
    if result == 'major_defects':
        lines += ['Défaillances majeures :', '(8) LIMITE DE VALIDITÉ DU CONTRÔLE RÉALISÉ   ' + MAJOR_DEFECTS[0],
                  f'{_d(expiry)}   ' + MAJOR_DEFECTS[1], 'NATURE DU PROCHAIN CONTRÔLE', 'Contre-visite']
    else:
        lines += ['DÉFAILLANCE(S) MINEURE(S) :', '(8) LIMITE DE VALIDITÉ DU CONTRÔLE RÉALISÉ   ' + MINOR_DEFECT,
                  f'{_d(expiry)}', 'NATURE DU PROCHAIN CONTROLE', 'Contrôle technique périodique']
    lines += [
        'IDENTIFICATION DU CENTRE DE CONTROLE', "N° D'AGRÉMENT : S000X000", '(9) RAISON SOCIALE :',
        'CENTRE FICTIF DE DEMONSTRATION', '(3) COORDONNÉES: 1 RUE DE LA DEMO', '00000 VILLE-FICTIVE',
        '(9) IDENTIFICATION DU CONTRÔLEUR', "N° D'AGRÉMENT   000X0000", 'IDENTIFICATION DU VEHICULE',
        'Date de 1ere mise', "(2) Immatriculation et pays Date d'immatriculation   en circulation",
        f'{vehicle.imat} (F)   01/01/{vehicle.year}   01/01/{vehicle.year}',
        'Marque   Désignation commerciale', f'{vehicle.brand.upper()}   {vehicle.modele.upper()}',
        '(1) N° dans la série du type (VIN) (5) Catégorie internationale   Genre',
        'VFXDEMO0000000000   ' + ('L1e   CL' if vehicle.type == 'scouter' else 'M1   VP'),
        'Document(s) présenté(s)', "Certificat d'immatriculation",
        '(4) KILOMETRAGE RELEVE   MESURES REALISEES ET VALEURS LIMITES CORRESPONDANTES', f'{km}',
        'INFORMATIONS SUR LE CONTROLE TECHNIQUE DEFAVORABLE',
        f"PROCÈS-VERBAL N° : {original[0]}   DATE {_d(original[1])}" if original else 'PROCÈS-VERBAL N° :   DATE',
    ]
    return lines


def _watermark():
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new('RGBA', (1400, 260), (255, 255, 255, 0))
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 150)
    ImageDraw.Draw(img).text((20, 40), 'SPÉCIMEN', font=font, fill=(220, 40, 40, 70))
    img = img.rotate(35, expand=True)
    buf = BytesIO()
    img.save(buf, 'PNG')
    buf.seek(0)
    return buf


def _pdf(path, lines):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas
    c = canvas.Canvas(str(path), pagesize=A4)
    width, height = A4
    y = height - 50
    for line in lines:
        c.setFont('Helvetica-Bold' if line.isupper() else 'Helvetica', 9)
        c.drawString(40, y, line)
        y -= 14
    c.setFont('Helvetica-Oblique', 8)
    c.drawString(40, 30, 'SPÉCIMEN - document fictif de démonstration (Plateforme Mobilité), sans aucune valeur.')
    c.drawImage(ImageReader(_watermark()), 40, 220, width=520, height=420, mask='auto')
    c.save()


def make_all(vehicles):
    """Un PV par véhicule : favorable du jour, sauf contre-visite pour KL-678-MN et défavorable pour BA-456-CD."""
    from garage.alerts import add_months, compute_ct_expiry
    from garage.models import TechnicalControlRule
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob('*.pdf'):
        old.unlink()
    today = timezone.localdate()
    rules = {rule.vehicle_type: rule for rule in TechnicalControlRule.objects.all()}
    for i, vehicle in enumerate(vehicles):
        if vehicle.imat == PLATE_OF_REAL_PV:
            continue
        vehicle.refresh_from_db()
        rule, km, number = rules[vehicle.type], vehicle.kilometer + 35, f'9{today:%y%m%d}{i:03d}'
        kind, result, original, label = 'periodic', 'favorable', None, 'favorable'
        if vehicle.imat == 'KL-678-MN':
            failed = vehicle.technical_controls.filter(result='major_defects').order_by('-date').first()
            kind, original, label = 'counter_visit', (failed.report_number, failed.date), 'contre-visite-favorable'
        elif vehicle.imat == 'BA-456-CD':
            result, label = 'major_defects', 'defavorable-majeures'
        expiry = compute_ct_expiry(kind, today, result, original[1] if original else None, rule) \
            or add_months(today, rule.periodicity_months) - timedelta(days=1)
        _pdf(OUT / f'pv-{vehicle.imat}-{label}.pdf', _lines(vehicle, kind, today, result, expiry, km, number, original))
    return OUT
