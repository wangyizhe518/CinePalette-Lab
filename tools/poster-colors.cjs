const path = require('node:path');
const { createHash } = require('node:crypto');
const { sampleRGBA, dominantColors } = require('../palette.js');

function imageLibrary() {
  try { return require('sharp'); } catch {}
  return require(path.resolve(path.dirname(process.execPath), '../node_modules/sharp'));
}

async function measurePoster(bytes) {
  const { data, info } = await imageLibrary()(bytes).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const colors = dominantColors(sampleRGBA(data, info.width, info.height)).map(({hex, weight}) => [hex, weight]);
  if (!colors.length) throw new Error('图片没有可见像素');
  return { fingerprint:createHash('sha256').update(bytes).digest('hex'), colors };
}
module.exports = { imageLibrary, measurePoster };
