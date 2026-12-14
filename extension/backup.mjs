import { normalizeAccountRecord } from './otp.mjs';

const format = 'totp-backup';
const version = 1;
const iterations = 600000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const additionalData = encoder.encode(format + ':' + version);
export const maxBackupBytes = 20 * 1024 * 1024;

function encode64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function decode64(value) {
  if (typeof value !== 'string') throw new Error();
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

async function deriveKey(password, salt, usage) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

export async function encryptBackup(records, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, 'encrypt');
  const plaintext = encoder.encode(JSON.stringify(records.map(normalizeAccountRecord)));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, plaintext);
  return JSON.stringify({ format, version, salt: encode64(salt), iv: encode64(iv), ciphertext: encode64(ciphertext) });
}

export async function decryptBackup(text, password) {
  let header;
  try {
    header = JSON.parse(text);
  } catch {
    throw new Error('文件不是有效的双重验证码备份。');
  }
  if (header?.format !== format) throw new Error('请选择双重验证码扩展导出的备份文件。');
  if (header.version !== version) throw new Error('当前扩展不支持此备份版本。');

  let salt, iv, ciphertext;
  try {
    salt = decode64(header.salt);
    iv = decode64(header.iv);
    ciphertext = decode64(header.ciphertext);
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) throw new Error();
  } catch {
    throw new Error('备份文件内容不完整或已损坏。');
  }

  const key = await deriveKey(password, salt, 'decrypt');
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, ciphertext);
  } catch {
    throw new Error('密码不正确，或备份内容已损坏。');
  }

  try {
    const records = JSON.parse(decoder.decode(plaintext));
    if (!Array.isArray(records)) throw new Error();
    return records.map(normalizeAccountRecord);
  } catch {
    throw new Error('备份包含无效的账号记录。');
  }
}

function accountIdentity({ site, account, secret, algorithm, period }) {
  return JSON.stringify([site, account, secret, algorithm, period]);
}

export function newBackupRecords(existing, restored) {
  const known = new Set(existing.map(accountIdentity));
  return restored.filter((record) => {
    const identity = accountIdentity(record);
    if (known.has(identity)) return false;
    known.add(identity);
    return true;
  });
}
