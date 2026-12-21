/** Fails when something that looks like a secret is in the files browsers download. CI runs this. */
import { globSync, readFileSync } from 'node:fs';

const PATTERNS = {
  'Claude key': /sk-ant-[\w-]{10,}/,
  'AWS access key': /\b(AKIA|ASIA)[A-Z\d]{16}\b/,
  'Google client secret': /GOCSPX-[\w-]{10,}/,
  'Google API key': /\bAIza[\w-]{35}/,
  'Google token': /\bya29\.[\w-]{10,}|\b1\/\/0[\w-]{20,}/,
  'Zoho token': /\b1000\.[a-f\d]{32}\.[a-f\d]{32}\b/,
  'private key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  'database address': /mongodb(\+srv)?:\/\/[^"'`\s]*@/,
  'encrypted secret': /\bv1\.[\w-]{16}\.[\w-]{22}\.[\w-]+/,
  // The names alone mean that server code got into the page.
  'name of a server setting':
    /\b(MONGODB_URI|AUTH_SECRET|AUTH_GOOGLE_SECRET|ENCRYPTION_KEY|ANTHROPIC_API_KEY|ZOHO_CLIENT_SECRET)\b/,
};

const files = globSync('.next/static/**/*.{js,css,json,map}');
if (!files.length) {
  console.error('Nothing in .next/static. Run "npm run build" first.');
  process.exit(1);
}
let found = 0;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [what, pattern] of Object.entries(PATTERNS)) {
    if (!pattern.test(text)) continue;
    found++;
    console.error(`${what} in ${file}`); // never the match itself, because logs are public
  }
}
console.log(`Checked ${files.length} files.`);
process.exit(found ? 1 : 0);
