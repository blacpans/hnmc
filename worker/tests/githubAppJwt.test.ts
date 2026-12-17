import { generateKeyPairSync, verify } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { createGitHubAppJwt } from '@/utils/githubAppJwt';

describe('createGitHubAppJwt', () => {
  it('PKCS#1 形式の RSA 秘密鍵から有効な RS256 JWT を生成できること', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    });

    const result = await createGitHubAppJwt('999888', privateKey, 1700000000);

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parts = result.value.split('.');
      expect(parts).toHaveLength(3);

      const signingInput = `${parts[0]}.${parts[1]}`;
      const signature = Buffer.from(parts[2] ?? '', 'base64url');
      const isValid = verify('RSA-SHA256', Buffer.from(signingInput), publicKey, signature);
      expect(isValid).toBe(true);

      const payloadJson = JSON.parse(Buffer.from(parts[1] ?? '', 'base64url').toString('utf8')) as {
        iss: string;
        iat: number;
        exp: number;
      };
      expect(payloadJson.iss).toBe('999888');
      expect(payloadJson.iat).toBe(1700000000 - 60);
      expect(payloadJson.exp).toBe(1700000000 + 540);
    }
  });

  it('PKCS#8 形式の秘密鍵でも JWT を生成できること', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const result = await createGitHubAppJwt('123456', privateKey, 1700000000);

    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      const parts = result.value.split('.');
      const signingInput = `${parts[0]}.${parts[1]}`;
      const signature = Buffer.from(parts[2] ?? '', 'base64url');
      const isValid = verify('RSA-SHA256', Buffer.from(signingInput), publicKey, signature);
      expect(isValid).toBe(true);
    }
  });
});
