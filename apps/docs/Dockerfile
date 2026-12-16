# Stage 1: Build
FROM node:26-alpine AS build
WORKDIR /app
COPY apps/docs/package.json apps/docs/package-lock.json ./
RUN npm ci
COPY apps/docs/ ./
RUN npm run build

# Stage 2: Serve static files with nginx
FROM nginx:alpine

# Refresh packages that may lag behind the Alpine repository in nginx:alpine.
# APK_CACHE_BUST invalidates this layer on every CI build.
ARG APK_CACHE_BUST=local
RUN apk upgrade --no-cache zlib busybox busybox-binsh ssl_client

COPY --from=build /app/dist /usr/share/nginx/html
COPY apps/docs/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 7084
