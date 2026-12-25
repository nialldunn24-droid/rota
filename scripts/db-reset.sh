#!/usr/bin/env bash
# Rebuilds a LOCAL plain-Postgres test database: Supabase shim + migrations (+ optional seed).
# Usage: DATABASE_URL=postgres://postgres@localhost:54322/rota_test bash scripts/db-reset.sh [--seed]
set -euo pipefail
cd "$(dirname "$0")/.."
URL="${DATABASE_URL:-postgres://postgres@localhost:54322/rota_test}"
ADMIN_URL="${URL%/*}/postgres"
DB="${URL##*/}"
psql "$ADMIN_URL" -q -v ON_ERROR_STOP=1 -c "drop database if exists $DB with (force)" -c "create database $DB"
psql "$URL" -q -v ON_ERROR_STOP=1 -f tests/db/supabase-shim.sql
for f in supabase/migrations/*.sql; do
  psql "$URL" -q -v ON_ERROR_STOP=1 -f "$f"
done
if [[ "${1:-}" == "--seed" ]]; then
  psql "$URL" -q -v ON_ERROR_STOP=1 -f supabase/seed.sql
fi
echo "database $DB ready"
