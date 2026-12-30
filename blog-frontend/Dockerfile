FROM node:22-alpine AS builder
WORKDIR /app
ARG VITE_BASE_PATH=/
ARG VITE_PORTAL_URL=
ARG VITE_RATING_URL=
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
ENV VITE_PORTAL_URL=${VITE_PORTAL_URL}
ENV VITE_RATING_URL=${VITE_RATING_URL}
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Keep nginx's document tree and SPA fallback aligned with Vite's public base.
RUN set -eu; \
    base="${VITE_BASE_PATH%/}/"; \
    echo "$base" | grep -Eq '^/([a-zA-Z0-9_-]+/)*$'; \
    case "$base" in /api/*) echo "VITE_BASE_PATH cannot start with /api/" >&2; exit 1 ;; esac; \
    mkdir -p "/site$base"; \
    cp -R dist/. "/site$base"; \
    redirect=""; base_api=""; \
    if [ "$base" != "/" ]; then \
        redirect="location = / { return 302 $base; }"; \
        base_api="location ^~ ${base}api/ { proxy_pass http://backend:8000/api/; }"; \
    fi; \
    sed -e "s|@BASE@|$base|g" -e "s|@REDIRECT@|$redirect|" \
        -e "s|@BASE_API@|$base_api|" nginx.conf > /default.conf

FROM nginx:1.27-alpine
COPY --from=builder /default.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /site/ /srv/blog/
EXPOSE 80
