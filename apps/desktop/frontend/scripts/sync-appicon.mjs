import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const frontendDir = resolve(scriptDir, '..');
const repoRoot = resolve(frontendDir, '..', '..', '..');
const sourcePath = resolve(repoRoot, 'build', 'appicon.png');
const publicDir = resolve(frontendDir, 'public');
const targetPath = resolve(publicDir, 'favicon.png');

if (!existsSync(sourcePath)) {
  throw new Error(`Missing app icon: ${sourcePath}`);
}

mkdirSync(publicDir, { recursive: true });
copyFileSync(sourcePath, targetPath);
