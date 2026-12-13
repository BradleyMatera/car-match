# syntax=docker/dockerfile:1
# Car Match backend — containerized Express app for Google Cloud Run.
# Cloud Run injects PORT (default 8080); server.js already listens on process.env.PORT.

# ---- deps stage: compilers live only here (bcrypt native build fallback)
FROM node:22-slim AS deps
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ---- runtime stage: no toolchain, non-root
FROM node:22-slim
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Writable temp log dir for the unprivileged runtime user.
ENV NODE_ENV=production
ENV PORT=8080
ENV LOG_TO_CONSOLE=true
ENV LOG_DIR=/tmp/logs
RUN mkdir -p /tmp/logs && chown -R node:node /tmp/logs /app

USER node

EXPOSE 8080

CMD ["node", "server.js"]
