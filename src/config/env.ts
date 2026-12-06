// Everything points at the local docker stack by default. Override with env
// vars if you run the app somewhere else.
export const env = {
  webUrl: process.env.WEB_URL ?? 'http://localhost:3000',
  apiUrl: process.env.API_URL ?? 'http://localhost:5000',
  stripeControlUrl: process.env.FAKE_STRIPE_URL ?? 'http://localhost:12111',
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgresql://ecommerce:ecommerce_local_pw@localhost:5432/b2c_ecommerce',
};

export const apiBase = `${env.apiUrl}/api/v1`;

// Seeded by the app's own seed script. Local dev only.
export const seededUsers = {
  user: { email: 'user@example.com', password: 'password123', role: 'USER' },
  admin: { email: 'admin@example.com', password: 'password123', role: 'ADMIN' },
  superadmin: { email: 'superadmin@example.com', password: 'password123', role: 'SUPERADMIN' },
} as const;

export type SeededRole = keyof typeof seededUsers;
