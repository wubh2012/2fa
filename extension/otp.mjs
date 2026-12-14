const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const algorithms = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' };

export function normalizeSecret(input) {
  const cleaned = input.replace(/\s/g, '');
  const match = /^([A-Za-z2-7]+)(=*)$/.exec(cleaned);
  if (!match) throw new Error('请输入有效的 Base32 密钥。');

  const [, rawSymbols, padding] = match;
  const symbols = rawSymbols.toUpperCase();
  const finalLength = symbols.length % 8;
  const paddingLength = { 0: 0, 2: 6, 4: 4, 5: 3, 7: 1 }[finalLength];
  const unusedBits = (symbols.length * 5) % 8;
  const lastValue = alphabet.indexOf(symbols[symbols.length - 1]);
  if (
    paddingLength === undefined ||
    (padding.length && padding.length !== paddingLength) ||
    (lastValue & ((1 << unusedBits) - 1))
  ) {
    throw new Error('密钥的 Base32 长度或填充无效，请核对后重试。');
  }
  return symbols;
}

export function normalizeAccountRecord(record) {
  if (!record || typeof record.site !== 'string' || !record.site.trim() ||
      typeof record.account !== 'string' || typeof record.secret !== 'string' ||
      typeof record.algorithm !== 'string' || !Object.prototype.hasOwnProperty.call(algorithms, record.algorithm) ||
      !Number.isSafeInteger(record.period) || record.period < 1 ||
      !Number.isSafeInteger(record.createdAt) || record.createdAt < 0) {
    throw new Error('账号记录无效。');
  }
  const { site, account, secret, algorithm, period, createdAt } = record;
  return { site, account, secret: normalizeSecret(secret), algorithm, period, createdAt };
}

function secretBytes(secret) {
  const bytes = new Uint8Array(Math.floor(secret.length * 5 / 8));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const symbol of secret) {
    buffer = (buffer << 5) | alphabet.indexOf(symbol);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = buffer >> bits;
      buffer &= (1 << bits) - 1;
    }
  }
  return bytes;
}

export function parseOtpUri(value) {
  const source = value.trim();
  if (/^otpauth-migration:/i.test(source)) {
    throw new Error('请选择网站设置双重验证时显示的二维码。此二维码用于迁移验证器账号。');
  }
  if (!/^otpauth:/i.test(source)) {
    throw new Error('二维码未包含身份验证器的设置链接。');
  }

  // Older Chromium versions treat the authority of this custom scheme as part of the path.
  const uri = /^otpauth:\/\/(totp|hotp)\/([^?#]*)(?:\?([^#]*))?$/i.exec(source);
  if (!uri) throw new Error('二维码中的验证器设置链接无效。');
  const [, type, encodedLabel, query] = uri;
  if (type.toLowerCase() === 'hotp') {
    throw new Error('此二维码使用计数器验证码（HOTP），请选择六位动态验证码（TOTP）。');
  }

  const params = new URLSearchParams(query ?? '');
  if ((params.get('digits') ?? '6') !== '6') throw new Error('仅支持六位验证码。');
  const algorithm = (params.get('algorithm') ?? 'SHA1').toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(algorithms, algorithm)) throw new Error('二维码中的验证码算法不受支持。');
  const periodText = params.get('period') ?? '30';
  const period = Number(periodText);
  if (!/^[0-9]+$/.test(periodText) || !Number.isSafeInteger(period) || period < 1) {
    throw new Error('二维码中的验证码有效期无效。');
  }

  let label;
  try {
    label = decodeURIComponent(encodedLabel).trim();
  } catch {
    throw new Error('二维码中的账号名称无法读取。');
  }
  const separator = label.indexOf(':');
  const labelIssuer = separator === -1 ? '' : label.slice(0, separator).trim();
  const account = label.slice(separator + 1).trim();
  if (!account) throw new Error('二维码缺少账号名称。');
  const site = params.get('issuer')?.trim() || labelIssuer || account;
  return {
    site,
    account: site === account && !labelIssuer && !params.get('issuer')?.trim() ? '' : account,
    secret: normalizeSecret(params.get('secret') ?? ''),
    algorithm,
    period
  };
}

export function importOtpKey(secret, algorithm) {
  return crypto.subtle.importKey(
    'raw',
    secretBytes(normalizeSecret(secret)),
    { name: 'HMAC', hash: algorithms[algorithm] },
    false,
    ['sign']
  );
}

export function timeWindow(timeMs, period) {
  const counter = Math.floor(timeMs / 1000 / period);
  const seconds = timeMs / 1000 - counter * period;
  return { counter, remaining: period - seconds };
}

export async function generateOtp(key, counter, digits = 6) {
  const message = new DataView(new ArrayBuffer(8));
  message.setBigUint64(0, BigInt(counter));
  const mac = await crypto.subtle.sign('HMAC', key, message);
  const offset = new Uint8Array(mac)[mac.byteLength - 1] & 0x0f;
  const value = new DataView(mac).getUint32(offset) & 0x7fffffff;
  return String(value % 10 ** digits).padStart(digits, '0');
}
