import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const manifestPath = 'dist/manifest.json';
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.version = pkg.version;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

mkdirSync('release', { recursive: true });
const zip = `release/decaid-filter3-skin.zip`;
rmSync(zip, { force: true });
execFileSync('zip', ['-qr', `../${zip}`, '.'], { cwd: 'dist', stdio: 'inherit' });
console.log(`Packaged ${zip} (version ${pkg.version})`);
