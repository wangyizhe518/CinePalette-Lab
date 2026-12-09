const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const rows = require('../film-data.js');
const { measurePoster } = require('./poster-colors.cjs');

async function verify() {
  const folder = path.resolve(__dirname, '../posters');
  const files = new Set();
  for (const row of rows) {
    const versions = new Set();
    for (const asset of [row, ...row.alternates || []]) {
      const file = asset.file || row.id + '.jpg';
      const measured = await measurePoster(await fs.readFile(path.join(folder, file)));
      assert.equal(measured.fingerprint, asset.fingerprint, file);
      assert.deepEqual(measured.colors, asset.colors, file);
      assert.equal(asset.colors.length, 5, file);
      assert.ok(Math.abs(asset.colors.reduce((sum, c) => sum + c[1], 0) - 1) < 1e-8, file);
      assert.ok(!versions.has(asset.fingerprint), '重复海报版本 '+file);
      versions.add(asset.fingerprint);
      files.add(file);
    }
  }
  assert.deepEqual(files, new Set((await fs.readdir(folder)).filter(f => f.endsWith('.jpg'))));
  console.log('已核验 '+rows.length+' 部影片、'+files.size+' 张海报的文件指纹、五色及占比。');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
