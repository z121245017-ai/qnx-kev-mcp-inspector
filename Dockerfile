FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production

COPY --chown=node:node package.json LICENSE README.md glama.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node bin ./bin
COPY --chown=node:node fixtures ./fixtures

USER node

ENTRYPOINT ["node", "src/mcp-server.mjs"]
