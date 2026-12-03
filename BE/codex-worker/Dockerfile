FROM node:22-bookworm-slim

ARG CODEX_VERSION=0.169.0
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --global --no-audit --no-fund @openai/codex@${CODEX_VERSION}

WORKDIR /app
COPY server.js instructions.md analysis.schema.json ./
USER node
EXPOSE 10000
CMD ["node", "server.js"]
