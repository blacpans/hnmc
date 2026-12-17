import { ResultAsync } from 'neverthrow';

const PKCS8_RSA_ALGORITHM_ID = new Uint8Array([
  0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
]);
const PKCS8_VERSION = new Uint8Array([0x02, 0x01, 0x00]);

function encodeDerLength(length: number): Uint8Array {
  if (length < 0x80) {
    return new Uint8Array([length]);
  }
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function concatBytes(parts: Uint8Array[]): ArrayBuffer {
  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const buffer = new ArrayBuffer(totalLength);
  const view = new Uint8Array(buffer);
  let offset = 0;

  for (const part of parts) {
    view.set(part, offset);
    offset += part.length;
  }
  return buffer;
}

function wrapPkcs1InPkcs8(pkcs1Bytes: Uint8Array): ArrayBuffer {
  const octetHeader = new Uint8Array([0x04, ...encodeDerLength(pkcs1Bytes.length)]);
  const innerLength =
    PKCS8_VERSION.length + PKCS8_RSA_ALGORITHM_ID.length + octetHeader.length + pkcs1Bytes.length;
  const seqHeader = new Uint8Array([0x30, ...encodeDerLength(innerLength)]);

  return concatBytes([seqHeader, PKCS8_VERSION, PKCS8_RSA_ALGORITHM_ID, octetHeader, pkcs1Bytes]);
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * PEM 形式の秘密鍵（PKCS#1 / PKCS#8 両対応）を Web Crypto API 用の PKCS#8 DER へ変換する
 */
export function parsePemToPkcs8Der(pem: string): ArrayBuffer {
  const normalized = pem.replace(/\\n/g, '\n').trim();
  const isPkcs1 = normalized.includes('BEGIN RSA PRIVATE KEY');
  const base64Body = normalized
    .replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----/g, '')
    .replace(/-----END (?:RSA )?PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');

  const derBytes = decodeBase64ToBytes(base64Body);
  if (isPkcs1) {
    return wrapPkcs1InPkcs8(derBytes);
  }

  return concatBytes([derBytes]);
}

function toBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * GitHub App 認証用の RS256 JWT を生成する
 */
export function createGitHubAppJwt(
  appId: string,
  privateKeyPem: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): ResultAsync<string, Error> {
  return ResultAsync.fromPromise(
    (async () => {
      const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const payload = toBase64Url(
        JSON.stringify({
          iat: nowSeconds - 60,
          exp: nowSeconds + 540,
          iss: appId,
        }),
      );
      const signingInput = `${header}.${payload}`;
      const pkcs8Der = parsePemToPkcs8Der(privateKeyPem);

      const cryptoKey = await crypto.subtle.importKey(
        'pkcs8',
        pkcs8Der,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['sign'],
      );

      const signatureBuffer = await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        cryptoKey,
        new TextEncoder().encode(signingInput),
      );

      return `${signingInput}.${toBase64Url(new Uint8Array(signatureBuffer))}`;
    })(),
    (error) => (error instanceof Error ? error : new Error(String(error))),
  );
}
