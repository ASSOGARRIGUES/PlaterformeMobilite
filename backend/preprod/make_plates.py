"""Images des plaques fictives du jeu de démo, à viser avec l'appareil photo du bouton + (story 9.3).

Format SIV : voiture sur une ligne (520 × 110 mm), deux-roues sur deux lignes (210 × 130 mm), bande bleue « F »
à gauche et numéro de département à droite, sans logo de région. Sortie : un PNG par véhicule et un PDF à
imprimer, dans preprod/assets/plaques/. Lancer :
    PREPROD=True python manage.py shell -c "from preprod.make_plates import main; main()"
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


OUT = Path(__file__).parent / 'assets' / 'plaques'
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSansCondensed-Bold.ttf'
BLUE, YELLOW, BLACK, WHITE = (0, 51, 153), (255, 204, 0), (20, 20, 20), (255, 255, 255)
PX_PER_MM = 6
DEPARTMENT = '34'


def _mm(value):
    return int(value * PX_PER_MM)


def _font(size_mm):
    return ImageFont.truetype(FONT, _mm(size_mm))


def _band(draw, x0, y0, w, h, label, stars=True):
    draw.rectangle([x0, y0, x0 + w, y0 + h], fill=BLUE)
    if stars:
        import math
        cx, cy, r = x0 + w / 2, y0 + h * 0.32, w * 0.28
        for k in range(12):
            a = 2 * math.pi * k / 12
            sx, sy, s = cx + r * math.cos(a), cy + r * math.sin(a), w * 0.05
            draw.ellipse([sx - s, sy - s, sx + s, sy + s], fill=YELLOW)
    font = _font(h / PX_PER_MM * 0.3)
    tw = draw.textlength(label, font=font)
    draw.text((x0 + (w - tw) / 2, y0 + h * 0.58), label, font=font, fill=WHITE)


def _frame(width_mm, height_mm):
    img = Image.new('RGB', (_mm(width_mm) + 40, _mm(height_mm) + 40), WHITE)
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([20, 20, 20 + _mm(width_mm), 20 + _mm(height_mm)], radius=_mm(4), fill=WHITE,
                           outline=BLACK, width=_mm(1.5))
    return img, draw


def car_plate(plate):
    img, draw = _frame(520, 110)
    band_w, band_h = _mm(44), _mm(110) - _mm(3)
    _band(draw, 20 + _mm(1.5), 20 + _mm(1.5), band_w, band_h, 'F')
    _band(draw, 20 + _mm(520) - _mm(1.5) - band_w, 20 + _mm(1.5), band_w, band_h, DEPARTMENT, stars=False)
    font = _font(62)
    tw = draw.textlength(plate, font=font)
    box = draw.textbbox((0, 0), plate, font=font)
    draw.text((20 + (_mm(520) - tw) / 2, 20 + (_mm(110) - (box[3] - box[1])) / 2 - box[1]), plate, font=font, fill=BLACK)
    return img


def two_wheeler_plate(plate):
    img, draw = _frame(210, 130)
    band_w, band_h = _mm(30), _mm(60)
    _band(draw, 20 + _mm(1.5), 20 + _mm(1.5), band_w, band_h, 'F')
    _band(draw, 20 + _mm(210) - _mm(1.5) - band_w, 20 + _mm(1.5), band_w, band_h, DEPARTMENT, stars=False)
    letters, rest = plate[:3], plate[3:]  # « GV- » puis « 863-DF », comme les plaques réelles
    for text, top, size in ((letters, 10, 44), (rest, 72, 44)):
        font = _font(size)
        tw = draw.textlength(text, font=font)
        box = draw.textbbox((0, 0), text, font=font)
        draw.text((20 + (_mm(210) - tw) / 2, 20 + _mm(top) - box[1]), text, font=font, fill=BLACK)
    return img


def main():
    from preprod.seed import VEHICLES
    OUT.mkdir(parents=True, exist_ok=True)
    pages = []
    for _, vtype, brand, model, *_rest in VEHICLES:
        plate = _rest[-2]
        img = two_wheeler_plate(plate) if vtype == 'scouter' else car_plate(plate)
        img.save(OUT / f'{plate}.png')
        pages.append((img, f'{plate} · {brand} {model}'))
    # PDF : une plaque par page A4 paysage, à l'échelle de la page
    a4 = (_mm(297), _mm(210))
    sheets = []
    for img, caption in pages:
        sheet = Image.new('RGB', a4, WHITE)
        scale = min((a4[0] - 80) / img.width, (a4[1] - 200) / img.height)
        thumb = img.resize((int(img.width * scale), int(img.height * scale)))
        sheet.paste(thumb, ((a4[0] - thumb.width) // 2, (a4[1] - thumb.height) // 2))
        ImageDraw.Draw(sheet).text((40, a4[1] - 90), f'{caption} — plaque fictive (démo Plateforme Mobilité)',
                                   font=_font(6), fill=(120, 120, 120))
        sheets.append(sheet)
    sheets[0].save(OUT / 'plaques-demo.pdf', save_all=True, append_images=sheets[1:], resolution=PX_PER_MM * 25.4)
    print(f'{len(pages)} plaques dans {OUT}')


if __name__ == '__main__':
    main()
