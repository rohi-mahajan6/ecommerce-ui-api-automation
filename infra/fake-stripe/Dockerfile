FROM node:22-alpine
RUN apk add --no-cache openssl
WORKDIR /app
COPY server.js entrypoint.sh ./
RUN chmod +x entrypoint.sh
EXPOSE 443 12111
ENTRYPOINT ["./entrypoint.sh"]
