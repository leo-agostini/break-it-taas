FROM node:24.22.1-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# docker build --target test . : runs the unit tests in the same runtime.
FROM deps AS test
COPY src ./src
COPY test ./test
RUN node --test test/*.test.js

FROM node:24.22.1-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
USER node
EXPOSE 8080
CMD ["node", "src/server.js"]
