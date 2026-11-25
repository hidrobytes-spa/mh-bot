# mh-bot — imagen multi-etapa. Contexto de build: la carpeta del propio repo (no depende de mh-shared ni de la base de datos).
#   docker build -t mh-bot mh-bot
FROM node:22-alpine AS build
WORKDIR /w
COPY package*.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production TZ=UTC PORT=3400
WORKDIR /app
COPY --from=build /w/node_modules ./node_modules
COPY --from=build /w/dist ./dist
COPY package.json ./
EXPOSE 3400
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3400/health || exit 1
USER node
CMD ["node", "dist/index.js"]
