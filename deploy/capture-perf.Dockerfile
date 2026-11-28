# Throwaway image that times the map capture on the real host (spec 040 FR-744). Build context: the repo root.
# It builds the viewer twice (this branch, and the same code with the whole-world label layout, as before spec 040), then
# `deploy/capture-perf.sh` runs apps/bot/test/real/capture-perf.ts on both, in turn, and keeps the container up so the
# result stays in the logs. Not part of the product: deploy it on a spare Coolify app and delete it afterwards.
FROM node:24-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates unzip libnss3 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
    libgbm1 libasound2 libxcomposite1 libxdamage1 libxrandr2 libxfixes3 libpango-1.0-0 libcairo2 libatk1.0-0 libdbus-1-3 \
    libexpat1 libglib2.0-0 fonts-liberation \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund
# Pinned to the chrome-headless-shell revision of puppeteer-core 25.19.0.
RUN npx @puppeteer/browsers install chrome-headless-shell@158.0.8127.88 --path /opt/chrome \
 && ln -s "$(find /opt/chrome -type f -name chrome-headless-shell | head -n 1)" /usr/local/bin/chrome-headless-shell
ENV VITE_MBRG_SERVER=http://127.0.0.1:8787
RUN cd apps/web && node ../../node_modules/vite/bin/vite.js build --outDir /opt/viewer-after --emptyOutDir
# The "before": capture mode lays out every label of the world (no camera scope).
RUN grep -q 'layoutForCamera: true' apps/web/src/ui/capture-main.ts \
 && sed -i 's/layoutForCamera: true/layoutForCamera: false/' apps/web/src/ui/capture-main.ts \
 && cd apps/web && node ../../node_modules/vite/bin/vite.js build --outDir /opt/viewer-base --emptyOutDir
ENV NODE_ENV=production \
    MBRG_CHROME_PATH=/usr/local/bin/chrome-headless-shell \
    MBRG_CHROME_NO_SANDBOX=1 \
    MBRG_PERF_FULL=1 \
    MBRG_PERF_RUNS=3
RUN chown -R node:node /app
USER node
CMD ["sh", "/app/deploy/capture-perf.sh"]
