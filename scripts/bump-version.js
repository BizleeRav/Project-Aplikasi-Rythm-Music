const fs = require('fs');
const path = require('path');

const newVersion = (process.argv[2] || '').trim().replace(/^v/i, '');
const notes = process.argv.slice(3).join(' ').trim();

if (!newVersion || !/^\d+\.\d+\.\d+/.test(newVersion)) {
  console.error('Usage: node scripts/bump-version.js <newVersion> [notes]');
  console.error('Example: node scripts/bump-version.js 1.0.1 "Perbaikan sinkronisasi beatmap"');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const pkgPath = path.join(root, 'package.json');
const verPath = path.join(root, 'public', 'version.json');

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
pkg.version = newVersion;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

const ver = JSON.parse(fs.readFileSync(verPath, 'utf8'));
ver.version = newVersion;
ver.desktop = ver.desktop || {};
ver.desktop.version = newVersion;
if (notes) ver.desktop.notes = notes;

ver.android = ver.android || {};
ver.android.versionCode = (Number(ver.android.versionCode) || 1) + 1;
ver.android.versionName = newVersion;
ver.android.apkUrl = 'https://github.com/BizleeRav/Project-Aplikasi-Rythm-Music/releases/latest/download/AuraBeat.apk';
if (notes) ver.android.notes = notes;

fs.writeFileSync(verPath, JSON.stringify(ver, null, 2) + '\n', 'utf8');

console.log(`Updated AuraBeat to v${newVersion} (Android versionCode=${ver.android.versionCode})`);

