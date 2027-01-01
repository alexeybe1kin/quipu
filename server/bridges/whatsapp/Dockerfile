# mautrix-whatsapp with Quipu's call results (calls.patch). Build: docker build -t quipu/whatsapp:v0.2611.0-calls .
FROM golang:1-alpine3.24 AS builder
RUN apk add --no-cache git ca-certificates build-base su-exec olm-dev
RUN git clone --depth 1 --branch v0.2611.0 https://github.com/mautrix/whatsapp /build
WORKDIR /build
COPY calls.patch /tmp/calls.patch
RUN git apply --check /tmp/calls.patch && git apply /tmp/calls.patch && go test ./pkg/connector/ && ./build.sh

# The official image keeps its start script and tools; only the program is replaced.
FROM dock.mau.dev/mautrix/whatsapp:v0.2611.0
COPY --from=builder /build/mautrix-whatsapp /usr/bin/mautrix-whatsapp
