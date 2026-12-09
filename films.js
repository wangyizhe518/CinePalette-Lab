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

// TMDB backdrops. Colors are measured from the local 16:9 image.
for (const [id, imagePath, colors] of [
  [28966,"/u90ajspDd9911ISbx74rtofQZfO.jpg",["#4C4C4C","#757575","#2C2C2C","#989898","#B1B1B1"]],
  [65203,"/tEAEturRMtH4uY3wq2xvlINgiVj.jpg",["#747474","#ADADAD","#8E8E8E","#595959","#323232"]],
  [143,"/yeQGyB8MjpX8KR7rUrP0E3gaviC.jpg",["#393939","#616161","#131313","#8E8E8E","#C4C4C4"]],
  [42861,"/mgo2XCKPHzZINzcm0YFjSUGpPIr.jpg",["#384445","#738484","#181D1F","#B8C5C5","#EFF3F3"]],
  [33680,"/mTRmleBtvqlwMCLoRt9iwptDRRC.jpg",["#242424","#515151","#868686","#A3A3A3","#C2C2C2"]],
  [56164,"/9LQdJ807aXpZtE4JsBF62ZXpL4F.jpg",["#3E3E3E","#757575","#1B1B1B","#A8A8A8","#CCCCCC"]],
  [3078,"/hmiC0MsI0PDd1TJXC62xyw0tX0s.jpg",["#1E1E1E","#5C5C5C","#898989","#A9A9A9","#D2D2D2"]],
  [12311,"/OBvT7h7Vt6qKGXJBNLDFnRhJEW.jpg",["#131314","#A0A0A0","#D2D2D2","#727272","#494849"]],
  [43277,"/koCTizOkm1Aia2xwdwHm4nl0L8W.jpg",["#BCC9DC","#203A60","#0B111D","#819EC2","#657B9D"]],
  [43278,"/qsqFiqjdscd0j4jjI45CP9GgtfC.jpg",["#1F2629","#687979","#07080A","#A1B2B2","#C9D6D6"]],
  [34106,"/As4GJO5V3SxbSDW8ZEWPnYtSZIg.jpg",["#4F95D0","#C7E3F1","#283956","#F4E7AC","#B47A57"]],
  [770,"/4FHcxMtVruMr7ltU2cItWssLjTP.jpg",["#160606","#5F120D","#902618","#B85B36","#DDA67C"]],
  [223,"/46p36NyMO6f25YtSqSYiwz4mKbW.jpg",["#0A0A0A","#1F1F1F","#393939","#4A4A4A","#6C6C6C"]],
  [43266,"/ucQESsrG63LsA5HD70aaPxEyORk.jpg",["#282828","#636363","#080808","#959595","#DEDEDE"]],
  [27367,"/jqu2wqiFKrmhbF6fLqwi3zRUDz7.jpg",["#161616","#B3B3B3","#E8E8E8","#7C7C7C","#4F4F4F"]],
  [289,"/87wqeMeUeMRLjsE1IWNKJcPlpuC.jpg",["#191A20","#424551","#696F7F","#848A9A","#AAAEB9"]],
  [17661,"/jiGn1FXSQVfN2nhix0tQtmoGWcF.jpg",["#DDD7CD","#99948C","#020202","#232220","#56534E"]],
  [28580,"/vyINER8nv4kAJyCIq2Sr1xjOOjC.jpg",["#3C3C3C","#656565","#171717","#8B8B8B","#AEAEAE"]],
  [887,"/n0og4mDtl08x9RLTWXt8zUKpqXQ.jpg",["#F47A3A","#FEFFF2","#F9A26F","#D2A373","#67472E"]],
  [33667,"/4XMEwQVADrym6XWcxudH11caLCA.jpg",["#131313","#AAAAAA","#D6D6D6","#747474","#525252"]],
  [23383,"/tFfucMJh4Me1JYBIRJcOokWWuLs.jpg",["#575757","#979797","#1D1D1D","#C5C5C5","#DCDCDC"]],
  [25430,"/bSTvvll9gIOcoavWRIVYL5RoTkn.jpg",["#282828","#646464","#878787","#A4A4A4","#D1D1D1"]],
  [705,"/zAL3LOswagN9onjN8DPcNFTqKuD.jpg",["#E4DFD4","#2F261C","#CBC3AF","#8E8060","#B3A88C"]],
  [2769,"/hVvW015x8cD2X0KthGovw27EpF2.jpg",["#6C382F","#293227","#756962","#98746A","#A8978D"]],
  [27191,"/y22C1YyK8YXjU8LHoyA06MclOs6.jpg",["#192328","#323130","#46515D","#776067","#B2BBCE"]],
  [11426,"/kpTTUyVxWMTebmBkaxB2YAX8yyU.jpg",["#DFDFDF","#B5B5B5","#232323","#5F5F5F","#898989"]],
  [654,"/j0qTehcyVVV1VEzrJ7YYtoFmWNw.jpg",["#C6C6C6","#353535","#1A1A1A","#979797","#5F5F5F"]],
  [15919,"/zhZtaNcjtc6VgV8SC4VlokiaeNt.jpg",["#434343","#656565","#212121","#838383","#A0A0A0"]],
  [2897,"/AiSfsXyFdze5UhlSC3YVqIdG8vS.jpg",["#25201B","#714F32","#73756C","#989381","#BCBFC0"]],
  [826,"/cGi9obHiooPoNR4JX72L9RooeOY.jpg",["#EEE9DF","#666756","#292618","#AC9E88","#956E55"]],
  [17281,"/6aIpiwQB2qvVHSlhsXYZD3lmmSV.jpg",["#340205","#1F192B","#603032","#7C584E","#987E79"]],
  [665,"/nk5gq5rNLBJiHvNGMRT6I9VRQX7.jpg",["#9B9386","#D7DDD7","#C3B9A6","#654934","#2F2119"]],
  [284,"/vRTKNKNWLZ22fAgPa5kY8wT2b1F.jpg",["#757575","#E2E2E2","#A9A9A9","#4F4F4F","#1E1E1E"]],
  [1725,"/swYJtp5GISfsCMZ46y2WNBBwJsq.jpg",["#26262D","#808087","#CBB4A7","#AE7E45","#62544C"]],
  [947,"/eULrEMwgXnWmzdowUfegaw2YYgD.jpg",["#652112","#CB4A25","#000000","#EDA319","#D39445"]],
  [5769,"/cbHhPCdSdoMpjaLazz7gDS2WYpz.jpg",["#FEFEFE","#FEFEFE","#DDD4C4","#C8823A","#84502E"]],
  [11113,"/xMoQjqa3JUc2unO4nF9PmM1JTQu.jpg",["#C7C5CB","#6C6765","#2E2828","#A9A9A4","#988F8A"]],
  [15121,"/ioQYjcRnU54ir5ltgyS7k53zw5x.jpg",["#B2D5E4","#46A4C3","#3D8162","#AFC1B0","#A29E3D"]],
  [874,"/o8Pc05f7zwgZCLrcfqszHWEQF0w.jpg",["#080808","#2E2E2E","#545454","#777777","#ABABAB"]],
  [10633,"/xY5sgU09cOsvEAgJZaYo2aOZEFi.jpg",["#2A242C","#B0C3CF","#9FCAEF","#66819A","#53595C"]],
  [17917,"/kd2zTW96fK5qNuZcwVUFeMIYxBa.jpg",["#171716","#504737","#656A5B","#9A8466","#B6B19E"]],
  [3116,"/wY04PHkTBqdlaEbsDj6cchfRL98.jpg",["#545357","#66747C","#253036","#8A8383","#A1B4B5"]],
  [11202,"/txXPooNu7fr4YhLwx7AlXkU0PnN.jpg",["#5B1D27","#DFE9DD","#ECF5F3","#9FA7A5","#765449"]],
  [1051,"/AsaW2VwcArvQmYjf2wsDjqWEn6f.jpg",["#3A4546","#727D7A","#040305","#94A1A3","#F6F3F2"]],
  [238,"/tSPT36ZKlP2WVHJLM4cQPLSzv3b.jpg",["#020200","#1F140A","#5A391A","#996A30","#C69C60"]],
  [9277,"/1r9lH3DaSWKGyvZaoo6BF5STOk5.jpg",["#190E07","#634835","#707C6D","#AC8368","#B6B3AC"]],
  [240,"/pGzqRKrYeK4LogoysNro0vG8d8N.jpg",["#100A18","#1E121A","#63422B","#B58A5D","#D9BCA1"]],
  [510,"/vMylmakO2K9cZexNUze8wa9muJp.jpg",["#CAC8BE","#3E3528","#0F0D0B","#9C9385","#836451"]],
  [1366,"/bacOuUnRBoAO1NjMfsAGX2EKRrS.jpg",["#330B08","#671209","#865249","#CFB09E","#F6EFE2"]],
  [703,"/3rytSjzwuWS0ZUn6xwUHUAL1gbP.jpg",["#5A6B6C","#AA6849","#4B4548","#8E7B79","#B3AFA0"]],
  [11778,"/a5zBQfXmLk3qqRYF7AioWpiAxk2.jpg",["#3A3132","#7E453B","#867974","#BA9889","#D7C4BB"]],
  [12102,"/9pUh1fC8TqVtYPeKpdfNyVK0qnn.jpg",["#E6D6CB","#D5C2B4","#989EA0","#7A5D4E","#1E282C"]],
  [16619,"/81LV5HJ9nUXGCMhrJpFNjwvbEZl.jpg",["#000201","#171614","#786760","#C3A18F","#D3CBC7"]],
  [9443,"/nEeq7iQDbsj4qRt9E11PvQOWKvQ.jpg",["#C7C8BB","#E3EBE8","#DCDCD1","#B49A81","#6C5C5A"]],
  [783,"/gum3tuO1zKHBdElSQPS08PJ1w67.jpg",["#A79695","#2F2327","#725C58","#493938","#5C423F"]],
  [11050,"/rZXTcmx7mKysaseyWZHs6wzPAcZ.jpg",["#848E8B","#D5D7D5","#BBA7A1","#72524C","#232E2D"]],
  [279,"/rnQyWw68dPHPRtvSWMtLSueXf05.jpg",["#281810","#6E3D20","#9C602E","#BD7F3B","#DEAC58"]],
  [606,"/5hCGJLTuRlD5WoscKhVPHVnD4gz.jpg",["#6B5A26","#948241","#463E20","#B8AF6B","#C7C4B0"]],
  [792,"/5hRvPi8z7XaGQJi1OZ3QKyJiAaA.jpg",["#0C0C09","#1F261E","#27302A","#2F3A3B","#3D4F63"]],
  [746,"/k29qVmwWwR0i5A1UMIws1Vmv6hV.jpg",["#17150E","#9B8733","#809A88","#C8CDB3","#4B6349"]],
  [380,"/b3tos7Tsd6lsTe52Nn4TMrEQg65.jpg",["#BDD3D7","#729FA5","#263433","#9DB9BB","#B59470"]],
  [403,"/4XC0HwRNOvub6xksENsOl68zHOn.jpg",["#85685E","#F3F0E9","#59312A","#E8E5E0","#CC8468"]],
  [581,"/ywWva4trKw7f3wtbz81Fe3FnrtC.jpg",["#9A8988","#E5EBED","#E0DEDC","#562114","#020203"]],
  [274,"/mbOx1wxMLikzwWUO9TKAcFIy6op.jpg",["#1D2023","#3C3C39","#484B51","#5A5D5F","#96A2A6"]],
  [33,"/rvRGFevvZK48onX0PYI1eQLbuJd.jpg",["#33271E","#DAAC49","#E8D199","#FCF6E9","#A56C36"]],
  [424,"/zb6fM1CX41D9rF9hdgclu0peUmy.jpg",["#2A2223","#433E40","#131313","#6B6B6F","#97989C"]],
  [13,"/66Kn4XWhkuPkJxOJyPEx4U2CUfN.jpg",["#C4DDF0","#AAC4DA","#8DB9DD","#8099B1","#5E5047"]],
  [197,"/1m1c5gIWWkb1FEC9lzsoXHhhs7b.jpg",["#6D7072","#E7EBE7","#2D2521","#BFC9C9","#A6A4A0"]],
  [409,"/em5kAUF8QbwThG5BCqVgFomxNT5.jpg",["#EBDED8","#CA9D73","#9A7C62","#666777","#443216"]],
  [597,"/sCzcYW9h55WcesOqA12cgEr9Exw.jpg",["#191011","#4F2716","#934512","#924E1B","#C5864C"]],
  [1934,"/i16MjvM9YsQ85ejdB63gtGXDu4W.jpg",["#2B1410","#84451D","#B87733","#D4A461","#EBD591"]],
  [14,"/kEA3iOrV1DpHQ3Z01Q28y2Qoc89.jpg",["#C76444","#E0A989","#D6906A","#B15638","#99362C"]],
  [98,"/hND7xAaxxBgaIspp9iMsaEXOSTz.jpg",["#192633","#3A4347","#555958","#676D6C","#87877E"]],
  [453,"/hCJFWTPghXCwwSpvPpAoIB8318Q.jpg",["#E4E1DF","#301D27","#B5B0AD","#594649","#897873"]],
  [1574,"/urzdsMoUGkyu033YV3IP1i8dl5k.jpg",["#2F1F83","#2B1241","#923D4F","#7E3191","#BA6AA5"]],
  [122,"/ctiw6FZK4N36LmkjSklWEbuvlq9.jpg",["#231C10","#4D4C46","#6C6356","#634422","#433521"]],
  [70,"/oGMomeS7bE43eN8SGJUaKvQnmud.jpg",["#050A09","#88A099","#E7CDC8","#6E4940","#1B2825"]],
  [1640,"/l5LNCgS4hbNMnt5acKFT9G3LcMl.jpg",["#633420","#B77C46","#1E1412","#E7C287","#F1E2BB"]],
  [1422,"/6WRrGYalXXveItfpnipYdayFkQB.jpg",["#0A0D0A","#403D2E","#DFD1BA","#75705C","#A7906F"]],
  [6977,"/fCCvn3xsG29TGKJPvZgTRppsDgk.jpg",["#30251A","#7A5F43","#9C7F62","#BA9978","#D8C0A2"]],
  [12405,"/1wZoVT9RJsZmNjg8CecXqSgFUd9.jpg",["#000000","#3D2122","#819184","#081413","#010100"]],
  [12162,"/off0xgvtfHY82l3MC4mDpCk1APY.jpg",["#E7D3B7","#A2744D","#CBA579","#6E482D","#291A0F"]],
  [45269,"/m4MGxxEgAMqIX9x8MCg5pYeyYjU.jpg",["#D8DCDF","#453C3A","#060405","#ABA19B","#80665D"]],
  [74643,"/bYimqNnizPUCnL5HOdoCW02IGmH.jpg",["#181818","#8E8E8E","#B4B4B4","#DEDEDE","#5A5A5A"]],
  [68734,"/iVk4mVKwNE66JbBcoDwcYFvuUXM.jpg",["#020305","#23202A","#5C454F","#A22F30","#8C9BA9"]],
  [76203,"/4Bb1kMIfrT2tYRZ9M6Jhqy6gkeF.jpg",["#CBD3E1","#9A937E","#645F32","#CCCED7","#D4BBA6"]],
  [194662,"/s0OrExdg7i3RLR7oqzHRk4q2kL4.jpg",["#494A4C","#7D7571","#1A1919","#A9A7A7","#E7E8E9"]],
  [314365,"/8FbbcmwmpGd7brfiC7f7lWFNGdi.jpg",["#CCC8BF","#424136","#090905","#9D9789","#79715D"]],
  [376867,"/jm1oD3eB08LImSwL1LrzF9AJQ5b.jpg",["#92E1F8","#372C55","#73F7F5","#7187AF","#A9C5F3"]],
  [399055,"/abirSHwWgKajV3hXhaIR5lcCIXe.jpg",["#04060E","#0F394C","#0F7693","#2284A0","#4C9CB4"]],
  [490132,"/5En0fmDagt3Pk8d7P3uTwfeQceg.jpg",["#0E7F91","#858279","#265460","#B8D1D0","#F2F9F3"]],
  [496243,"/hiKmpZMGZsrkA3cdce8a7Dpos1j.jpg",["#103038","#2C4A42","#0D1519","#669999","#AFC9BE"]],
  [581734,"/563sRDK3rZS31TXCdTY4lfcwrNK.jpg",["#3E3F3F","#979399","#C2AB9D","#987D76","#57524F"]],
  [776503,"/v85FlkbMYKa5du1glm0YfYNsL2n.jpg",["#BCCFD5","#6E8696","#442B32","#C5B4A7","#C67857"]],
  [545611,"/fIwiFha3WPu5nHkBeMQ4GzEk0Hv.jpg",["#231C10","#533B22","#6C5A36","#856F49","#C4B48F"]],
  [872585,"/neeNHeXjMF5fXoCJRsOmkNGC7q.jpg",["#C36325","#E7BF78","#D98B3B","#973F18","#411809"]],
  [1064213,"/88nIQnyDyYfEpR7s9hwbfhJuxK9.jpg",["#13171B","#3D312A","#5D544B","#836B56","#998A7D"]],
  [1054867,"/hiazLNa1UXuX35OTnMQRKOx3eTk.jpg",["#27231A","#455D55","#04181D","#A48862","#BAB98A"]]
]) {
  const detail = filmDetails[id] ??= {};
  detail.landscape = {
    src: './posters/landscape/'+id+'.jpg',
    palette: colors.map(hex => ({hex})),
    source: {label: '横版宣传图 · TMDB', url: 'https://image.tmdb.org/t/p/original'+imagePath}
  };
}
