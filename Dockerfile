FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3030
WORKDIR /app
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node public/ ./public/
ARG BUILD_DATE
RUN node -e "require('node:fs').writeFileSync('build-info.json', JSON.stringify({buildDate: (process.env.BUILD_DATE || new Date().toISOString()).slice(0, 10)}))"
USER node
EXPOSE 3030
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3030/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
