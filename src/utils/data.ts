import { randomUUID } from 'node:crypto';

export const uniqueEmail = (tag = 'shopper') => `qa.${tag}.${randomUUID().slice(0, 8)}@example.com`;

export const round2 = (n: number) => Math.round(n * 100) / 100;

// Seeded SKUs with plenty of stock. Tests that just need "something to buy"
// use these and never care about the stock level.
export const sku = {
  tshirtRed: 'TSH-COT-RED-S', // 19.99, stock 50
  tshirtBlue: 'TSH-COT-BLUE-M', // 19.99, stock 45
  jeansBlue: 'JNS-DEN-BLUE-32', // 59.99, stock 35
  sunglassesBlack: 'SGL-BLK-1', // 89.99
} as const;

// Only integrity.spec.ts buys these, so it can assert the exact stock change.
// (Concurrent webhooks on the same variant lose decrements, see the race test,
// so a shared SKU can't be checked exactly.)
export const integritySku = {
  walletBlack: 'WLT-LTH-BLK-1', // 49.99, stock 20
  walletBrown: 'WLT-LTH-BRN-1', // 49.99, stock 18
  desk: 'DSK-MTL-SLV-1', // 299.99, stock 8
} as const;

// Reserved for inventory tests that set stock levels directly. Nothing else
// touches these.
export const inventorySku = {
  lastItem: 'NKE-AM-WHT-42',
  race: 'NKE-AM-BLK-44',
  overbuy: 'ADI-UB-RED-43',
} as const;
