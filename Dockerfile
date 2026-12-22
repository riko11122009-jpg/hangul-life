# HANGUL LIFE — portable container image (Railway / Back4app / Suga / any Docker host)
# The server-side Whisper fallback (@huggingface/transformers, an
# optionalDependency) is intentionally NOT installed: it is huge, the
# normal pronunciation flow transcribes on-device, and the fallback
# endpoint already degrades to a graceful 503 without it. This keeps
# the image small and the resident memory low on 256-512MB free tiers.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production MALLOC_ARENA_MAX=2
COPY package.json package-lock.json ./
RUN npm install --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force
COPY server.mjs ./
COPY public ./public
# Hosts inject PORT (Railway/Back4app/Render all do); 3000 is the local default.
EXPOSE 3000
CMD ["node", "--max-old-space-size=384", "--expose-gc", "server.mjs"]
