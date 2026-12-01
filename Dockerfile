# tach gateway: Render web service (Docker, free plan)
# Node 22 is required: the store imports node:sqlite, which Node 20 does not have.
# tsx runs the TypeScript sources directly, so it stays in runtime dependencies.
FROM node:22-alpine
WORKDIR /app/gateway
COPY gateway/package.json gateway/package-lock.json ./
RUN npm ci --omit=dev
COPY gateway/src ./src
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
CMD ["npx", "tsx", "src/server.ts"]
