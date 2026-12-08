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