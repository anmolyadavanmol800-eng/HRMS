// Backend settings: backend/.env (a .env in the project folder is read too). Values already set by the host (Render) always win.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [path.join(backendDir, '.env'), path.resolve(backendDir, '..', '.env')];
for (const f of files) dotenv.config({ path: f });

/** The file a generated JWT_SECRET is written to (the existing one, else backend/.env). */
export const envFile = files.find((f) => fs.existsSync(f)) || files[0];
