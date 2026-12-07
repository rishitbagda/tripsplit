#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
: "${E2E_BASE_URL:=http://localhost:3000}"
: "${TRIPSPLIT_SCREENSHOTS:=screenshots}"
export E2E_BASE_URL TRIPSPLIT_SCREENSHOTS
pnpm e2e "$@"
