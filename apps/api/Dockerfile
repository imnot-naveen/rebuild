FROM node:24.18.1-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace @rebuild/api
COPY apps/api/tsconfig.json apps/api/tsconfig.json
COPY apps/api/src apps/api/src
RUN npm run build --workspace @rebuild/api

FROM node:24.18.1-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace @rebuild/api --omit=dev
COPY --from=build /app/apps/api/dist apps/api/dist
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]

FROM runtime AS preview
ARG REBUILD_VERSION
ENV REBUILD_VERSION=$REBUILD_VERSION
LABEL org.opencontainers.image.revision=$REBUILD_VERSION
COPY apps/api/preview-main.cjs apps/api/preview-main.cjs
COPY db db
CMD ["node", "apps/api/preview-main.cjs"]

FROM runtime AS api
