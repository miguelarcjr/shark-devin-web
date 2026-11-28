import fs from 'node:fs';
import path from 'node:path';

export const APP_ROOT = process.cwd();
export const DATA_DIR = path.join(APP_ROOT, 'data');
export const DB_PATH = path.join(DATA_DIR, 'platform.db');
export const REPOS_DATA_DIR = path.join(DATA_DIR, 'repos');
export const SESSIONS_DATA_DIR = path.join(DATA_DIR, 'sessions');
export const SECRET_KEY_PATH = path.join(DATA_DIR, '.secret.key');

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(REPOS_DATA_DIR, { recursive: true });
  fs.mkdirSync(SESSIONS_DATA_DIR, { recursive: true });
}
