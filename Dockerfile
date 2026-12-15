# HumanLoop: one container serves the web app and the coordinator API.
#   docker build -t humanloop .
#   docker run -p 8787:8787 -v humanloop-data:/data --env-file coordinator/.env humanloop
# Needs OPERATOR_MNEMONIC (testnet operator key) and PUBLIC_URL (this server's https address).
# Keep /data on a persistent volume: it holds the coordinator database, including
# each campaign's secret gold salt, which is needed to close the campaign.
FROM node:24-slim

WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/proofs/package.json packages/proofs/
COPY coordinator/package.json coordinator/
COPY web/package.json web/
COPY scripts/package.json scripts/
RUN npm ci --no-audit --no-fund

COPY packages/proofs packages/proofs
COPY coordinator coordinator
COPY web web
COPY demo/consumer/humanloop.py demo/consumer/humanloop.py
COPY deployments deployments
# Shown in the page footer; deploy/gcp/deploy.sh passes the shipped commit.
ARG GIT_COMMIT=dev
RUN GIT_COMMIT=$GIT_COMMIT npm run build -w @humanloop/web

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    HL_DB=/data/coordinator.db
RUN mkdir -p /data && chown node:node /data && sed -i 's/\r$//' /app/coordinator/docker-entry.sh && chmod +x /app/coordinator/docker-entry.sh
VOLUME /data
EXPOSE 8787

# The entry script fixes the volume's ownership, imports /data/incoming.db if present,
# then runs the app as the unprivileged "node" user.
WORKDIR /app/coordinator
ENTRYPOINT ["/app/coordinator/docker-entry.sh"]
CMD ["node", "--import", "tsx", "src/main.ts"]
