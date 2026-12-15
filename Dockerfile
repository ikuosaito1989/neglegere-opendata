FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY . .
RUN python3 -m venv /opt/open-data-python && /opt/open-data-python/bin/python -m pip install -r requirements-population.txt
ENV PATH="/opt/open-data-python/bin:${PATH}"
ARG ENABLE_CORPORATIONS=1
ARG L01_SOURCE_DIR=
RUN npm run check && npm test && sh docker/build-static.sh

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends nginx && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/nginx/sites-enabled/default
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/
RUN rm -f /usr/share/nginx/html/_headers
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
