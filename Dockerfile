# FlareFlo production image. One image, two programs: the web app (default) and the background worker.
# docker-compose.yml starts both. Next.js and the worker are built here, so the server never builds anything.
#
# To update the base image: docker buildx imagetools inspect node:22-slim, then change BOTH FROM lines.

# ---- Stage 1: build ----
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm run build:worker && npm run check:bundle && rm -rf .next/cache .next/dev

# ---- Stage 2: run ----
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build /app/dist ./dist
COPY next.config.ts tsconfig.json ./
# The deploy files travel inside the image, so nothing on the server is edited by hand.
COPY deploy/ ./deploy/

USER node
EXPOSE 3100
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3100", "-H", "0.0.0.0"]
