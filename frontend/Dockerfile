FROM node:22-alpine AS builder
WORKDIR /app
ARG VITE_BASE_PATH=/
ARG VITE_PORTAL_URL=/
ARG VITE_BLOG_URL=
ENV VITE_BASE_PATH=${VITE_BASE_PATH}
ENV VITE_PORTAL_URL=${VITE_PORTAL_URL}
ENV VITE_BLOG_URL=${VITE_BLOG_URL}
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
