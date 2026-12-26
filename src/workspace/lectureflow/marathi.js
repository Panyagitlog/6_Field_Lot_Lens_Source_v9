// Marathi calendar (मराठी दिनदर्शिका) for the LectureFlow calendar: names, Devanagari numerals, tithi, the lunar
// month (amanta, as used in Maharashtra) and festivals. Computed offline from the positions of the sun and moon
// (Meeus, Astronomical Algorithms, shortened series: about 0.05° for the moon). The tithi is the one at sunrise in
// Maharashtra (06:30 IST); near a tithi change a printed panchang may differ by one day. Pure functions.

const DIGITS = "०१२३४५६७८९";
export const mr = (n) => String(n).replace(/\d/g, (d) => DIGITS[d]);
export const MONTHS = ["जानेवारी", "फेब्रुवारी", "मार्च", "एप्रिल", "मे", "जून", "जुलै", "ऑगस्ट", "सप्टेंबर", "ऑक्टोबर", "नोव्हेंबर", "डिसेंबर"];
export const WEEK = ["सोम", "मंगळ", "बुध", "गुरु", "शुक्र", "शनि", "रवि"]; // Monday first, as the calendar grid
export const LUNAR = ["चैत्र", "वैशाख", "ज्येष्ठ", "आषाढ", "श्रावण", "भाद्रपद", "आश्विन", "कार्तिक", "मार्गशीर्ष", "पौष", "माघ", "फाल्गुन"];
const TITHI = ["प्रतिपदा", "द्वितीया", "तृतीया", "चतुर्थी", "पंचमी", "षष्ठी", "सप्तमी", "अष्टमी", "नवमी", "दशमी", "एकादशी", "द्वादशी", "त्रयोदशी", "चतुर्दशी"];

const rad = Math.PI / 180, norm = (x) => ((x % 360) + 360) % 360, sin = (d) => Math.sin(d * rad);
const jd = (ms) => ms / 86400000 + 2440587.5;
/** Apparent ecliptic longitudes of sun and moon (degrees) at a moment. Nutation is left out: it cancels in their difference. */
function longitudes(ms) {
  const T = (jd(ms) - 2451545) / 36525;
  const M = norm(357.5291092 + 35999.0502909 * T), L0 = norm(280.46646 + 36000.76983 * T);
  const sun = norm(L0 + (1.914602 - 0.004817 * T) * sin(M) + 0.019993 * sin(2 * M) + 0.000289 * sin(3 * M) - 0.00569);
  const Lp = 218.3164477 + 481267.88123421 * T, D = norm(297.8501921 + 445267.1114034 * T), Mp = norm(134.9633964 + 477198.8675055 * T), F = norm(93.272095 + 483202.0175233 * T);
  const moon = norm(Lp + 6.288774 * sin(Mp) + 1.274027 * sin(2 * D - Mp) + 0.658314 * sin(2 * D) + 0.213618 * sin(2 * Mp) - 0.185116 * sin(M) - 0.114332 * sin(2 * F)
    + 0.058793 * sin(2 * D - 2 * Mp) + 0.057066 * sin(2 * D - M - Mp) + 0.053322 * sin(2 * D + Mp) + 0.045758 * sin(2 * D - M) - 0.040923 * sin(M - Mp) - 0.03472 * sin(D)
    - 0.030383 * sin(M + Mp) + 0.015327 * sin(2 * D - 2 * F) - 0.012528 * sin(Mp + 2 * F) + 0.01098 * sin(Mp - 2 * F) + 0.010675 * sin(4 * D - Mp) + 0.010034 * sin(3 * Mp)
    + 0.008548 * sin(4 * D - 2 * Mp) - 0.007888 * sin(2 * D + M - Mp) - 0.006766 * sin(2 * D + M));
  return { sun, moon, T };
}
/** Lahiri ayanamsa (degrees), for the sidereal sign of the sun that names the lunar month. */
const ayanamsa = (T) => 23.853 + 1.3965 * T;
const elongation = (ms) => { const l = longitudes(ms); return norm(l.moon - l.sun); };
/** Sunrise in Maharashtra (Pune) by season, in IST hours: about 07:10 in January, 06:00 in June. */
const riseHour = (y, m, d) => { const doy = (Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86400000; return 6.6 + 0.52 * Math.cos((2 * Math.PI * (doy - 12)) / 365.25); };
/** A moment of a calendar day (y, m 1–12, d) at an IST hour. */
const at = (y, m, d, h) => Date.UTC(y, m - 1, d) + (h - 5.5) * 3600000;
const sunrise = (y, m, d) => at(y, m, d, riseHour(y, m, d));
/** Tithi number 1–30 and lunar month at an IST hour of a day. */
const tithiAt = (y, m, d, h) => { const t = at(y, m, d, h); const lm = lunarMonth(t); return { tithi: Math.floor(elongation(t) / 12) + 1, monthIndex: lm.index, adhik: lm.adhik }; };

/** The moment of the new moon at or before `ms` (elongation passes 0°), to within a minute. */
function newMoonBefore(ms) {
  let t = ms - (elongation(ms) / 12.19) * 86400000; // the moon gains about 12.19° a day
  for (let i = 0; i < 6; i++) { let e = elongation(t); if (e > 180) e -= 360; t -= (e / 12.19) * 86400000; }
  return t > ms ? newMoonBefore(t - 2 * 86400000) : t;
}
const monthCache = new Map();
/** Amanta lunar month that contains `ms`: named by the sidereal sign the sun enters during the month. */
function lunarMonth(ms) {
  const start = newMoonBefore(ms), key = Math.round(start / 3600000);
  if (monthCache.has(key)) return monthCache.get(key);
  const next = newMoonBefore(start + 32 * 86400000);
  const sign = (t) => { const l = longitudes(t); return Math.floor(norm(l.sun - ayanamsa(l.T)) / 30); };
  const a = sign(start), b = sign(next);
  // A month in which the sun changes sign is named by the new sign: Meena -> Mesha (sign 0) is Chaitra.
  // No sankranti: adhik (extra) month, named after the month that follows it.
  const r = { index: a === b ? (a + 1) % 12 : b % 12, adhik: a === b, start, next };
  monthCache.set(key, r);
  return r;
}

/** Panchang of one day: tithi number 1–30, its name, paksha and the lunar month. */
export function panchang(y, m, d) {
  const t = sunrise(y, m, d), n = Math.floor(elongation(t) / 12) + 1, lm = lunarMonth(t);
  const shukla = n <= 15, k = shukla ? n : n - 15;
  const name = n === 15 ? "पौर्णिमा" : n === 30 ? "अमावास्या" : TITHI[k - 1];
  return { tithi: n, name, paksha: shukla ? "शुक्ल" : "कृष्ण", month: LUNAR[lm.index], monthIndex: lm.index, adhik: lm.adhik };
}

// Festivals by lunar month index, tithi (1–15 shukla, 16–30 krishna, 30 = amavasya) and the time of day whose tithi
// decides the day, as in printed Marathi panchangs: sunrise, midday (मध्याह्न), afternoon (अपराह्न), evening
// (प्रदोष) or midnight (निशीथ).
const WHEN = { rise: null, midday: 12.5, afternoon: 14.5, evening: 19.2, midnight: 23.9 };
const BY_TITHI = [
  [0, 1, "गुढीपाडवा", "rise"], [0, 9, "श्रीराम नवमी", "midday"], [0, 15, "हनुमान जयंती", "rise"], [1, 3, "अक्षय्य तृतीया", "midday"], [3, 11, "आषाढी एकादशी", "rise"], [3, 15, "गुरुपौर्णिमा", "rise"],
  [4, 5, "नागपंचमी", "rise"], [4, 15, "नारळी पौर्णिमा / रक्षाबंधन", "rise"], [4, 23, "गोकुळाष्टमी", "midnight"], [5, 4, "श्री गणेश चतुर्थी", "midday"], [5, 14, "अनंत चतुर्दशी", "rise"], [6, 1, "घटस्थापना", "rise"],
  [6, 10, "दसरा", "afternoon"], [6, 15, "कोजागिरी पौर्णिमा", "midnight"], [6, 28, "धनत्रयोदशी", "evening"], [6, 30, "लक्ष्मीपूजन", "evening"], [7, 1, "दिवाळी पाडवा", "rise"], [7, 2, "भाऊबीज", "rise"], [7, 11, "कार्तिकी एकादशी", "rise"],
  [7, 15, "त्रिपुरारी पौर्णिमा", "evening"], [9, 15, "शाकंभरी पौर्णिमा", "rise"], [10, 5, "वसंत पंचमी", "rise"], [10, 29, "महाशिवरात्री", "midnight"], [11, 15, "होळी", "rise"],
];
const FIXED = { "01-14": "मकर संक्रांत", "01-26": "प्रजासत्ताक दिन", "02-19": "छत्रपती शिवाजी महाराज जयंती", "04-14": "डॉ. बाबासाहेब आंबेडकर जयंती", "05-01": "महाराष्ट्र दिन", "08-15": "स्वातंत्र्य दिन", "10-02": "गांधी जयंती", "12-25": "नाताळ" };
/** Festivals and public days of a calendar day, in Marathi. */
export function festivals(y, m, d) {
  const p = panchang(y, m, d), out = [];
  const f = FIXED[String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0")];
  if (f) out.push(f);
  const next = new Date(Date.UTC(y, m - 1, d + 1)), ny = next.getUTCFullYear(), nm = next.getUTCMonth() + 1, nd = next.getUTCDate();
  for (const [mi, t, name, when] of BY_TITHI) {
    const h = WHEN[when];
    const x = h == null ? { tithi: p.tithi, monthIndex: p.monthIndex, adhik: p.adhik } : tithiAt(y, m, d, h);
    if (x.adhik) continue;
    if (x.tithi === t && x.monthIndex === mi) { out.push(name); continue; }
    // A tithi that begins and ends between two of these moments (kshaya) has no day of its own: it is given to the day
    // on which it begins (today has the tithi before it, tomorrow the one after), so a festival is never lost.
    const q = h == null ? panchang(ny, nm, nd) : tithiAt(ny, nm, nd, h);
    // After amavasya (30) the next tithi already belongs to the following month.
    if (!q.adhik && (x.tithi % 30) + 1 === t && (t % 30) + 1 === q.tithi && q.monthIndex === (t === 30 ? (mi + 1) % 12 : mi)) out.push(name);
  }
  if ((p.tithi === 11 || p.tithi === 26) && !out.length) out.push("एकादशी");
  return out;
}
/** Text for the header: the lunar months that fall in a Gregorian month. */
export function lunarTitle(y, m) {
  const a = panchang(y, m, 1), b = panchang(y, m, new Date(y, m, 0).getDate());
  const name = (p) => (p.adhik ? "अधिक " : "") + p.month;
  return a.month === b.month && a.adhik === b.adhik ? name(a) : name(a) + " – " + name(b);
}
