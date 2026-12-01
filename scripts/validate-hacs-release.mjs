import { readFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const hacs = JSON.parse(await readFile(resolve(root, 'hacs.json'), 'utf8'));
const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const readme = await readFile(resolve(root, 'README.md'), 'utf8');

if (typeof hacs.filename !== 'string' || !hacs.filename.endsWith('.js')) {
  throw new Error('hacs.json must declare the dashboard JavaScript filename');
}
const bundle = resolve(root, 'dist', hacs.filename);
await access(bundle);
const bundleText = await readFile(bundle, 'utf8');
if (!bundleText.includes('three-floorplan-card')) {
  throw new Error(`Built bundle ${hacs.filename} does not register the floorplan card`);
}
if (!readme.includes(`/hacsfiles/ha_3d_floormap/${hacs.filename}`)) {
  throw new Error('README resource URL does not match the HACS bundle filename');
}
if (!packageJson.version || !hacs.name) {
  throw new Error('package.json version and hacs.json name are required for release validation');
}

console.log(`HACS dashboard release assets validated: ${hacs.filename}`);
