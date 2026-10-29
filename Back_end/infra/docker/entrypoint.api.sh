#!/bin/sh
# Sobe o NestJS. Migrations ficam no entrypoint do website (uma vez por deploy).
set -eu

echo "[api] NestJS em ${NEST_HOST:-0.0.0.0}:${NEST_PORT:-4000}"
# Processo único (`node --import tsx`): `npx tsx` somava npm exec + CLI do tsx
# (~118 MB) e deixava o container a 87% do mem_limit de 384m ocioso (Bug-004).
exec node --import tsx Back_end/src/main.ts
