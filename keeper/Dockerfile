# Build from the repo root:
#   docker build -f keeper/Dockerfile -t breakwater-keeper .
FROM node:23.6-bookworm-slim

WORKDIR /app

COPY sdk /app/sdk
COPY keeper/package.json keeper/package-lock.json /app/keeper/
WORKDIR /app/keeper
RUN npm ci --omit=dev

COPY keeper/src /app/keeper/src
COPY keeper/scripts /app/keeper/scripts
COPY deployments /app/deployments

ENV NODE_ENV=production
ENV DEPLOYMENT=/app/deployments/base-sepolia.json
EXPOSE 8080 8090

CMD ["npm", "start"]
