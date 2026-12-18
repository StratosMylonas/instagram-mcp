import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Directory that contains package.json.
 * src/config -> project root, and dist/config -> project root after compilation.
 */
export const projectRoot = path.resolve(moduleDir, '..', '..');

let loaded = false;

/** Load the project-root .env without overriding variables already set by the process. */
export function loadDotenv(): void {
  if (loaded) {
    return;
  }
  loaded = true;
  dotenv.config({ path: path.join(projectRoot, '.env') });
}

loadDotenv();
