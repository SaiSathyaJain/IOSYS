// Rebuilds the local IOSYS 2.0 test database from a fresh copy of production.
//
//   cd server
//   node scripts/reset-v2-db.mjs          (stop `npm run dev:v2` first)
//
// 1. Exports the production D1 database (read-only — production is not changed)
// 2. Loads it into .wrangler/v2-state (used by `npm run dev:v2`)
// 3. Applies schema.sql and migrations/iosys2_teams.sql
// 4. Deletes the copied push subscriptions, so local testing can never send
//    notifications to real team members' phones
//
// Needs Node 22.5+ (node:sqlite) and Wrangler signed in to the production account.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DB_NAME = 'inward-outward-db';
const STATE = '.wrangler/v2-state';
const EXPORT = '.wrangler/v2-prod-export.sql';

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });

console.log('1/4  Exporting production (read-only)…');
run(`npx wrangler d1 export ${DB_NAME} --remote --output=${EXPORT}`);

console.log('2/4  Creating an empty local test database…');
fs.rmSync(STATE, { recursive: true, force: true });
run(`npx wrangler d1 execute ${DB_NAME} --local --persist-to=${STATE} --command "SELECT 1"`);
const find = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
    d.isDirectory() ? find(path.join(dir, d.name)) : d.name.endsWith('.sqlite') ? [path.join(dir, d.name)] : []);
const [file] = find(STATE);
if (!file) throw new Error(`No local database file found under ${STATE}`);

// Loading through Wrangler times out on a file this size, so write it directly.
console.log('3/4  Loading the copy, schema and 2.0 migration…');
const db = new DatabaseSync(file);
db.exec(fs.readFileSync(EXPORT, 'utf8'));
db.exec(fs.readFileSync('schema.sql', 'utf8'));
db.exec(fs.readFileSync('migrations/iosys2_teams.sql', 'utf8'));

console.log('4/4  Removing copied push subscriptions…');
db.exec('DELETE FROM push_subscriptions');

const count = (sql) => db.prepare(sql).get().n;
console.log(`\nDone: ${count('SELECT COUNT(*) n FROM inward')} entries, ` +
    `${count('SELECT COUNT(*) n FROM inward_teams')} team rows, ${count('SELECT COUNT(*) n FROM teams')} teams.`);
db.close();
fs.rmSync(EXPORT, { force: true });
