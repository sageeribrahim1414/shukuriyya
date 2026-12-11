"""Makes the web-sized logo files in public/.
   python scripts/make-logo.py                 -> neutral placeholder (a pine rounded square with an amber letter S)
   python scripts/make-logo.py <logo image>    -> the four sizes from your own logo image

The placeholder is only a stand-in. In the running system the company logo is uploaded under Settings > Company Profile
(it appears on printed invoices); the files here are what the sign-in page, sidebar and browser tab show.
"""
import sys
from PIL import Image, ImageDraw, ImageFont

if len(sys.argv) > 1:
    src = Image.open(sys.argv[1]).convert('RGB')
    w, h = src.size
    side = min(w, h)
    left, top = (w - side) // 2, (h - side) // 2
    sq = src.crop((left, top, left + side, top + side))
else:
    big = 1280
    sq = Image.new('RGB', (big, big), (10, 35, 33))                       # deep pine
    d = ImageDraw.Draw(sq)
    d.rounded_rectangle((120, 120, big - 120, big - 120), radius=220, outline=(251, 191, 36), width=18)
    try:
        font = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', 720)
    except OSError:
        font = ImageFont.load_default(size=720)
    d.text((big / 2, big / 2 + 20), 'S', font=font, fill=(251, 191, 36), anchor='mm')

out = 'public/'
sq.resize((640, 640), Image.LANCZOS).save(out + 'logo.webp', quality=88, method=6)   # login page
sq.resize((128, 128), Image.LANCZOS).save(out + 'logo-sm.webp', quality=90, method=6)  # sidebar / small marks
sq.resize((192, 192), Image.LANCZOS).save(out + 'icon-192.png', optimize=True)         # home-screen icon
sq.resize((64, 64), Image.LANCZOS).save(out + 'favicon.png', optimize=True)            # browser tab
print('ok')
