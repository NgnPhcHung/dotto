import { DEFAULT_BRIDGE_PORT } from '@pixel-drawer/contract'
import { z } from 'zod'

const DEFAULT_ORIGINS = 'http://localhost:5173,http://localhost:4173'

// A browser Origin header is exactly scheme://host[:port]; anything else in the list would never match.
const OriginSchema = z.url().refine((value) => URL.parse(value)?.origin === value, {
  message: 'must be an origin like https://example.com, with no path or trailing slash',
})

const EnvSchema = z.object({
  PIXEL_DRAWER_PORT: z.coerce.number().int().min(1024).max(65_535).default(DEFAULT_BRIDGE_PORT),
  PIXEL_DRAWER_ORIGINS: z
    .string()
    .default(DEFAULT_ORIGINS)
    .transform((list) =>
      list
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin !== ''),
    )
    .pipe(z.array(OriginSchema).min(1)),
})

export type Env = { port: number; allowedOrigins: ReadonlyArray<string> }

export type EnvResult = { ok: true; value: Env } | { ok: false; message: string }

export function parseEnv(env: Record<string, string | undefined>): EnvResult {
  const parsed = EnvSchema.safeParse(env)

  if (!parsed.success) {
    return { ok: false, message: `Invalid environment:\n${z.prettifyError(parsed.error)}` }
  }

  return {
    ok: true,
    value: {
      port: parsed.data.PIXEL_DRAWER_PORT,
      allowedOrigins: parsed.data.PIXEL_DRAWER_ORIGINS,
    },
  }
}
