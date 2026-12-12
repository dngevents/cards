"""Erzeugt aus data/cards.json eine idempotente Migration (Upserts) für Personen und Karten.
Aufruf: python3 tools/gen_seed.py <zeitstempel>   z. B. 20261212000100
"""
import json, sys, pathlib

root = pathlib.Path(__file__).resolve().parent.parent
data = json.loads((root / "data/cards.json").read_text())

def q(v):
    if v is None: return "null"
    if isinstance(v, bool): return "true" if v else "false"
    if isinstance(v, (int, float)): return str(v)
    return "'" + str(v).replace("'", "''") + "'"

out = ["-- automatisch erzeugt aus data/cards.json (tools/gen_seed.py)"]
for p in data["persons"]:
    out.append("insert into public.persons (id, nr, name, subtitle, twitch_login, active, memorial) values "
               f"({q(p['id'])}, {q(p.get('nr'))}, {q(p['name'])}, {q(p.get('subtitle'))}, {q(p.get('twitch_login'))}, {q(p.get('active', True))}, {q(p.get('memorial', False))}) "
               "on conflict (id) do update set nr = excluded.nr, name = excluded.name, subtitle = excluded.subtitle, "
               "twitch_login = excluded.twitch_login, active = excluded.active, memorial = excluded.memorial;")
for c in data["cards"]:
    out.append("insert into public.cards (id, person_id, tier, title, subtitle, image, secret, drawable) values "
               f"({q(c['id'])}, {q(c.get('person_id'))}, {c['tier']}, {q(c.get('title'))}, {q(c.get('subtitle'))}, {q(c.get('image'))}, "
               f"{q(c.get('secret', False))}, {q(c.get('drawable', True))}) "
               "on conflict (id) do update set person_id = excluded.person_id, tier = excluded.tier, title = excluded.title, "
               "subtitle = excluded.subtitle, image = excluded.image, secret = excluded.secret, drawable = excluded.drawable;")
active = {p["id"] for p in data["persons"] if p.get("active", True)}
out.append("-- Karten inaktiver Personen nicht mehr ziehbar")
out.append("update public.cards set drawable = false where person_id is not null and person_id not in (select id from public.persons where active);")
path = root / f"supabase/migrations/{sys.argv[1]}_seed_cards.sql"
path.write_text("\n".join(out) + "\n")
print(path)
