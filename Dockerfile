FROM node:22-alpine

LABEL org.opencontainers.image.source="https://github.com/sreinhold95/traefik-mailcow-certdumper"
LABEL org.opencontainers.image.description="Dumps certificates from Traefik's acme.json for mailcow, grommunio and other mail servers"

# docker CLI for RELOAD_MODE=mailcow / command (only used when the socket is mounted)
RUN apk add --no-cache docker-cli

WORKDIR /certdumper/

COPY package.json yarn.lock ./

RUN yarn install --production --frozen-lockfile --silent && yarn cache clean

COPY index.js .

ENV NODE_ENV=production

CMD ["node", "index.js"]
