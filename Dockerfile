FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY . .
ARG ENABLE_CORPORATIONS=1
ARG ENABLE_SUBSIDIES=0
RUN --mount=type=secret,id=gbizinfo_token \
    if [ -f /run/secrets/gbizinfo_token ]; then export GBIZINFO_API_TOKEN="$(cat /run/secrets/gbizinfo_token)"; fi \
    && npm run check && npm test && sh docker/build-static.sh

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends nginx && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/nginx/sites-enabled/default
COPY src/api-pagination.ts src/business-lookup.ts src/serve.ts /app/src/
COPY docker/start.sh /app/start.sh
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/
RUN rm -f /usr/share/nginx/html/_headers
EXPOSE 80
CMD ["bash", "/app/start.sh"]
