#!/bin/sh
# Makes a throwaway CA and a cert for api.stripe.com on every start. The API
# container trusts the CA through NODE_EXTRA_CA_CERTS, so the real Stripe SDK
# talks to us without any change to the app's code.
set -e
mkdir -p /certs
cd /certs
if [ ! -f ca.crt ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 \
    -keyout ca.key -out ca.crt -subj "/CN=QA Fake Stripe CA" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -keyout stripe.key -out stripe.csr \
    -subj "/CN=api.stripe.com" 2>/dev/null
  printf "subjectAltName=DNS:api.stripe.com\n" > san.ext
  openssl x509 -req -in stripe.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -days 30 -out stripe.crt -extfile san.ext 2>/dev/null
  chmod 644 /certs/*
fi
exec node /app/server.js
