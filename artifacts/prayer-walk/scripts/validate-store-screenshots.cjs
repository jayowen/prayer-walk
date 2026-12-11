#!/usr/bin/env node
// Structural gate only: a human must verify native fidelity, privacy and rights.
const fs = require('node:fs');
const path = require('node:path');

const folder = process.argv[2];
const names = [
  '01-coverage-map.png',
  '02-active-walk.png',
  '03-prayer-prompts.png',
  '04-walk-summary.png',
  '05-passages.png',
  '06-profile.png',
];
if (!folder) {
  console.error('Usage: node validate-store-screenshots.cjs <native-png-directory>');
  process.exit(2);
}
let failed = false;
for (const name of names) {
  const file = path.join(folder, name);
  try {
    const data = fs.readFileSync(file);
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (data.length < 33 || !data.subarray(0, 8).equals(pngSignature) ||
        data.toString('ascii', 12, 16) !== 'IHDR') {
      throw new Error('not a valid PNG header');
    }
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    const bitDepth = data[24];
    const colorType = data[25];
    if (width !== 1320 || height !== 2868) {
      throw new Error(`expected 1320x2868, got ${width}x${height}`);
    }
    if (![0, 2].includes(colorType) || bitDepth !== 8) {
      throw new Error(`PNG color type ${colorType}/depth ${bitDepth} may contain transparency or be incompatible; export opaque RGB`);
    }
    if (data.includes(Buffer.from('tRNS'))) {
      throw new Error('PNG contains a transparency chunk');
    }
    console.log(`OK ${name}: ${width}x${height}, opaque PNG header`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${name}: ${error.message}`);
  }
}
if (failed) process.exit(1);
console.log('Structural checks passed. Native fidelity, privacy and rights still require human review.');