import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * F10-02 系统配置敏感值加密存储（邮件/短信/AI 网关密钥等）：
 * - AES-256-GCM 对称加密，密钥由 SYSTEM_CONFIG_CRYPTO_KEY（或回退 JWT_SECRET）派生；
 * - 密文格式 base64(iv(12B) | authTag(16B) | cipherText)，随机 IV 每次加密不同；
 * - 接口返回时仅输出掩码（maskConfigValue），明文不出现在任何响应或日志中。
 */

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function derivedKey(): Buffer {
  const secret =
    process.env.SYSTEM_CONFIG_CRYPTO_KEY ?? process.env.JWT_SECRET ?? 'csep-f10-dev-only-secret';
  return createHash('sha256').update(`f10-sysconfig:${secret}`).digest();
}

/** AES-256-GCM 加密；返回 base64(iv | tag | cipher) */
export function encryptConfigValue(plain: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', derivedKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

/** AES-256-GCM 解密；密文格式不合法时返回 null（如密钥轮换后旧数据不可解） */
export function decryptConfigValue(payload: string): string | null {
  try {
    const raw = Buffer.from(payload, 'base64');
    if (raw.length <= IV_LENGTH + AUTH_TAG_LENGTH) {
      return null;
    }
    const iv = raw.subarray(0, IV_LENGTH);
    const authTag = raw.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const encrypted = raw.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
    const decipher = createDecipheriv('aes-256-gcm', derivedKey(), iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** 敏感值掩码：仅保留末 4 位，其余以 * 代替（不足 8 位全部打码） */
export function maskConfigValue(plain: string | null): string | null {
  if (!plain) {
    return null;
  }
  if (plain.length <= 8) {
    return '*'.repeat(plain.length);
  }
  return `${'*'.repeat(plain.length - 4)}${plain.slice(-4)}`;
}
