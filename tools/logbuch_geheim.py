#!/usr/bin/env python3
"""Geheime Logbuch-Karten verpacken. Das Repo ist öffentlich, deshalb liegen Namen, Bedingungen und Bilder
der geheimen Karten nur verschlüsselt darin.

  1. Der Deploy-Workflow legt einmalig ein Schlüsselpaar an (privater Teil nur in der Datenbank) und zeigt den öffentlichen Teil im Protokoll.
  2. python3 tools/logbuch_geheim.py <klartext.sql> <oeffentlich.pem>   ->  supabase/geheim/<name>.sql.enc + .key.enc
  3. Beim Deploy wird die Datei entschlüsselt und als normale Migration eingespielt.
Klartext nie committen."""
import os, pathlib, secrets, subprocess, sys, tempfile

def main(sql, pub):
    out = pathlib.Path(__file__).resolve().parent.parent / "supabase" / "geheim"
    out.mkdir(exist_ok=True)
    name = pathlib.Path(sql).name
    with tempfile.TemporaryDirectory() as d:
        key = os.path.join(d, "k")
        pathlib.Path(key).write_text(secrets.token_hex(32))
        subprocess.run(["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-salt", "-in", sql, "-out", out / f"{name}.enc", "-pass", f"file:{key}"], check=True)
        subprocess.run(["openssl", "pkeyutl", "-encrypt", "-pubin", "-inkey", pub, "-pkeyopt", "rsa_padding_mode:oaep",
                        "-in", key, "-out", out / f"{name}.key.enc"], check=True)
    print("verpackt:", name)

if __name__ == "__main__":
    main(*sys.argv[1:3])
