FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json tsconfig.ui.json ./
COPY scripts scripts
COPY src src
COPY ui ui
RUN npm run build

# No runtime dependencies: the image carries Node and the compiled files only.
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production GANCHO_HOST=0.0.0.0 GANCHO_PORT=9000
COPY package.json ./
COPY --from=build /app/dist dist
USER node
EXPOSE 9000
ENTRYPOINT ["node", "dist/src/cli.js"]
