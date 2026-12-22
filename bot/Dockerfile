# Bot Discord LSPD : dépendances en JavaScript pur, pas d'outils de compilation nécessaires.
FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY patchnotes.json ./

# Même utilisateur non root que le site : le volume bot-data/ doit lui appartenir.
USER 10001:10001
CMD ["node", "src/index.js"]
