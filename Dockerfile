# The reminder worker, run by Vercel as the daemon "reminder-worker".
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY config ./config
COPY src ./src
COPY utils ./utils
CMD ["node", "src/worker.js"]
