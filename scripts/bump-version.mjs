import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const newVersion = process.argv[2]?.replace(/^v/i, '').trim();
if (!newVersion || !/^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(newVersion)) {
  console.error('Usage: npm run version:bump -- <semver>  (example: npm run version:bump -- 0.2.0)');
  process.exit(1);
}

const pkgPaths = [
  path.join(ROOT, 'package.json'),
  path.join(ROOT, 'packages/shared/package.json'),
  path.join(ROOT, 'packages/server/package.json'),
  path.join(ROOT, 'packages/client/package.json'),
  path.join(ROOT, 'packages/desktop/package.json'),
];

for (const p of pkgPaths) {
  if (!fs.existsSync(p)) continue;
  const json = JSON.parse(fs.readFileSync(p, 'utf-8'));
  json.version = newVersion;
  fs.writeFileSync(p, `${JSON.stringify(json, null, 2)}\n`, 'utf-8');
  console.log(`Updated ${path.relative(ROOT, p)} -> ${newVersion}`);
}

const gradlePath = path.join(ROOT, 'packages/client/android/app/build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, 'utf-8');
  const codeMatch = gradle.match(/versionCode\s+(\d+)/);
  const nextCode = codeMatch ? Number(codeMatch[1]) + 1 : 2;
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${nextCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${newVersion}"`);
  fs.writeFileSync(gradlePath, gradle, 'utf-8');
  console.log(`Updated Android build.gradle -> versionName "${newVersion}", versionCode ${nextCode}`);
}

console.log(`\nNext steps to publish live update v${newVersion}:`);
console.log(`  git add -A && git commit -m "chore(release): bump version to v${newVersion}"`);
console.log(`  git tag v${newVersion} && git push origin main --tags\n`);
