import { API_URL } from './config';

const TIMEOUT_MS = 20_000;

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status = 0, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface ErrorPayload {
  error?: { message?: unknown; code?: unknown };
  detail?: unknown;
  message?: unknown;
  code?: unknown;
}

function backendMessage(payload: ErrorPayload | null): string | undefined {
  const candidates = [payload?.error?.message, payload?.detail, payload?.message];
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const clean = candidate.trim();
      if (clean && clean.length <= 300) return clean;
    }
  }
  return undefined;
}

function friendlyMessage(status: number, payload: ErrorPayload | null): string {
  const message = backendMessage(payload);
  if (status === 429) {
    return message || 'Demasiados intentos. Espera un momento antes de volver a intentar.';
  }
  if (status === 410) {
    return message || 'El código o el token expiró. Solicita uno nuevo.';
  }
  if (status >= 500) {
    return 'El servicio no está disponible en este momento. Intenta de nuevo en unos minutos.';
  }
  if (status === 401 || status === 403) {
    return message || 'La verificación no es válida o expiró. Solicita un código nuevo.';
  }
  if (status === 404) {
    return message || 'El servicio de recuperación no está disponible.';
  }
  if (status === 400 || status === 422) {
    return message || 'Revisa los datos ingresados e intenta de nuevo.';
  }
  return message || 'Ocurrió un error inesperado. Intenta de nuevo.';
}

async function request<T>(path: string, body: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('El servidor tardó demasiado en responder. Intenta de nuevo.');
    }
    throw new ApiError('No se pudo conectar con el servidor. Revisa tu conexión.');
  } finally {
    clearTimeout(timer);
  }

  const payload = (await response.json().catch(() => null)) as ErrorPayload | null;
  if (!response.ok) {
    const code =
      typeof payload?.error?.code === 'string'
        ? payload.error.code
        : typeof payload?.code === 'string'
          ? payload.code
          : undefined;
    throw new ApiError(friendlyMessage(response.status, payload), response.status, code);
  }
  return (payload ?? {}) as T;
}

export interface ChallengeResponse {
  success: boolean;
  message?: string;
  expires_in?: number;
  retry_after?: number;
  destination?: string;
}

export interface CompleteResponse {
  success: boolean;
  message?: string;
}

export interface LegacyResetResponse {
  success: boolean;
  message?: string;
}

export const recoveryApi = {
  /** El origen valida el token, genera el código de un solo uso y lo envía por SMTP. */
  challenge(token: string, path = '/auth/recovery/challenge') {
    return request<ChallengeResponse>(path, { token });
  },
  /** Respuesta cifrada (ECDH P-256 + AES-GCM) con token + código + nueva contraseña. */
  complete(payload: string, path = '/auth/recovery/complete') {
    return request<CompleteResponse>(path, { payload });
  },
  /** Compatibilidad con tokens opacos de un solo uso ya verificados. */
  legacyReset(resetToken: string, newPassword: string) {
    return request<LegacyResetResponse>('/auth/recovery/reset', {
      reset_token: resetToken,
      new_password: newPassword,
    });
  },
};
