const fs = require('fs');
const path = require('path');

const releaseDir = path.resolve(__dirname, '..', 'release');
if (!fs.existsSync(releaseDir)) {
  process.exit(0);
}

for (const entry of fs.readdirSync(releaseDir)) {
  if (/^AuraBeat-Setup-.*\.exe(\.blockmap)?$/i.test(entry) ||
      entry === 'latest.yml' ||
      entry === 'win-unpacked' ||
      entry === 'builder-debug.yml' ||
      entry === 'builder-effective-config.yaml') {
    const full = path.join(releaseDir, entry);
    fs.rmSync(full, { recursive: true, force: true });
    console.log(`[clean-release] Removed old artifact: ${entry}`);
  }
}

