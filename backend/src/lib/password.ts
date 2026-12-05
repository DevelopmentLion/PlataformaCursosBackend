// Cloudflare Workers rechaza PBKDF2 con más de 100 000 iteraciones.
const ITERATIONS = 100_000;
const KEY_LENGTH = 32;

const toBase64 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
};

const fromBase64 = (value: string): Uint8Array => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

const derive = async (password: string, salt: Uint8Array): Promise<ArrayBuffer> => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  return crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt as unknown as BufferSource,
      iterations: ITERATIONS,
    },
    key,
    KEY_LENGTH * 8,
  );
};

/** Formato: pbkdf2$sha256$iteraciones$saltBase64$hashBase64 */
export const hashPassword = async (password: string): Promise<string> => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt);
  return `pbkdf2$sha256$${ITERATIONS}$${toBase64(salt.buffer)}$${toBase64(hash)}`;
};

export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const [algorithm, digest, iterations, saltBase64, hashBase64] = stored.split('$');
  if (algorithm !== 'pbkdf2' || digest !== 'sha256' || !saltBase64 || !hashBase64) {
    return false;
  }

  const parsedIterations = Number.parseInt(iterations, 10);
  if (!Number.isFinite(parsedIterations) || parsedIterations <= 0) return false;

  const salt = fromBase64(saltBase64);
  const expected = fromBase64(hashBase64);

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: salt as unknown as BufferSource,
        iterations: parsedIterations,
      },
      key,
      expected.length * 8,
    ),
  );

  if (derived.length !== expected.length) return false;

  let difference = 0;
  for (let index = 0; index < derived.length; index += 1) {
    difference |= derived[index] ^ expected[index];
  }
  return difference === 0;
};
