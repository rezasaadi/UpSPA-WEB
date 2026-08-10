FROM node:20-alpine
WORKDIR /app
COPY --chown=node:node services/login-server/server.mjs ./server.mjs
ENV PORT=3000
EXPOSE 3000
USER node
CMD ["node", "server.mjs"]
