FROM mcr.microsoft.com/playwright:v1.63.0-noble
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod=false
COPY . .
RUN pnpm build
ENV NODE_ENV=production PORT=3000 PLAYWRIGHT_NO_SANDBOX=1 \
    DOCSTUDIO_DATA_DIR=/data/drafts DOCSTUDIO_EXPORT_DIR=/data/exports
VOLUME /data
EXPOSE 3000
CMD ["pnpm", "start"]
