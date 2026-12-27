import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * F11-04 个人身份字段加密存储（姓名/学号）：
 * - AES-256-GCM 对称加密，密钥由 ANALYTICS_CRYPTO_KEY（或回退 JWT_SECRET）派生；
 * - 密文格式 base64(iv(12B) | authTag(16B) | cipherText)，随机 IV 每次加密不同；
 * - 学号另存 SHA-256 摘要（hashField）用于「毕业年份+学号」唯一键与查询，
 *   明文不出现在数据库任何列、索引或日志中。
 */

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function derivedKey(): Buffer {
  const secret =
    process.env.ANALYTICS_CRYPTO_KEY ?? process.env.JWT_SECRET ?? 'csep-f11-dev-only-secret';
  return createHash('sha256').update(`f11-analytics:${secret}`).digest();
}

/** AES-256-GCM 加密；返回 base64(iv | tag | cipher) */
export function encryptField(plain: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', derivedKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
}

/** AES-256-GCM 解密；密文格式不合法时抛出异常 */
export function decryptField(payload: string): string {
  const raw = Buffer.from(payload, 'base64');
  if (raw.length <= IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error('密文格式不合法');
  }
  const iv = raw.subarray(0, IV_LENGTH);
  const authTag = raw.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const encrypted = raw.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  const decipher = createDecipheriv('aes-256-gcm', derivedKey(), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

/** SHA-256 摘要（学号唯一键 / AI 摘要数据快照哈希共用） */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 学号查询摘要（与加密口径解耦：仅哈希，不泄露明文） */
export function hashStudentNo(graduationYear: number, studentNo: string): string {
  return sha256Hex(`${graduationYear}:${studentNo.trim()}`);
}

/** 对象快照哈希（AI 摘要缓存过期判断：数据重大变化后重算） */
export function hashSnapshot(value: unknown): string {
  return sha256Hex(JSON.stringify(value, stableReplacer()));
}

/** 稳定序列化：键排序后 JSON.stringify，避免键序抖动导致哈希漂移 */
function stableReplacer(): (this: unknown, key: string, value: unknown) => unknown {
  const seen = new WeakSet();
  return function replace(this: unknown, _key: string, value: unknown): unknown {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (seen.has(value)) return undefined;
      seen.add(value);
      return Object.keys(value as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => {
          const v = (value as Record<string, unknown>)[k];
          if (v !== undefined) acc[k] = replace.call(acc, k, v);
          return acc;
        }, {});
    }
    return value;
  };
}
