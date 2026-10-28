#!/bin/sh
# Sobe o NestJS. Migrations ficam no entrypoint do website (uma vez por deploy).
set -eu

echo "[api] NestJS em ${NEST_HOST:-0.0.0.0}:${NEST_PORT:-4000}"
exec npx tsx Back_end/src/main.ts
