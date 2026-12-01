# tach sellers: one image, one Render web service per seller.
# Each service sets SELLER=atlas or SELLER=fx. Lumen and the collect bot are not deployed here.
# tsx runs the TypeScript sources directly, so it stays in runtime dependencies.
FROM node:22-alpine
WORKDIR /app/sellers
COPY sellers/package.json sellers/package-lock.json ./
RUN npm ci --omit=dev
COPY sellers/src ./src
ENV NODE_ENV=production
EXPOSE 8080
CMD ["sh", "-c", "npx tsx src/${SELLER}.ts"]
