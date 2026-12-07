/**
 * ArgentinaDatos a veces publica una TNA como fracción (0,2167 = 21,67%)
 * y a veces ya en puntos (21,67). El simulador trabaja en puntos.
 * El rango (15, 90) es el mismo filtro de siempre: descarta errores de escala.
 */
function publishedTnaPoints(raw) {
  var n = Number(raw);
  if (!isFinite(n) || n <= 0) return null;
  var points = n < 1.5 ? n * 100 : n;
  if (!(points > 15 && points < 90)) return null;
  return Math.round(points * 100) / 100;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { publishedTnaPoints: publishedTnaPoints };
}
