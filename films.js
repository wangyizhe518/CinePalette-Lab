// The early Oscars held two ceremonies in 1930; their archive URLs use edition + 1928.
const catalogRows = typeof module !== 'undefined' ? require('./film-data.js') : filmData;
const films = catalogRows.map(row => {
  const archiveYear = row.edition ? row.edition + 1928 : null;
  const ceremony = row.edition >= 3 && row.edition <= 5 ? archiveYear - 1 : archiveYear;
  return {
    id: row.id, title: row.title, originalTitle: row.originalTitle, year: row.year,
    edition: row.edition, ceremony,
    award: row.award || `第${row.edition}届奥斯卡 · 最佳影片`,
    awardUrl: row.awardUrl || `https://www.oscars.org/oscars/ceremonies/${archiveYear}`,
    poster_path: row.posterPath,
    poster: './posters/' + row.id + '.jpg',
    palette: row.colors.map(([hex, weight]) => ({hex, weight})),
  };
});

if (typeof module !== 'undefined') module.exports = films;

// Editorial detail fields are separate from the poster/palette used for matching.
// Optional landscape: {src, palette: [{hex}], source: {label, url}}.
const filmDetails = {
  597: {
    releaseDate: '1997-11-01', releaseRegion: '东京电影节',
    synopsis: '泰坦尼克号首次横渡大西洋。住在头等舱的露丝正被家人推向一桩婚事，靠画画谋生的杰克则凭一张偶然赢来的船票登船。两人在甲板上相识，渐渐向对方敞开心扉。一场撞击打断了夜航，他们必须在迅速灌水的船舱间寻找出路。',
    sources: [
      {label: '首映资料 · 豆瓣电影', url: 'https://movie.douban.com/subject/1292722/'},
      {label: '剧情资料 · Paramount Pictures', url: 'https://www.paramountpictures.com/movies/titanic'}
    ]
  }
};

// Entries verified by release year and title against the 2026-12-08 Top 250 snapshot.
for (const [id, subject, score] of [
  [770,1300267,9.3], [15121,1294408,9.1], [238,1291841,9.3], [240,1299131,9.3],
  [510,1292224,9.1], [746,1293172,9.3], [380,1291870,8.7], [274,1293544,8.9],
  [424,1295124,9.5], [13,1292720,9.5], [197,1294639,8.9], [597,1292722,9.5],
  [453,1306029,9.1], [122,1291552,9.3], [12405,2209573,8.6],
  [490132,27060077,8.9], [496243,27010768,8.8]
]) {
  const detail = filmDetails[id] ??= {};
  detail.ratings = {...detail.ratings, douban: score.toFixed(1)+' / 10'};
  (detail.sources ??= []).push({
    label:'豆瓣评分 · 2026-12-08', url:'https://movie.douban.com/subject/'+subject+'/'
  });
}
