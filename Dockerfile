FROM node:26-bookworm-slim AS base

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
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g yarn@1.22.22

WORKDIR /app

FROM base AS browser

# unzip is only needed to extract the browser archive at build time.
RUN apt-get update \
  && apt-get install -y --no-install-recommends unzip \
  && rm -rf /var/lib/apt/lists/*

# Version comes from the installed puppeteer-core revisions (inside this image):
# node -e "import('puppeteer-core/internal/revisions.js').then(m=>console.log(m.PUPPETEER_REVISIONS['chrome-headless-shell']))"
RUN npx -y @puppeteer/browsers install chrome-headless-shell@158.0.8127.88 --path /opt/puppeteer

FROM base AS test

COPY package.json yarn.lock .yarnrc ./
RUN PUPPETEER_SKIP_DOWNLOAD=true yarn install --frozen-lockfile

COPY --from=browser /opt/puppeteer /opt/puppeteer

COPY bin/ bin/
COPY lib/ lib/
COPY test/ test/

RUN chown -R node:node /app
USER node

ENV NOJX_IN_DOCKER=1

CMD ["npm", "test"]

# Chrome-free variant for --fast-scrape: no Puppeteer browser and none of the
# shared libraries it needs. Only the Lightpanda linux-x64 binary is installed.
FROM node:26-bookworm-slim AS lightpanda-base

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

# Last stage: a plain `docker build` produces the full Chrome + Lightpanda image.
FROM base AS runtime

COPY package.json yarn.lock .yarnrc ./
RUN PUPPETEER_SKIP_DOWNLOAD=true yarn install --frozen-lockfile --production \
  && yarn cache clean

COPY --from=browser /opt/puppeteer /opt/puppeteer

COPY bin/ bin/
COPY lib/ lib/

USER node

ENTRYPOINT ["node", "/app/bin/cli.js"]
