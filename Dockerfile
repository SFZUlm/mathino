# ── Browser code: bundle the editor (CodeMirror) ──
FROM node:22-slim AS web

WORKDIR /src
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY tino/static ./tino/static
RUN npm run build
ADD https://assets.confirm.ch/colours.css tino/static/css/vendor/colours.css
RUN chmod 644 tino/static/css/vendor/colours.css


# ── MATHINO ──
FROM python:3.14-slim

ARG TYPST_VERSION=0.15.1

# Populated automatically by BuildKit/buildx from the target platform.
ARG TARGETARCH

WORKDIR /usr/src/mathino

COPY pyproject.toml README.md LICENSE ./
COPY tino ./tino
COPY --from=web /src/tino/static ./tino/static
COPY tino/gitattributes /etc/gitattributes

RUN apt-get update && apt-get install -y --no-install-recommends curl git git-lfs xz-utils \
    && pip install --no-cache-dir . \
    && case "$TARGETARCH" in \
         amd64) TYPST_TARGET=x86_64-unknown-linux-musl ;; \
         arm64) TYPST_TARGET=aarch64-unknown-linux-musl ;; \
         *) echo "No Typst binary for '${TARGETARCH}'" >&2; exit 1 ;; \
       esac \
    && curl -sSfL "https://github.com/typst/typst/releases/download/v${TYPST_VERSION}/typst-${TYPST_TARGET}.tar.xz" \
       | tar -xJ --strip-components=1 -C /usr/local/bin "typst-${TYPST_TARGET}/typst" \
    && git lfs install --system \
    && git config --system core.attributesFile /etc/gitattributes \
    && apt-get purge -y --auto-remove xz-utils \
    && rm -rf /var/lib/apt/lists/* /usr/src/mathino \
    && groupadd -r -g 1234 tino \
    && useradd -r -u 1234 -g 1234 -d /tino -m tino \
    && mkdir -p /data \
    && chown tino: /data

USER tino
WORKDIR /tino
VOLUME /data

ENV TINO_DATA_DIR=/data
ENV XDG_CACHE_HOME=/tmp/.cache

EXPOSE 5000

HEALTHCHECK --start-period=10s --interval=10s --timeout=10s --retries=3 \
    CMD curl -sfL http://127.0.0.1:5000/health

ENTRYPOINT ["gunicorn"]
CMD ["-k", "uvicorn.workers.UvicornWorker", "-w", "1", "-b", "0.0.0.0:5000", "--worker-tmp-dir", "/tmp", "--chdir", "/tmp", "tino:create_app()"]
