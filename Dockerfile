FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The sample private key is new in every build and is never committed.
RUN node scripts/make-samples.mjs --key && npm run build && node scripts/pack.mjs

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /app/build-conf/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
