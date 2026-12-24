const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { paletteDistance, colorProfile, profileDistance, paletteProfile } = require('../palette.js');

// Load the same classic scripts and shared bindings as index.html, without a DOM.
const page = vm.createContext({filmData:require('../film-data.js')});
for (const file of ['films.js','palette.js','catalog.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),page,{filename:file});
}
const {films,bundledVersions,rankFilms} = vm.runInContext('({films,bundledVersions,rankFilms})',page);
const {matchInput,featureDeficit} = page;
const color = (hex,weight=1) => ({hex,weight});

test('weighted transport can reassign a greedy first pair, split areas and ignore empty swatches', () => {
  const a = color('#333333'), b = color('#666666'), c = color('#555555'), d = color('#AAAAAA');
  // The closest pair b-c would leave a-d. The optimum instead sends all of a to c.
  const expected = .5*paletteDistance([a],[c]) + .5*paletteDistance([b],[d]);
  assert.ok(Math.abs(paletteDistance([b,a],[c,d]) - expected) < 1e-8);
  const split = [color(a.hex,3),color(b.hex,1),color('#FFFFFF',0)];
  const cost = .5*paletteDistance([a],[c]) + .25*paletteDistance([a],[d]) + .25*paletteDistance([b],[d]);
  assert.ok(Math.abs(paletteDistance(split,[d,c]) - cost) < 1e-8);
  assert.ok(Math.abs(paletteDistance([c,d],split) - cost) < 1e-8);
});

test('alpha, neutral pixels and shadow hue are handled independently of the displayed swatches', () => {
  const green = colorProfile([[25,60,32,1]]);
  const gray = colorProfile([[50,50,50,1]]);
  assert.deepEqual(green,colorProfile([[25,60,32,.5],[255,0,0,0]]));
  assert.equal(gray.shadows.reduce((a,b)=>a+b),0);
  assert.equal(profileDistance(green,green),0);
  assert.ok(profileDistance(green,gray) > profileDistance(gray,green));
  const palette = [color('#252F29')];
  const [best] = rankFilms(palette,[{id:-2,palette,profile:gray},{id:-1,palette,profile:green}],green);
  assert.equal(best.movie.id,-1);
  assert.equal(best.distance,0);
  assert.equal(rankFilms([],films).length,0);
});

test('the closest version wins and each film appears once, including non-default editions', () => {
  for (const film of films) {
    const wide = bundledVersions.get(film.id).filter(asset=>asset.wide);
    for (const asset of wide.length ? wide : [film]) {
      const ranked = rankFilms(asset.palette,films,asset.profile);
      assert.equal(ranked.length,films.length);
      assert.equal(new Set(ranked.map(item=>item.movie.id)).size,films.length);
      assert.equal(ranked[0].movie.version,asset.version,asset.poster);
      assert.equal(ranked[0].distance,0,asset.poster);
      assert.equal(ranked[0].limited,false,asset.poster);
    }
  }
});

test('broad white, black and gray fields do not outweigh a contrasting subject', () => {
  for (const background of ['#FFFFFF','#000000','#808080']) {
    const photo = [color(background,65),color('#FF9612',35)];
    const candidates = [
      {id:-2,palette:[color(background,65),color('#AE2920',35)]},
      {id:-1,palette:[color(background,46),color('#F89116',54)]}
    ];
    const [best,other] = rankFilms(photo,candidates);
    assert.equal(best.movie.id,-1);
    assert.equal(best.limited,false);
    assert.equal(other.limited,true);
    assert.deepEqual(photo,[color(background,65),color('#FF9612',35)]);
  }
  const mono = matchInput([color('#111111',75),color('#EAEAEA',25)]);
  assert.equal(mono.colors[0].weight,.75);
  assert.equal(mono.colors[1].weight,.25);
});

test('teal cannot cover a vivid green, and a very small patch only gives partial credit', () => {
  const photo = matchInput([color('#444444',87),color('#33721C',13)]);
  const deficit = (green,other) => featureDeficit(photo.features,
    paletteProfile([color('#444444',87),color('#33721C',green),color('#308682',other)]).tones);
  assert.equal(deficit(0,13).missingColor,'#33721C');
  assert.ok(deficit(0,13).penalty > deficit(2,11).penalty);
  assert.ok(deficit(2,11).penalty > deficit(13,0).penalty);
  assert.equal(deficit(13,0).penalty,0);
});

test('both screenshot palettes return references, and the orange subject outranks a matching white field', () => {
  const food = [color('#AFC9C8',37),color('#A15B4F',23),color('#1E2324',18),color('#33721C',13),color('#544235',9)];
  const orange = [color('#FDFAF8',59),color('#FCAE4A',18),color('#F67D17',11),color('#FD9A29',10),color('#7C432B',2)];
  const [first] = rankFilms(food,films);
  assert.ok(first.limited);
  assert.equal(first.missingColor,'#33721C');
  const [second] = rankFilms(orange,films);
  assert.ok(second.limited);
  assert.ok(second.movie.palette.some(c=>c.weight>.2 && paletteDistance([c],[color('#FD9A29')])<25));
  assert.equal(second.missingColor,null);
});

test('dark green and cream / green sample palettes retain their characteristic hues', () => {
  const forest = [color('#131714',32),color('#202C24',31),color('#254431',18),color('#3E473E',12),color('#6E7B64',6)];
  const cream = [color('#DCD6C0',46),color('#172C1F',24),color('#928471',12),color('#AB6D35',10),color('#DCBE78',7)];
  for (const palette of [forest,cream]) {
    const [best] = rankFilms(palette,films);
    const profile = best.movie.profile;
    assert.ok(profile.shadows[5] > .02, 'missing the dark green component');
    if (palette === cream) assert.ok(profile.lights[3] > .1, 'missing warm highlights');
    assert.equal(rankFilms([...palette].reverse(),films)[0].movie.version,best.movie.version);
  }
  const [fallback] = rankFilms(cream,[{id:-1,palette:cream}],paletteProfile(cream));
  assert.equal(fallback.distance,0);
});
