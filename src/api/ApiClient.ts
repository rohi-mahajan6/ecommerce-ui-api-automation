import { request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { apiBase } from '../config/env';

export interface Credentials {
  email: string;
  password: string;
}

export interface SessionUser {
  id: string;
  name: string;
  role: 'USER' | 'ADMIN' | 'SUPERADMIN';
}

// One APIRequestContext = one cookie jar = one logged-in (or anonymous) user.
// Every domain client below takes one of these.
export class ApiSession {
  private constructor(
    readonly ctx: APIRequestContext,
    readonly user: SessionUser | null,
  ) {}

  static async anonymous(): Promise<ApiSession> {
    return new ApiSession(await request.newContext({ baseURL: `${apiBase}/` }), null);
  }

  static async login(creds: Credentials): Promise<ApiSession> {
    const ctx = await request.newContext({ baseURL: `${apiBase}/` });
    const res = await ctx.post('auth/sign-in', { data: creds });
    if (!res.ok()) {
      throw new Error(`Login failed for ${creds.email}: ${res.status()} ${await res.text()}`);
    }
    const body = await res.json();
    return new ApiSession(ctx, body.user);
  }

  static async signUp(name: string, creds: Credentials): Promise<ApiSession> {
    const ctx = await request.newContext({ baseURL: `${apiBase}/` });
    const res = await ctx.post('auth/sign-up', { data: { name, ...creds } });
    if (!res.ok()) {
      throw new Error(`Sign-up failed for ${creds.email}: ${res.status()} ${await res.text()}`);
    }
    const body = await res.json();
    return new ApiSession(ctx, body.user);
  }

  get userId(): string {
    if (!this.user) throw new Error('anonymous session has no user id');
    return this.user.id;
  }

  async cookies() {
    return (await this.ctx.storageState()).cookies;
  }

  async accessToken(): Promise<string | undefined> {
    return (await this.cookies()).find((c) => c.name === 'accessToken')?.value;
  }

  async dispose() {
    await this.ctx.dispose();
  }
}

// Base for the domain clients. Methods return the raw APIResponse so tests can
// assert on status codes for the negative cases. `json()` is a helper for the
// happy path.
export abstract class Resource {
  constructor(protected readonly session: ApiSession) {}

  protected get ctx() {
    return this.session.ctx;
  }
}

export async function json<T = any>(res: APIResponse, expectedStatus = 200): Promise<T> {
  const text = await res.text();
  if (res.status() !== expectedStatus) {
    throw new Error(`Expected ${expectedStatus} from ${res.url()} but got ${res.status()}: ${text.slice(0, 500)}`);
  }
  return JSON.parse(text) as T;
}
