FROM node:22-bookworm-slim
RUN npm install -g pnpm@10.18.1
WORKDIR /srv
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/core/package.json packages/core/
RUN pnpm install --filter @fuse/api... --prod --frozen-lockfile
COPY packages/core packages/core
COPY apps/api apps/api
USER node
ENV NODE_ENV=production
CMD ["pnpm","start"]
