# syntax=docker/dockerfile:1
FROM node:26.15.1-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN npm install -g pnpm@12.21.0

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY site/package.json site/package.json
RUN --mount=type=cache,id=niceeval-eval-pnpm,target=/pnpm/store \
    pnpm install --store-dir=/pnpm/store --prefer-offline --frozen-lockfile --filter @niceeval/eval-site...

WORKDIR /app/site

COPY site/ ./
COPY .niceeval/published.sqlite /app/.niceeval/published.sqlite
RUN pnpm run build

FROM nginxinc/nginx-unprivileged:stable-alpine

COPY site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/site/dist /usr/share/nginx/html

EXPOSE 8080
