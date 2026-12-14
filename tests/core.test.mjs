import test from 'node:test';
import assert from 'node:assert/strict';
import { importOtpKey, generateOtp, timeWindow, parseOtpUri, normalizeSecret } from '../extension/otp.mjs';
import { encryptBackup, decryptBackup, newBackupRecords } from '../extension/backup.mjs';

// Public RFC fixtures, never production secrets: https://www.rfc-editor.org/rfc/rfc6238#appendix-B
const unit = 'GEZDGNBVGY3TQOJQ';
const secret = unit.repeat(2);
const times = [59, 1111111109, 1111111111, 1234567890, 2000000000, 20000000000];
for (const [algorithm, seed, expected] of [
  ['SHA1', secret, '94287082 07081804 14050471 89005924 69279037 65353130'],
  ['SHA256', unit.repeat(3) + 'GEZA', '46119246 68084774 67062674 91819424 90698825 77737706'],
  ['SHA512', unit.repeat(6) + 'GEZDGNA', '90693936 25091201 99943326 93441116 38618901 47863826']
]) {
  test('RFC 6238 ' + algorithm, async () => {
    const key = await importOtpKey(seed, algorithm);
    for (const [index, value] of expected.split(' ').entries()) {
      const { counter } = timeWindow(times[index] * 1000, 30);
      assert.equal(await generateOtp(key, counter, 8), value);
      assert.equal(await generateOtp(key, counter), value.slice(-6));
    }
  });
}

test('period boundary', () => {
  assert.equal(timeWindow(29999, 30).counter, 0);
  assert.deepEqual(timeWindow(30000, 30), { counter: 1, remaining: 30 });
});

test('strict Base32 and URI filtering', () => {
  assert.equal(normalizeSecret('my======'), 'MY');
  assert.throws(() => normalizeSecret('MZ======'));
  const uri = 'otpauth://totp/Test:demo?secret=' + secret;
  assert.equal(parseOtpUri(uri).site, 'Test');
  for (const value of [uri + '&digits=8', uri + '&period=0', uri.replace('totp', 'hotp')]) {
    assert.throws(() => parseOtpUri(value));
  }
});

const account = { site: '测试', account: 'demo', secret, algorithm: 'SHA1', period: 30, createdAt: 1 };
test('restore dedupes within file and across repeated imports', () => {
  const other = { ...account, account: 'other' };
  assert.deepEqual(newBackupRecords([account], [{ ...account, createdAt: 2 }, other, other]), [other]);
  assert.deepEqual(newBackupRecords([account, other], [account, other]), []);
});

test('WebCrypto round trip rejects wrong password and modified ciphertext', async () => {
  const passphrase = 'test-only-not-a-real-password';
  const file = await encryptBackup([account], passphrase);
  assert.deepEqual(await decryptBackup(file, passphrase), [account]);
  await assert.rejects(decryptBackup(file, passphrase + '!'));
  const header = JSON.parse(file);
  header.ciphertext = (header.ciphertext[0] === 'A' ? 'B' : 'A') + header.ciphertext.slice(1);
  await assert.rejects(decryptBackup(JSON.stringify(header), passphrase));
});
