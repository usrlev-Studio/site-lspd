# Étape 1 : dépendances (better-sqlite3 peut devoir être compilé : outils présents ici seulement).
FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Étape 2 : image finale, sans outils de compilation.
FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Utilisateur non root dédié (uid 10001, distinct des comptes du serveur) : le volume data/ doit lui appartenir.
USER 10001:10001
EXPOSE 3000
CMD ["node", "--max-semi-space-size=2", "src/server.js"]
