# social-core for a server (VPS or Raspberry Pi, amd64 or arm64). Built by deploy/compose.yml.
# Settings and secrets come from the environment at run time; nothing secret is baked into the image.
FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim
# ffmpeg: GIFs to WhatsApp stickers (Debian's build has libwebp_anim). yt-dlp: TikTok/Instagram links as videos;
# it comes from PyPI at build time because video sites change often, so rebuild the image to update it.
# Its curl-cffi add-on makes requests look like a browser's, which TikTok asks for.
# maigret: Look up, public accounts under a contact's user name (open source, MIT).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3 python3-venv tini \
 && python3 -m venv /opt/ytdlp && /opt/ytdlp/bin/pip install --no-cache-dir "yt-dlp[default,curl-cffi]" \
 && ln -s /opt/ytdlp/bin/yt-dlp /usr/local/bin/yt-dlp \
 && python3 -m venv /opt/maigret && /opt/maigret/bin/pip install --no-cache-dir maigret \
 && ln -s /opt/maigret/bin/maigret /usr/local/bin/maigret \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home /data quipu && mkdir /data && chown quipu /data
COPY --from=build /src/target/release/quipu-server /usr/local/bin/quipu-server
USER quipu
WORKDIR /data
ENV QUIPU_LISTEN=0.0.0.0:8787 QUIPU_DB=/data/quipu-server.sqlite QUIPU_CLIPS_DIR=/data/clips QUIPU_YTDLP=yt-dlp
EXPOSE 8787
ENTRYPOINT ["/usr/bin/tini", "--", "quipu-server"]
