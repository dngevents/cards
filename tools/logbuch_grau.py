#!/usr/bin/env python3
"""Graue, völlig verschwommene Vorschau für noch nicht freigeschaltete Logbuch-Karten (Giin 22.12.: man darf nichts erkennen).
Nach neuen Bildern in img/logbuch/ einmal laufen lassen."""
import pathlib, re
from PIL import Image, ImageFilter
D = pathlib.Path(__file__).resolve().parent.parent / "img" / "logbuch"
(D / "grau").mkdir(exist_ok=True)
for f in sorted(D.glob("*.jpg")):
    if not re.fullmatch(r"\d+-\d", f.stem): continue
    im = Image.open(f).convert("L").resize((7, 5), Image.BOX)
    lo, hi = im.getextrema()
    im = im.point(lambda v: 55 + (v - lo) * 95 / max(1, hi - lo))  # weiche graue Flecken, keine Formen
    im.resize((96, 72), Image.BICUBIC).filter(ImageFilter.GaussianBlur(6)).save(D / "grau" / f.name, quality=80)
