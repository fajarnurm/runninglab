# Build frontend statis
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Build backend Rust
FROM rust:1-slim AS api
WORKDIR /app
# Catatan: backend/.cargo/config.toml KHUSUS Windows (rust-lld + zig dlltool),
# jadi sengaja tidak disalin ke image Linux.
COPY backend/Cargo.toml ./
COPY backend/src ./src
RUN cargo build --release

# Image akhir
FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=api /app/target/release/coros-dash /usr/local/bin/coros-dash
COPY --from=web /web/dist /app/web
ENV FRONTEND_DIR=/app/web \
    DATA_DIR=/data \
    BIND_ADDR=0.0.0.0 \
    PORT=8080
RUN mkdir -p /data
EXPOSE 8080
CMD ["coros-dash"]
