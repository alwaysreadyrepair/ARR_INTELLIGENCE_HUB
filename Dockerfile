FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY astro.config.mjs tsconfig.json ./
COPY public ./public
COPY scripts ./scripts
COPY src ./src
ARG COOK_COUNTY_CATALOG_SHA256=3bf671d3d6e3e58b5ee032216b7c683fafa85fe65efaa8ce82add0a8e92d3ebd
RUN printf '%s  src/data/geography/cook-county.sqlite\n' "$COOK_COUNTY_CATALOG_SHA256" | sha256sum --check -
ARG HUB_ORIGIN
RUN test -n "$HUB_ORIGIN" && npm test && npm run check && HUB_ORIGIN="$HUB_ORIGIN" npm run build \
    && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 COOK_COUNTY_CATALOG_PATH=/app/src/data/geography/cook-county.sqlite
WORKDIR /app
RUN chown node:node /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/src ./src
USER node
EXPOSE 8080
CMD ["node", "./dist/server/entry.mjs"]
