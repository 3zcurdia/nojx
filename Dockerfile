# syntax=docker/dockerfile:1

# BuildKit sets TARGETARCH to the image platform (amd64 or arm64). The final
# stages select a browser and base distribution from it.
ARG TARGETARCH

# amd64 keeps the existing Chrome for Testing setup on Bookworm.
FROM node:26-bookworm-slim AS base-amd64

ENV PUPPETEER_CACHE_DIR=/opt/puppeteer

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    fonts-liberation \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcairo2 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libexpat1 \
    libgbm1 \
    libglib2.0-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libx11-6 \
    libxcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxkbcommon0 \
    libxrandr2 \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /opt/puppeteer

RUN npm install -g yarn@1.22.22

WORKDIR /app

# arm64 uses Debian's native chromium package because Chrome for Testing has no
# linux/arm64 build. Trixie is required because the Lightpanda linux-arm64
# binary is linked against glibc 2.38, while Bookworm ships glibc 2.36.
FROM node:26-trixie-slim AS base-arm64

ENV PUPPETEER_CACHE_DIR=/opt/puppeteer

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    fonts-liberation \
    chromium \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /opt/puppeteer

RUN npm install -g yarn@1.22.22

WORKDIR /app

ARG TARGETARCH

FROM base-${TARGETARCH} AS base

FROM base AS deps

COPY package.json yarn.lock .yarnrc ./
RUN PUPPETEER_SKIP_DOWNLOAD=true yarn install --frozen-lockfile

# amd64 keeps the existing chrome-headless-shell strategy. The installed
# revision stays in sync with yarn.lock on every dependency bump.
FROM deps AS browser-amd64

# unzip is only needed to extract the browser archive at build time.
RUN apt-get update \
  && apt-get install -y --no-install-recommends unzip \
  && rm -rf /var/lib/apt/lists/*

RUN npx puppeteer browsers install chrome-headless-shell --path /opt/puppeteer

# arm64 uses Debian's chromium package, installed in base-arm64. This stage
# exists so the test target can select a browser stage by TARGETARCH.
FROM deps AS browser-arm64

ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

ARG TARGETARCH

FROM browser-${TARGETARCH} AS test

COPY bin/ bin/
COPY lib/ lib/
COPY test/ test/

RUN chown -R node:node /app
USER node

ENV NOJX_IN_DOCKER=1

CMD ["npm", "test"]

# Chrome-free variant for --fast-scrape: no Puppeteer browser and none of the
# shared libraries it needs. Lightpanda publishes native linux-x64 and
# linux-arm64 binaries. Both variants use Trixie because the arm64 binary
# requires glibc 2.38 or newer.
FROM node:26-trixie-slim AS lightpanda-base

ENV PUPPETEER_SKIP_DOWNLOAD=true \
    LIGHTPANDA_DISABLE_TELEMETRY=true

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g yarn@1.22.22

WORKDIR /app

FROM lightpanda-base AS lightpanda

COPY package.json yarn.lock .yarnrc ./
RUN yarn install --frozen-lockfile --production \
  && yarn cache clean

COPY bin/ bin/
COPY lib/ lib/

USER node

ENTRYPOINT ["node", "/app/bin/cli.js"]

# Shared production app layer for the full runtime image.
FROM base AS app

COPY package.json yarn.lock .yarnrc ./
RUN PUPPETEER_SKIP_DOWNLOAD=true yarn install --frozen-lockfile --production \
  && yarn cache clean

COPY bin/ bin/
COPY lib/ lib/

USER node

ENTRYPOINT ["node", "/app/bin/cli.js"]

FROM app AS runtime-amd64

COPY --from=browser-amd64 /opt/puppeteer /opt/puppeteer

FROM app AS runtime-arm64

ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

ARG TARGETARCH

# Last stage: a plain `docker build` produces the full Chrome/Chromium +
# Lightpanda image for the target platform.
FROM runtime-${TARGETARCH} AS runtime
