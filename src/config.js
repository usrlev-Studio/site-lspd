import { z } from 'zod';

const bool = (def) => z.enum(['true', 'false']).default(def).transform((v) => v === 'true');

const trustProxy = z.string().default('false').transform((v, ctx) => {
  if (v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  if (v === 'true') {
    ctx.addIssue({ code: 'custom', message: 'TRUST_PROXY=true fait confiance à tout en-tête X-Forwarded-For ; indiquer un nombre de proxys' });
    return z.NEVER;
  }
  return v;
});

const schema = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test'], 'NODE_ENV doit valoir production, development ou test')
    .default('production'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DB_FILE: z.string().min(1).default('data/lspd.db'),
  UPLOADS_DIR: z.string().min(1).default('data/uploads'),
  COOKIE_SECURE: bool('true'),
  TRUST_PROXY: trustProxy,
  TOTP_ENC_KEY: z.string({ error: 'TOTP_ENC_KEY est requise' })
    .regex(/^[0-9a-fA-F]{64}$/, 'TOTP_ENC_KEY doit contenir exactement 64 caractères hexadécimaux'),
});

export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'config'}: ${i.message}`).join('; ');
    throw new Error(`Configuration invalide : ${details}`);
  }
  const c = parsed.data;
  return {
    nodeEnv: c.NODE_ENV,
    port: c.PORT,
    host: c.HOST,
    dbFile: c.DB_FILE,
    uploadsDir: c.UPLOADS_DIR,
    cookieSecure: c.COOKIE_SECURE,
    trustProxy: c.TRUST_PROXY,
    totpKey: Buffer.from(c.TOTP_ENC_KEY, 'hex'),
  };
}
