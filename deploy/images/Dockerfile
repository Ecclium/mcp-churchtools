# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
#
# The images of Ecclium (ADR 0004, ADR 0038): the server and the runner,
# built from the same packed tarballs, with the same layers. Only the
# command and the healthcheck differ.
#
#   pnpm run build && pnpm run product:pack && pnpm run image:build
#
# scripts/image/build.mts prepares the context in dist/image/: both
# tarballs of dist/pack/, a package.json and a package-lock.json that it
# generates, with zod as pnpm-lock.yaml names it, and ecclium-image-date
# with the day of the context. Nothing is published.

# The build stage installs the tarballs with npm, as an operator would,
# without running any script of a package.
FROM node:24-trixie-slim@sha256:83079001d4ca6bf276035aa1c7b819b9542fc87a858a4fdc52ccc014bbf92143 AS build
WORKDIR /out/app
COPY package.json package-lock.json ecclium-image-date *.tgz ./
# The files belong to root and only root may write them; the process runs
# as 65532 and can only read them. ecclium-image marks the official image:
# only where this file of root stands may ECCLIUM_SECRET_FILE_CHECK relax
# the check of the secret files (ADR 0038). From ecclium-image-date,
# ecclium doctor tells the age of the image (ADR 0080).
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund --no-update-notifier \
 && rm ./*.tgz \
 && printf 'Official image of Ecclium MCP for ChurchTools (ADR 0038).\n' > ecclium-image \
 && chown -R 0:0 /out/app \
 && chmod -R a-w,a+rX /out/app

# Without a shell or a package manager, as user 65532.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c AS base
COPY --from=build /out/app /app
USER 65532:65532
# The base image sets SSL_CERT_FILE, which Node.js reads only with
# --use-openssl-ca; set, it would make every start warn about a trust
# store that Ecclium does not use.
ENV SSL_CERT_FILE=
LABEL org.opencontainers.image.source="https://github.com/ecclium/mcp-churchtools" \
      org.opencontainers.image.licenses="Elastic-2.0" \
      org.opencontainers.image.vendor="Ecclium"
# Without the permission model of Node.js (--permission): under it,
# Node.js refuses fsync on every descriptor, whatever the grants, and
# Ecclium flushes the file of the tokens, the audit and its state with
# fsync (ADR 0038). The container keeps the process in check instead: user
# 65532, files it cannot write, no shell, and the flags of the operator
# such as --read-only and --cap-drop ALL.
ENTRYPOINT ["/nodejs/bin/node", "/app/node_modules/@ecclium/mcp-churchtools/dist/bin.js"]

FROM base AS server
LABEL org.opencontainers.image.title="Ecclium MCP für ChurchTools, Server"
EXPOSE 8765
# Asks the server once for /healthz, started as the entrypoint starts it.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["/nodejs/bin/node", "/app/node_modules/@ecclium/mcp-churchtools/dist/bin.js", "health", "http"]
CMD ["serve-http"]

FROM base AS runner
LABEL org.opencontainers.image.title="Ecclium MCP für ChurchTools, Runner"
# The daemon writes this file at its start and after every pass; the
# healthcheck judges it by its age.
ENV ECCLIUM_RUNNER_METRICS_FILE=/data/metrics/runner.prom
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --start-interval=5s --retries=3 \
  CMD ["/nodejs/bin/node", "/app/node_modules/@ecclium/mcp-churchtools/dist/bin.js", "health", "runner"]
CMD ["runner"]
