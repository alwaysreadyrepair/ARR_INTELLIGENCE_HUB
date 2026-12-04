# The Hub's container (sst.config.ts builds it with HUB_HOSTNAME from deploy.json).
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json .nvmrc ./
RUN npm ci
COPY . .
ARG HUB_HOSTNAME
RUN test -n "$HUB_HOSTNAME" && NODE_ENV=production HUB_HOSTNAME="$HUB_HOSTNAME" npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4322
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 4322
CMD ["node", "dist/server/entry.mjs"]
