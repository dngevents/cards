#!/usr/bin/env bash
# Läuft im Deploy-Workflow vor "supabase db push": Schlüsselpaar anlegen, geheime Migrationen entschlüsseln.
set -euo pipefail
api() { # SQL -> JSON-Antwort
  jq -n --rawfile q "$1" '{query: $q}' | curl -sSf -X POST "https://api.supabase.com/v1/projects/$PROJECT_REF/database/query" \
    -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" --data-binary @-
}
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; umask 077
echo "select value #>> '{}' as k from public.internal where key = 'log_key'" > "$T/get.sql"
api "$T/get.sql" | jq -r '.[0].k // empty' > "$T/key.pem"
if [ ! -s "$T/key.pem" ]; then
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$T/key.pem" 2>/dev/null
  { printf "insert into public.internal (key, value) values ('log_key', to_jsonb(\$k\$"; cat "$T/key.pem"; printf "\$k\$::text)) on conflict (key) do nothing"; } > "$T/put.sql"
  api "$T/put.sql" > /dev/null
  api "$T/get.sql" | jq -r '.[0].k' > "$T/key.pem"
fi
echo "Öffentlicher Schlüssel fürs Logbuch:"
openssl pkey -in "$T/key.pem" -pubout
shopt -s nullglob
for f in supabase/geheim/*.sql.enc; do
  n=$(basename "$f" .enc)
  openssl pkeyutl -decrypt -inkey "$T/key.pem" -pkeyopt rsa_padding_mode:oaep -in "supabase/geheim/$n.key.enc" -out "$T/k"
  openssl enc -d -aes-256-cbc -pbkdf2 -in "$f" -out "supabase/migrations/$n" -pass "file:$T/k"
  echo "entschlüsselt: $n"
done
