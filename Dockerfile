# ---- build stage ----
FROM rust:1-slim AS build
# ring/rustls (pulled in by tokio-tungstenite) needs a C toolchain.
RUN apt-get update && apt-get install -y --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY . .
# -p builds ONLY the relay package (not the Tauri desktop crate).
RUN cargo build --release -p terminalchat-relay

# ---- runtime stage ----
FROM debian:bookworm-slim
WORKDIR /app
COPY --from=build /src/target/release/terminalchat-relay /usr/local/bin/terminalchat-relay
# relay.config.json holds only token *digests* - safe to bake in.
COPY config/relay.config.json /app/relay.config.json
EXPOSE 8080
CMD ["terminalchat-relay"]