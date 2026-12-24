const path = require('node:path');
const { createHash } = require('node:crypto');
const { sampleRGBA, dominantColors, colorProfile } = require('../palette.js');

function imageLibrary() {
  try { return require('sharp'); } catch {}
  return require(path.resolve(path.dirname(process.execPath), '../node_modules/sharp'));
}

async function measurePoster(bytes) {
  const { data, info } = await imageLibrary()(bytes).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const samples = sampleRGBA(data, info.width, info.height);
  const colors = dominantColors(samples).map(({hex, weight}) => [hex, weight]);
  if (!colors.length) throw new Error('图片没有可见像素');
  return { fingerprint:createHash('sha256').update(bytes).digest('hex'), colors, profile:colorProfile(samples) };
}
module.exports = { imageLibrary, measurePoster };
