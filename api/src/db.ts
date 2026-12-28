import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import mysql, { Pool } from 'mysql2/promise';

const envFilePath = resolve(__dirname, '..', '.env');

if (existsSync(envFilePath)) {
  process.loadEnvFile(envFilePath);
}

function readRequiredEnv(envName: string, allowEmpty = false): string {
  const envValue = process.env[envName];
  if (envValue === undefined || (!allowEmpty && envValue.trim() === '')) {
    throw new Error(`Missing required environment variable: ${envName}`);
  }
  return envValue;
}

const dbPortText = readRequiredEnv('DB_PORT');
const dbPort = Number(dbPortText);
if (!Number.isInteger(dbPort) || dbPort < 1 || dbPort > 65535) {
  throw new Error(`DB_PORT must be a valid port number, got "${dbPortText}"`);
}

export const clientDbPool: Pool = mysql.createPool({
  host: readRequiredEnv('DB_HOST'),
  port: dbPort,
  user: readRequiredEnv('DB_USER'),
  // Empty DB_PASSWORD is allowed for local MySQL accounts configured without a password.
  password: readRequiredEnv('DB_PASSWORD', true),
  database: readRequiredEnv('DB_NAME'),
  waitForConnections: true,
  connectionLimit: 10,
});
