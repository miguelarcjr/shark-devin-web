import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SECRET_KEY_PATH } from './paths';

function getOrCreateMasterKey(keyPath = SECRET_KEY_PATH): Buffer {
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf-8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) return buf;
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex'), { encoding: 'utf-8', mode: 0o600 });
  return key;
}

export function encryptSecretValue(plaintext: string, keyPath = SECRET_KEY_PATH): string {
  const key = getOrCreateMasterKey(keyPath);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecretValue(payload: string, keyPath = SECRET_KEY_PATH): string {
  const parts = payload.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted secret payload');
  const [ivHex, tagHex, dataHex] = parts;
  const key = getOrCreateMasterKey(keyPath);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return decrypted.toString('utf8');
}

export function sha256Short(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
}

export function newId(prefix = ''): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const rand = crypto.randomBytes(3).toString('hex');
  return prefix ? `${prefix}_${stamp}_${rand}` : `${stamp}-${rand}`;
}
