import type { AppEnv } from '../types';

/**
 * Verificación de Firebase ID tokens sin dependencias externas.
 *
 * Firebase firma los tokens con RS256 y publica las claves públicas en un
 * JWKS. Usamos WebCrypto (disponible de forma nativa en Workers) para validar
 * la firma y comprobamos manualmente issuer, audience y vigencia.
 */

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/** Margen para tolerar pequeñas diferencias de reloj entre Google y Cloudflare. */
const CLOCK_SKEW_SECONDS = 60;

/** Las claves públicas se cachean por isolate durante una hora. */
const JWKS_TTL_MS = 60 * 60 * 1000;

interface PublicJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface JwksCache {
  keys: PublicJwk[];
  expiresAt: number;
}

interface FirebaseJwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface FirebaseJwtPayload {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  iat?: number;
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  firebase?: {
    sign_in_provider?: string;
  };
}

export interface FirebaseUser {
  uid: string;
  email: string;
  name?: string;
  picture?: string;
  emailVerified: boolean;
  signInProvider?: string;
}

let jwksCache: JwksCache | null = null;

const decodeBase64Url = (segment: string): Uint8Array => {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

const decodeJson = <T>(segment: string): T => {
  const text = new TextDecoder().decode(decodeBase64Url(segment));
  return JSON.parse(text) as T;
};

const loadJwks = async (forceRefresh = false): Promise<PublicJwk[]> => {
  const now = Date.now();

  if (!forceRefresh && jwksCache && jwksCache.expiresAt > now) {
    return jwksCache.keys;
  }

  const response = await fetch(JWKS_URL, {
    headers: { Accept: 'application/json' },
    cf: { cacheTtl: 3600 },
  });

  if (!response.ok) {
    throw new Error('No se pudieron obtener las claves públicas de Firebase.');
  }

  const data = (await response.json()) as { keys?: PublicJwk[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];

  if (keys.length === 0) {
    throw new Error('Firebase no devolvió claves públicas válidas.');
  }

  jwksCache = { keys, expiresAt: now + JWKS_TTL_MS };
  return keys;
};

const importVerificationKey = async (jwk: PublicJwk): Promise<CryptoKey> =>
  crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );

/**
 * Valida un ID token emitido por Firebase Authentication.
 * Lanza un Error con un mensaje entendible si el token no es confiable.
 */
export const verifyFirebaseIdToken = async (
  env: AppEnv['Bindings'],
  idToken: string,
): Promise<FirebaseUser> => {
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  if (!projectId) {
    throw new Error(
      'FIREBASE_PROJECT_ID no está configurado en el backend. Agrégalo en wrangler.toml.',
    );
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('El token de Google no tiene el formato esperado.');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header: FirebaseJwtHeader;
  let payload: FirebaseJwtPayload;
  try {
    header = decodeJson<FirebaseJwtHeader>(encodedHeader);
    payload = decodeJson<FirebaseJwtPayload>(encodedPayload);
  } catch {
    throw new Error('El token de Google no es válido.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('El token de Google usa un algoritmo o una clave no permitidos.');
  }

  let keys = await loadJwks();
  let jwk = keys.find((key) => key.kid === header.kid);

  // Si la clave no está en la caché, puede haberse rotado: refresca una vez.
  if (!jwk) {
    keys = await loadJwks(true);
    jwk = keys.find((key) => key.kid === header.kid);
  }

  if (!jwk) {
    throw new Error('No se encontró la clave pública que firmó el token de Google.');
  }

  const verificationKey = await importVerificationKey(jwk);
  const signedData = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
  const signature = decodeBase64Url(encodedSignature);
  const isValidSignature = await crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    verificationKey,
    signature as unknown as BufferSource,
    signedData,
  );

  if (!isValidSignature) {
    throw new Error('La firma del token de Google no es válida.');
  }

  const now = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const audience = payload.aud;
  const hasValidAudience = Array.isArray(audience)
    ? audience.includes(projectId)
    : audience === projectId;

  if (payload.iss !== expectedIssuer || !hasValidAudience) {
    throw new Error('El token de Google no pertenece a este proyecto de Firebase.');
  }

  if (typeof payload.exp !== 'number' || payload.exp <= now) {
    throw new Error('El token de Google ha expirado. Vuelve a intentarlo.');
  }

  if (typeof payload.iat !== 'number' || payload.iat > now + CLOCK_SKEW_SECONDS) {
    throw new Error('El token de Google tiene una fecha de emisión no válida.');
  }

  const uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';

  if (!uid) {
    throw new Error('El token de Google no identifica a ningún usuario.');
  }

  if (!email) {
    throw new Error('La cuenta de Google no tiene un correo electrónico disponible.');
  }

  const provider = payload.firebase?.sign_in_provider;
  if (provider && provider !== 'google.com') {
    throw new Error('Este inicio de sesión no proviene de Google.');
  }

  if (payload.email_verified !== true) {
    throw new Error('El correo de la cuenta de Google no está verificado.');
  }

  return {
    uid,
    email,
    name: payload.name?.trim() || undefined,
    picture: payload.picture?.trim() || undefined,
    emailVerified: payload.email_verified === true,
    signInProvider: provider,
  };
};
