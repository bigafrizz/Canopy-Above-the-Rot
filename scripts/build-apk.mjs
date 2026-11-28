import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT, 'packages/client/android');
const RELEASE_DIR = path.join(ROOT, 'release');

// Auto-create local.properties from standard Windows/macOS/Linux Android SDK env if missing
const localProps = path.join(ANDROID_DIR, 'local.properties');
if (!fs.existsSync(localProps)) {
  const candidate =
    process.env.ANDROID_HOME ||
    process.env.ANDROID_SDK_ROOT ||
    (process.platform === 'win32' && process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk')
      : '');
  if (candidate && fs.existsSync(candidate)) {
    const escaped = candidate.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
    fs.writeFileSync(localProps, `sdk.dir=${escaped}\n`, 'utf-8');
    console.log(`Configured Android SDK path in local.properties: ${candidate}`);
  }
}

console.log('1/3 Syncing web build to Capacitor Android...');
execSync('npm run cap:sync', { cwd: ROOT, stdio: 'inherit' });

console.log('2/3 Compiling Android Tablet APK via Gradle...');
const gradleCmd = process.platform === 'win32' ? 'gradlew.bat assembleDebug' : './gradlew assembleDebug';
execSync(gradleCmd, { cwd: ANDROID_DIR, stdio: 'inherit' });

const apkSrc = path.join(ANDROID_DIR, 'app/build/outputs/apk/debug/app-debug.apk');
if (!fs.existsSync(apkSrc)) {
  throw new Error(`Expected APK not found at ${apkSrc}`);
}

fs.mkdirSync(RELEASE_DIR, { recursive: true });
const apkDest = path.join(RELEASE_DIR, 'Canopy-Above-the-Rot-Android.apk');
fs.copyFileSync(apkSrc, apkDest);
const sizeMb = (fs.statSync(apkDest).size / (1024 * 1024)).toFixed(2);
console.log(`3/3 Built Android APK successfully: ${apkDest} (${sizeMb} MB)`);
