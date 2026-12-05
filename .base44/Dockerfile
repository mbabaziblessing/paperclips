# Development image for the Base44 preview: plain runtime, source bind-mounted.
FROM node:24-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git python3 make g++ ripgrep nginx procps \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable \
  && corepack prepare pnpm@9.15.4 --activate

ENV CI=1
WORKDIR /app
