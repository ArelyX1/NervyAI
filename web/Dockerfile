# syntax=docker/dockerfile:1

# ---- build stage ----
FROM node:24-alpine AS build
WORKDIR /app

# Install deps first for better layer caching.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Copy sources and build the static site.
COPY . .
RUN npm run build

# ---- runtime stage ----
FROM nginx:alpine AS runtime

# Simple nginx config for the static site.
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Astro outputs the static site to /app/dist.
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1

CMD ["nginx", "-g", "daemon off;"]
