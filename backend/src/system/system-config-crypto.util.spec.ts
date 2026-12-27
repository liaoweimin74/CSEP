/**
 * F10-02 敏感值加密工具单元测试：
 * 加解密往返、随机 IV（同明文密文不同）、格式不合法退化、掩码规则。
 */
import {
  decryptConfigValue,
  encryptConfigValue,
  maskConfigValue,
} from './system-config-crypto.util';

describe('system-config-crypto（F10-02 敏感值加密）', () => {
  it('加密后可解密还原明文', () => {
    const plain = 'smtp-password-123';
    const cipher = encryptConfigValue(plain);
    expect(cipher).not.toContain(plain);
    expect(decryptConfigValue(cipher)).toBe(plain);
  });

  it('同一明文两次加密产生不同密文（随机 IV）', () => {
    expect(encryptConfigValue('same-secret')).not.toBe(encryptConfigValue('same-secret'));
  });

  it('密文格式不合法或被篡改时解密返回 null（不抛异常）', () => {
    expect(decryptConfigValue('not-a-cipher')).toBeNull();
    expect(decryptConfigValue('dG9vLXNob3J0')).toBeNull();
    const tampered = encryptConfigValue('secret-value').slice(0, -4) + 'AAAA';
    expect(decryptConfigValue(tampered)).toBeNull();
  });

  it('掩码：保留末 4 位，其余打码', () => {
    expect(maskConfigValue('1234567890abcd')).toBe('**********abcd');
  });

  it('掩码：短值（≤8 位）全部打码', () => {
    expect(maskConfigValue('abcd1234')).toBe('********');
    expect(maskConfigValue('abc')).toBe('***');
  });

  it('掩码：空值返回 null', () => {
    expect(maskConfigValue(null)).toBeNull();
    expect(maskConfigValue('')).toBeNull();
  });
});
