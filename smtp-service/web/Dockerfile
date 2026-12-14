# Web de recuperación de contraseña (Astro estático + nginx).
# Una sola imagen sirve para cualquier app: la configuración es en runtime.

FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

# Valores por defecto; en Docker/K8s se sobreescriben por entorno.
ENV PUBLIC_API_URL=http://localhost:8000/api/v1 \
    PUBLIC_APP_NAME=NervyAI \
    PUBLIC_PRODUCT_NAME=Cuenta \
    PUBLIC_SUPPORT_TEXT="Usamos esta verificación solo para proteger tu cuenta." \
    PUBLIC_PASSWORD_MIN_LENGTH=12 \
    PUBLIC_ALLOW_DIRECT_RESET=true

COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --chmod=0755 docker-entrypoint.d/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
