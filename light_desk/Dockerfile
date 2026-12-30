FROM node:24-bookworm-slim AS node

FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN node --version && pip install --no-cache-dir "aiosendspin==14.0.2" "numpy>=2.1,<3" "aiohttp>=3.11,<4"
ARG BUILD_VERSION=dev
ARG BUILD_ARCH=aarch64
LABEL io.hass.type="app" io.hass.version="${BUILD_VERSION}" io.hass.arch="${BUILD_ARCH}" org.opencontainers.image.source="https://github.com/alexregier/ha-light-desk"
WORKDIR /app
COPY analyzer.py grid.py lyrics.py mood.py repeats.py songs.py bridge.py server.js artnet.js /app/
COPY www /app/www
CMD ["python", "/app/bridge.py"]
