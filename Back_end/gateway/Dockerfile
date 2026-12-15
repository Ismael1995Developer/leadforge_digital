# --- build stage ---
FROM node:24-alpine AS builder
WORKDIR /app

# Ferramentas para eventuais deps nativas transitivas.
RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci --prefer-offline --no-audit

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# --- runtime stage ---
FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
# Volume persistente montado no docker-compose (credenciais + cache).
ENV WPP_SESSIONS_DIR=/app/sessions

# wget para o healthcheck; ffmpeg para transcodificar notas de voz (webm/mp4 -> ogg/opus).
RUN apk add --no-cache wget ffmpeg

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package*.json ./

# SEC-006 (Feature-069.4): sessão do WhatsApp é credencial; o processo roda
# como `node` (uid 1000) e só ele grava no diretório de sessões. Volume antigo
# criado por root precisa do ajuste único de dono na VPS.
RUN mkdir -p "$WPP_SESSIONS_DIR" && chown node:node "$WPP_SESSIONS_DIR"
USER node

EXPOSE 8080

HEALTHCHECK --interval=60s --timeout=3s --start-period=20s --retries=2 \
  CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1

CMD ["node", "dist/server.js"]
