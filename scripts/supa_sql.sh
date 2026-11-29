#!/usr/bin/env bash
# Run a SQL query against Supabase via the management API.
# Usage: bash scripts/supa_sql.sh "select 1"
set -euo pipefail
Q="$1"
PAYLOAD=$(python3 -c 'import json,sys; print(json.dumps({"query": sys.argv[1]}))' "$Q")
PROJECT_REF="${SUPABASE_PROJECT_REF:-mxfiazcjcgqzqynmsefp}"
curl -s -X POST "https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query" \
  -H "Authorization: Bearer ${SUPABASE_PAT:-sbp_fc15bae178f48989df669f8854756e918c786263}" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD"
