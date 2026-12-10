FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile --prod=false
COPY . .
RUN pnpm build
ENV NODE_ENV=production PORT=3000 \
    DOCSTUDIO_DATA_DIR=/data/drafts
VOLUME /data
EXPOSE 3000
CMD ["pnpm", "start"]
