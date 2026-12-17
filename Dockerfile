# ---------- Build stage ----------
# v3.2.6: Node 22 LTS (Node 20 reached end-of-life in April 2026)
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ---------- Production stage ----------
FROM node:22-alpine AS runner

# Chromium for the server-side Executive PDF export
RUN apk add --no-cache chromium nss freetype harfbuzz ttf-freefont

WORKDIR /app

ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0 \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser \
    PUPPETEER_SKIP_DOWNLOAD=true

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# v3.1: copy BOTH build outputs (client -> dist, server -> dist-server)
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

# Run as the unprivileged 'node' user. Chrome's sandbox needs user namespaces that most
# container runtimes block, so the sandbox flag is relaxed only inside this image.
ENV PUPPETEER_NO_SANDBOX=true
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/server/index.js"]
