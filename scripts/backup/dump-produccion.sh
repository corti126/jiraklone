#!/usr/bin/env bash
# Backup de producción en solo lectura (Git Bash + Docker Desktop). Ver docs/BACKUP-Y-RECUPERACION.md.
#   bash scripts/backup/dump-produccion.sh [carpeta destino, por defecto D:/Backups/jiraklone/<fecha>]
# La URL (rol de migración) se lee de packages/db/.env y nunca se imprime. Usa pg_dump 17 de la imagen
# de Supabase que ya está en Docker (la misma versión que producción). No escribe en la base.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-D:/Backups/jiraklone/$(date +%F)}"
IMG=public.ecr.aws/supabase/postgres:17.12.0.006
PROD_REF=sppvxfdocxfyqznbvhss
case "$(cd "$(dirname "$OUT")" 2>/dev/null && pwd || echo "$OUT")" in "$REPO"*) echo "El destino está dentro del repo: abortado"; exit 1;; esac
mkdir -p "$OUT"
[ -z "$(ls -A "$OUT")" ] || { echo "$OUT no está vacía: no se pisa un backup existente"; exit 1; }
PGURL="$(grep '^MIGRATE_DATABASE_URL=' "$REPO/packages/db/.env" | cut -d= -f2- | tr -d '\r' | sed -e 's/^["'\'']//' -e 's/["'\'']$//')"
export PGURL
case "$PGURL" in *"$PROD_REF"*) ;; *) echo "MIGRATE_DATABASE_URL no es la de producción: abortado"; exit 1;; esac
run() { MSYS_NO_PATHCONV=1 docker run --rm -e PGURL -v "$OUT:/backup" --entrypoint sh "$IMG" -c "$1"; }
run 'pg_dump -d "$PGURL" -Fc --schema=public -f /backup/public.dump'
run 'pg_dump -d "$PGURL" -Fc --schema=auth -f /backup/auth.dump'
run 'psql -d "$PGURL" -At -F "|" -v ON_ERROR_STOP=1 -c "begin read only" -c "select '\''public.'\''||relname, (xpath('\''/row/c/text()'\'', query_to_xml('\''select count(*) as c from public.'\''||quote_ident(relname), false, true, '\'''\'')))[1]::text from pg_class where relnamespace='\''public'\''::regnamespace and relkind='\''r'\'' order by 1" -c "select '\''auth.users'\'', count(*) from auth.users" -c "rollback"' | grep "|" > "$OUT/counts-prod.txt"
unset PGURL
(cd "$OUT" && sha256sum public.dump auth.dump > SHA256SUMS.txt)
echo "Backup en $OUT:"; ls -la "$OUT"
