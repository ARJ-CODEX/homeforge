/* Patch the Capacitor-generated Android project — A.R.J.
   HomeForge is fully offline: remove the template INTERNET permission,
   force cleartext off, disable Android backup / device-transfer of the
   on-device data (allowBackup plus extraction rules, so household data
   is not silently copied to cloud backup or a new device), and stamp
   versionName/versionCode from mobile/package.json so the APK version
   can never drift from the app. */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));
const [maj, min, pat] = pkg.version.split('.').map(Number);
const versionCode = maj * 10000 + min * 100 + pat;
const manifestPath = join(here, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const gradlePath = join(here, '..', 'android', 'app', 'build.gradle');
if (!existsSync(manifestPath) || !existsSync(gradlePath)) {
  console.error('Android project not generated yet — run cap add android first.');
  process.exit(1);
}
let manifest = readFileSync(manifestPath, 'utf8');
manifest = manifest.replace(/\s*<uses-permission[^>]*android\.permission\.INTERNET[^>]*\/>/g, '');
manifest = manifest.replace(/android:usesCleartextTraffic="true"/g, 'android:usesCleartextTraffic="false"');
if (!manifest.includes('usesCleartextTraffic')) {
  manifest = manifest.replace('<application', '<application android:usesCleartextTraffic="false"');
}
manifest = manifest.replace(/android:allowBackup="true"/g, 'android:allowBackup="false"');
if (!manifest.includes('allowBackup')) {
  manifest = manifest.replace('<application', '<application android:allowBackup="false"');
}
if (!manifest.includes('dataExtractionRules')) {
  manifest = manifest.replace('<application',
    '<application android:dataExtractionRules="@xml/data_extraction_rules"');
}
if (!manifest.includes('fullBackupContent')) {
  manifest = manifest.replace('<application',
    '<application android:fullBackupContent="@xml/full_backup_content"');
}
writeFileSync(manifestPath, manifest);
// Exclude every domain from cloud backup and device-to-device transfer.
const xmlDir = join(here, '..', 'android', 'app', 'src', 'main', 'res', 'xml');
mkdirSync(xmlDir, { recursive: true });
const excludes = ['root', 'file', 'database', 'sharedpref', 'external']
  .map(d => '    <exclude domain="' + d + '" path="."/>').join('\n');
writeFileSync(join(xmlDir, 'data_extraction_rules.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules>\n' +
  '  <cloud-backup>\n' + excludes + '\n  </cloud-backup>\n' +
  '  <device-transfer>\n' + excludes + '\n  </device-transfer>\n' +
  '</data-extraction-rules>\n');
writeFileSync(join(xmlDir, 'full_backup_content.xml'),
  '<?xml version="1.0" encoding="utf-8"?>\n<full-backup-content>\n' +
  excludes + '\n</full-backup-content>\n');
let gradle = readFileSync(gradlePath, 'utf8');
gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode ' + versionCode)
  .replace(/versionName\s+"[^"]*"/, 'versionName "' + pkg.version + '"');
writeFileSync(gradlePath, gradle);
console.log('Android project patched: no INTERNET, cleartext off, backup off, version', pkg.version, '(' + versionCode + ')');
