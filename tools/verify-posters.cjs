const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const rows = require('../film-data.js');
const { measurePoster } = require('./poster-colors.cjs');

async function verify() {
  const folder = path.resolve(__dirname, '../posters');
  const files = new Set();
  const writeProfiles = process.argv.includes('--write-profiles');
  const serialize = () => rows.map(row => '  ' + JSON.stringify(row)).join(',\n');
  const original = serialize();
  let profiles = 0;
  for (const row of rows) {
    const versions = new Set();
    const hasWide = row.wide || row.alternates?.some(asset => asset.wide);
    for (const asset of [row, ...row.alternates || []]) {
      const file = asset.file || row.id + '.jpg';
      const measured = await measurePoster(await fs.readFile(path.join(folder, file)));
      assert.equal(measured.fingerprint, asset.fingerprint, file);
      assert.deepEqual(measured.colors, asset.colors, file);
      if (asset.wide || (!hasWide && asset === row) || asset.profile) {
        if (writeProfiles) asset.profile = measured.profile;
        else assert.deepEqual(measured.profile, asset.profile, file+' 色彩分布');
        profiles++;
      }
      assert.equal(asset.colors.length, 5, file);
      assert.ok(Math.abs(asset.colors.reduce((sum, c) => sum + c[1], 0) - 1) < 1e-8, file);
      assert.ok(!versions.has(asset.fingerprint), '重复海报版本 '+file);
      versions.add(asset.fingerprint);
      files.add(file);
    }
  }
  assert.deepEqual(files, new Set((await fs.readdir(folder)).filter(f => f.endsWith('.jpg'))));
  if (writeProfiles) {
    const file = path.resolve(__dirname, '../film-data.js');
    const source = (await fs.readFile(file, 'utf8')).replace(/\r\n/g,'\n');
    assert.ok(source.includes(original), '片库格式或内容已变化，请检查后重试');
    await fs.writeFile(file, source.replace(original, () => serialize()));
  }
  console.log('已核验 '+rows.length+' 部影片、'+files.size+' 张海报的文件指纹、五色及占比，'
    + (writeProfiles ? '已生成' : '已核验') + profiles+' 份色彩分布。');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
