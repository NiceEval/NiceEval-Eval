FROM node:24-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable && corepack prepare pnpm@11.12.0 --activate

WORKDIR /app/site

COPY site/package.json ./
RUN pnpm install --no-frozen-lockfile

COPY .niceeval/published.sqlite /app/.niceeval/published.sqlite
COPY site/ ./
RUN pnpm run build

FROM nginxinc/nginx-unprivileged:stable-alpine

COPY site/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/site/dist /usr/share/nginx/html

EXPOSE 8080
