FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Utilisateur non root fourni par l'image (uid 1000) : le volume data/ doit lui appartenir.
USER node
EXPOSE 3000
CMD ["node", "--max-semi-space-size=2", "src/server.js"]
