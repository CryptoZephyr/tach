# tach gateway: Render web service (Free tier)
# Build: Render runs `docker build` in this context.
# Start: Node 20 service that connects to the Aevum testnet (44005) and stamps calls.
FROM node:20-alpine
WORKDIR /app
COPY gateway/package.json gateway/package-lock.json gateway/
RUN cd gateway && npm ci --omit=dev
COPY gateway/src gateway/src
EXPOSE 8080
ENV NODE_ENV=production PORT=8080
CMD ["node", "gateway/src/server.ts"]
