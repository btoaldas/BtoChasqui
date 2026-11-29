# Imagen x64 para compilar el .deb y el AppImage de BtoChasqui (Rust, WebKitGTK 4.1, Node 22.23.0 verificado).
FROM rust:1-bookworm
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev \
    libayatana-appindicator3-dev librsvg2-dev patchelf xvfb xauth x11-apps imagemagick \
    xz-utils ca-certificates && rm -rf /var/lib/apt/lists/*
ARG NODE=22.23.0
RUN curl -fsSLO https://nodejs.org/dist/v${NODE}/node-v${NODE}-linux-x64.tar.xz \
 && curl -fsSL https://nodejs.org/dist/v${NODE}/SHASUMS256.txt | grep " node-v${NODE}-linux-x64.tar.xz$" | sha256sum -c - \
 && tar -xJf node-v${NODE}-linux-x64.tar.xz -C /usr/local --strip-components=1 && rm node-v${NODE}-linux-x64.tar.xz
WORKDIR /src
