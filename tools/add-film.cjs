// Desktop maintenance tool. Public pages never load this file or the API token.
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { medianCut } = require('../palette.js');

const root = path.resolve(__dirname, '..');
const dataFile = path.join(root, 'film-data.js');

function imageLibrary() {
  try { return require('sharp'); } catch {}
  try { return require(path.resolve(path.dirname(process.execPath), '../node_modules/sharp')); } catch {}
  throw new Error('添加影片需要图像处理工具。在项目目录运行 npm install 后重试。');
}

function readToken() {
  if (process.env.TMDB_READ_ACCESS_TOKEN) return process.env.TMDB_READ_ACCESS_TOKEN;
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return '';
  const line = fs.readFileSync(file, 'utf8').match(/^\s*TMDB_READ_ACCESS_TOKEN\s*=\s*(.*)$/m);
  return line?.[1].trim().replace(/^['"]|['"]$/g, '') || '';
}

function readRows() {
  delete require.cache[require.resolve(dataFile)];
  return require(dataFile);
}

async function imageAndColors(blob) {
  const sharp = imageLibrary();
  const input = sharp(blob, {limitInputPixels: 10000000});
  const info = await input.metadata();
  if (!info.width || info.height <= info.width) throw new Error('未获得有效的竖版海报。');
  const jpeg = await input.rotate().jpeg({ quality: 92 }).toBuffer();
  const { data, info: sample } = await sharp(jpeg).resize(90, 90, { fit: 'inside' })
    .removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const pixels = [];
  for (let i = 0; i < data.length; i += sample.channels) pixels.push([data[i], data[i+1], data[i+2]]);
  const colors = medianCut(pixels).map(({ hex, weight }) => [hex, +weight.toFixed(8)]);
  return { jpeg, colors };
}

function save(row, jpeg) {
  const lock = path.join(root, '.film-import.lock');
  const handle = fs.openSync(lock, 'wx');
  const tmp = path.join(root, '.film-import-' + randomUUID() + '.tmp');
  const poster = path.join(root, 'posters', row.id + '.jpg');
  let created = false;
  try {
    const rows = readRows();
    if (rows.some(film => film.id === row.id)) throw new Error('该影片已收录。');
    const data = [...rows, row].map(film => '  ' + JSON.stringify(film)).join(',\n');
    fs.writeFileSync(tmp, '// Bundled film data; colors are measured from posters/<id>.jpg.\nconst filmData = [\n'
      + data + '\n];\nif (typeof module !== "undefined") module.exports = filmData;\n', {flag:'wx'});
    fs.writeFileSync(poster, jpeg, {flag:'wx'});
    created = true;
    fs.renameSync(tmp, dataFile);
  } catch (error) {
    if (created) fs.unlinkSync(poster);
    throw error;
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    fs.closeSync(handle);
    fs.unlinkSync(lock);
  }
}

async function main() {
  let hide = false;
  const output = new Writable({write(chunk, _, done) { if (!hide) process.stdout.write(chunk); done(); }});
  const rl = createInterface({input:process.stdin, output, terminal:!!process.stdin.isTTY, historySize:0});
  try {
    const input = (await rl.question('TMDB 影片编号或影片网址：')).trim();
    const match = input.match(/^(?:https:\/\/(?:www\.)?themoviedb\.org\/movie\/)?(\d+)(?:-[^/?#]+)?(?:[/?#].*)?$/);
    const id = Number(match?.[1]);
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('请输入有效的 TMDB 影片编号。');
    const old = readRows().find(film => film.id === id);
    if (old) { console.log('已收录《' + old.title + '》，无需重复添加。'); return; }
    const award = (await rl.question('获奖年份和奖名，例如「2023 戛纳金棕榈奖」：')).trim();
    const url = new URL((await rl.question('请粘贴能核实这次获奖的官方网站链接：')).trim());
    if (!award || url.protocol !== 'https:' || url.username || url.password) throw new Error('请填写奖名和有效的 HTTPS 网址。');
    let token = readToken();
    if (!token) {
      process.stdout.write('粘贴 TMDB API Read Access Token 后回车（输入隐藏，仅本次使用）：');
      hide = true;
      try { token = (await rl.question('')).trim(); } finally { hide = false; process.stdout.write('\n'); }
    }
    if (!token) throw new Error('缺少 TMDB 读取凭证。');
    const res = await fetch('https://api.themoviedb.org/3/movie/' + id + '?language=zh-CN', {
      headers:{Authorization:'Bearer ' + token}, signal:AbortSignal.timeout(25000),
    });
    if (!res.ok) throw new Error('TMDB 资料请求失败，状态码 ' + res.status);
    const movie = await res.json();
    if (movie.id !== id || !/^\/[\w-]+\.(jpg|png|webp)$/i.test(movie.poster_path) || !/^\d{4}-/.test(movie.release_date)) {
      throw new Error('该影片缺少有效的上映年份或海报。');
    }
    const title = movie.title || movie.original_title;
    const year = Number(movie.release_date.slice(0,4));
    console.log('将收录《' + title + '》(' + year + ')，奖项为「' + award + '」。');
    if ((await rl.question('确认添加？输入 Y 后回车：')).trim().toLowerCase() !== 'y') return;
    const img = await fetch('https://image.tmdb.org/t/p/w500' + movie.poster_path, {signal:AbortSignal.timeout(25000)});
    if (!img.ok) throw new Error('下载海报失败，状态码 ' + img.status);
    const { jpeg, colors } = await imageAndColors(Buffer.from(await img.arrayBuffer()));
    save({id, title, originalTitle:movie.original_title, year, award, awardUrl:url.href, posterPath:movie.poster_path, colors}, jpeg);
    console.log('已保存影片、真实海报及五色。刷新网页即可看到。');
  } finally { rl.close(); }
}
main().catch(error => {console.error('未完成添加：' + error.message);process.exitCode=1;});
