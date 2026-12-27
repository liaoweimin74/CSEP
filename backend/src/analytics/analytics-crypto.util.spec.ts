import { decryptField, encryptField, hashSnapshot, hashStudentNo, sha256Hex } from './analytics-crypto.util';

describe('F11 analytics-crypto.util', () => {
  it('AES-256-GCM 加密解密往返一致（姓名/学号密文存储口径）', () => {
    const plain = '2021150001';
    const cipher = encryptField(plain);

    expect(cipher).not.toContain(plain);
    expect(decryptField(cipher)).toBe(plain);
  });

  it('相同明文两次加密产生不同密文（随机 IV），但均可解密', () => {
    const a = encryptField('张三');
    const b = encryptField('张三');
    expect(a).not.toBe(b);
    expect(decryptField(a)).toBe('张三');
    expect(decryptField(b)).toBe('张三');
  });

  it('密文被篡改时解密失败（GCM 完整性校验）', () => {
    const cipher = Buffer.from(encryptField('李四'), 'base64');
    cipher[cipher.length - 1] ^= 0xff;
    expect(() => decryptField(cipher.toString('base64'))).toThrow();
  });

  it('密文格式不合法时抛错', () => {
    expect(() => decryptField(Buffer.from('short').toString('base64'))).toThrow('密文格式不合法');
  });

  it('学号查询哈希稳定且与明文无关（唯一键「毕业年份+学号」）', () => {
    expect(hashStudentNo(2025, '2021150001')).toBe(hashStudentNo(2025, '2021150001 '));
    expect(hashStudentNo(2025, '2021150001')).not.toBe(hashStudentNo(2024, '2021150001'));
    expect(hashStudentNo(2025, '2021150001')).toHaveLength(64);
  });

  it('快照哈希对键序稳定（AI 摘要缓存过期判断）', () => {
    const a = { funnel: { submitted: 5, viewed: 3 }, radar: [{ dimension: '技能广度', score: 60 }] };
    const b = { radar: [{ score: 60, dimension: '技能广度' }], funnel: { viewed: 3, submitted: 5 } };
    expect(hashSnapshot(a)).toBe(hashSnapshot(b));
    expect(hashSnapshot(a)).toBe(sha256Hex(JSON.stringify(a)));
    // 数据重大变化 → 哈希不同 → 触发重算
    expect(hashSnapshot({ ...a, funnel: { submitted: 6, viewed: 3 } })).not.toBe(hashSnapshot(a));
  });
});
