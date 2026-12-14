export interface RuntimeConfig {
  apiUrl?: string;
  appName?: string;
  passwordMinLength?: number | string;
  signingPublicKey?: string;
  sealPublicKey?: string;
  tokenAudience?: string;
  challengePath?: string;
  completePath?: string;
  legacyReset?: boolean | string;
  loginUrl?: string;
}

declare global {
  interface Window {
    __NERVYAI_CONFIG__?: RuntimeConfig;
  }
}

const runtime: RuntimeConfig =
  (typeof window !== 'undefined' ? window.__NERVYAI_CONFIG__ : undefined) ?? {};
const env = import.meta.env as Record<string, unknown>;

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  }
  return fallback;
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed =
    typeof value === 'number' ? value : Number.parseInt(String(value ?? '').trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.trunc(parsed);
  return rounded >= min && rounded <= max ? rounded : fallback;
}

export const API_URL = text(
  runtime.apiUrl ?? env.PUBLIC_API_URL,
  'http://localhost:8000/api/v1',
).replace(/\/+$/, '');

export const APP_NAME = text(runtime.appName ?? env.PUBLIC_APP_NAME, 'NervyAI');

export const PASSWORD_MIN_LENGTH = boundedInt(
  runtime.passwordMinLength ?? env.PUBLIC_PASSWORD_MIN_LENGTH,
  12,
  8,
  128,
);

// Clave publica ECDSA P-256 para validar el token de recuperacion.
export const SIGNING_PUBLIC_KEY = text(
  runtime.signingPublicKey ?? env.PUBLIC_SIGNING_PUBLIC_KEY,
  '',
);

// Clave publica ECDH P-256 del backend para cifrar la respuesta.
export const SEAL_PUBLIC_KEY = text(
  runtime.sealPublicKey ?? env.PUBLIC_SEAL_PUBLIC_KEY,
  '',
);

export const TOKEN_AUDIENCE = text(
  runtime.tokenAudience ?? env.PUBLIC_TOKEN_AUDIENCE,
  'nervyai-password-recovery',
);

export const COMPLETE_PATH = text(
  runtime.completePath ?? env.PUBLIC_COMPLETE_PATH,
  '/auth/recovery/complete',
);

export const CHALLENGE_PATH = text(
  runtime.challengePath ?? env.PUBLIC_CHALLENGE_PATH,
  '/auth/recovery/challenge',
);

// Compatibilidad con backends que emiten tokens opacos de un solo uso.
export const LEGACY_RESET = flag(runtime.legacyReset ?? env.PUBLIC_LEGACY_RESET, true);

export const LOGIN_URL = text(runtime.loginUrl ?? env.PUBLIC_LOGIN_URL, '');
