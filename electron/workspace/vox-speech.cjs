"use strict";
// Turns text into sounds for the voice engine. The engine skips words that it does not know, so every word gets a pronunciation here.
const fs = require("node:fs");
const HI = "शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे".split(" ");
const MR = "शून्य एक दोन तीन चार पाच सहा सात आठ नऊ दहा अकरा बारा तेरा चौदा पंधरा सोळा सतरा अठरा एकोणीस वीस एकवीस बावीस तेवीस चोवीस पंचवीस सव्वीस सत्तावीस अठ्ठावीस एकोणतीस तीस एकतीस बत्तीस तेहतीस चौतीस पस्तीस छत्तीस सदतीस अडतीस एकोणचाळीस चाळीस एक्केचाळीस बेचाळीस त्रेचाळीस चव्वेचाळीस पंचेचाळीस सेहेचाळीस सत्तेचाळीस अठ्ठेचाळीस एकोणपन्नास पन्नास एक्कावन्न बावन्न त्रेपन्न चौपन्न पंचावन्न छप्पन्न सत्तावन्न अठ्ठावन्न एकोणसाठ साठ एकसष्ट बासष्ट त्रेसष्ट चौसष्ट पासष्ट सहासष्ट सदुसष्ट अडुसष्ट एकोणसत्तर सत्तर एक्काहत्तर बाहत्तर त्र्याहत्तर चौऱ्याहत्तर पंच्याहत्तर शहात्तर सत्त्याहत्तर अठ्ठ्याहत्तर एकोणऐंशी ऐंशी एक्क्याऐंशी ब्याऐंशी त्र्याऐंशी चौऱ्याऐंशी पंच्याऐंशी शहाऐंशी सत्त्याऐंशी अठ्ठ्याऐंशी एकोणनव्वद नव्वद एक्क्याण्णव ब्याण्णव त्र्याण्णव चौऱ्याण्णव पंच्याण्णव शहाण्णव सत्त्याण्णव अठ्ठ्याण्णव नव्व्याण्णव".split(" ");
const ONE = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" "), TEN = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const W = {
  en: { h: "hundred", k: "thousand", l: "lakh", c: "crore", point: "point", pct: "percent", rs: "rupees", n: (n) => (n < 20 ? ONE[n] : TEN[Math.floor(n / 10)] + (n % 10 ? " " + ONE[n % 10] : "")) },
  hi: { h: "सौ", k: "हज़ार", l: "लाख", c: "करोड़", point: "दशमलव", pct: "प्रतिशत", rs: "रुपये", n: (n) => HI[n] },
  mr: { h: "शे", k: "हजार", l: "लाख", c: "कोटी", point: "पूर्णांक", pct: "टक्के", rs: "रुपये", n: (n) => MR[n] },
};
/** Whole numbers in the Indian system: lakh and crore. */
function words(n, lang) {
  const w = W[lang];
  if (n < 100) return w.n(n);
  for (const [v, name] of [[1e7, w.c], [1e5, w.l], [1000, w.k]]) if (n >= v) return words(Math.floor(n / v), lang) + " " + name + (n % v ? " " + words(n % v, lang) : "");
  const h = Math.floor(n / 100), head = lang === "mr" ? (h === 1 && !(n % 100) ? "शंभर" : w.n(h) + w.h) : w.n(h) + " " + w.h;
  return head + (n % 100 ? " " + w.n(n % 100) : "");
}
const digits = (s, lang) => [...s].map((d) => W[lang].n(Number(d))).join(" ");
function number(s, lang) {
  const [a, b] = s.replace(/,/g, "").split(".");
  // Phone numbers, codes with a leading zero and other long numbers are read digit by digit.
  const whole = a.length > 9 || (a.length > 1 && a[0] === "0") ? digits(a, lang) : words(Number(a), lang);
  return whole + (b ? " " + W[lang].point + " " + digits(b, lang) : "");
}
/** Numbers, amounts, times and signs as words. */
function spoken(text, lang) {
  const w = W[lang];
  return text.normalize("NFC").replace(/\bSmt\b\.?/g, "Shrimati").replace(/\b(Mr|Mrs|Ms|Dr|Prof|Shri)\.(?=\s*\p{L})/gu, "$1").replace(/\bNo\.(?=\s*\d)/g, "number").replace(/[०-९]/g, (d) => d.charCodeAt(0) - 0x966).replace(/(\d{1,2}):(\d{2})(?!\d)/g, (_, h, m) => " " + number(String(Number(h)), lang) + (m === "00" ? "" : " " + number(String(Number(m)), lang)) + " ")
    .replace(/(?:₹|\bRs\.?|\bINR)\s*(\d[\d,]*(?:\.\d+)?)/gi, (_, n) => number(n, lang) + " " + w.rs).replace(/(\d[\d,]*(?:\.\d+)?)\s*%/g, (_, n) => number(n, lang) + " " + w.pct)
    .replace(/\d[\d,]*(?:\.\d+)?/g, (n) => " " + number(n, lang) + " ").replace(/&/g, lang === "en" ? " and " : lang === "hi" ? " और " : " आणि ").replace(/@/g, " at ").replace(/[/_*#=+<>|\\~^{}[\]]/g, " ");
}
const C = { क: "k", ख: "kʰ", ग: "ɡ", घ: "ɡʰ", ङ: "ŋ", च: "ʧ", छ: "ʧʰ", ज: "ʤ", झ: "ʤʰ", ञ: "ɲ", ट: "ʈ", ठ: "ʈʰ", ड: "ɖ", ढ: "ɖʰ", ण: "ɳ", त: "t", थ: "tʰ", द: "d", ध: "dʰ", न: "n", ऩ: "n", प: "p", फ: "pʰ", ब: "b", भ: "bʰ", म: "m", य: "j", र: "ɾ", ऱ: "ɾ", ल: "l", ळ: "ɭ", व: "ʋ", श: "ʃ", ष: "ʂ", स: "s", ह: "h", "क़": "k", "ख़": "x", "ग़": "ɣ", "ज़": "z", "ड़": "ɽ", "ढ़": "ɽʰ", "फ़": "f", "य़": "j" };
const VOWEL = { अ: "ə", आ: "aː", इ: "ɪ", ई: "iː", उ: "ʊ", ऊ: "uː", ऋ: "ɾɪ", ए: "eː", ऐ: "ɛː", ओ: "oː", औ: "ɔː", ऍ: "æ", ऑ: "ɔː" }, SIGN = { "ा": "aː", "ि": "ɪ", "ी": "iː", "ु": "ʊ", "ू": "uː", "ृ": "ɾɪ", "े": "eː", "ै": "ɛː", "ो": "oː", "ौ": "ɔː", "ॅ": "æ", "ॉ": "ɔː" };
/** Devanagari is read as it is written, except for the short "a" that speakers leave out. */
function devanagari(word, lang) {
  const u = [];
  const s = word.normalize("NFC").replace(/([कखगजडढफय])़/g, (m) => m).replace(/[\u200c\u200d]/g, "");
  for (let i = 0; i < s.length; i++) {
    let c = s[i];
    if (s[i + 1] === "़") c += s[++i];
    const cons = C[c] || C[c.normalize("NFC")] || C[c[0]];
    if (cons) {
      const next = s[i + 1];
      if (next === "्") u.push({ c: cons }), i++;
      else if (SIGN[next]) u.push({ c: cons, v: SIGN[next] }), i++;
      else u.push({ c: cons, v: "ə", bare: true });
    } else if (VOWEL[c]) u.push({ c: "", v: VOWEL[c] });
    else if ((c === "ं" || c === "ँ") && u.length) u.at(-1).n = c;
    else if (c === "ः" && u.length) u.push({ c: "h", v: "ə" });
  }
  const open = (x) => x && x.v;
  // No short "a" at the end of a word, unless a group of consonants needs it.
  if (u.length > 1 && u.at(-1).bare && !u.at(-1).n && (open(u.at(-2)) || lang === "hi" || !/[jʋɾ]/.test(u.at(-1).c))) { u.at(-1).v = ""; u.at(-1).cut = true; }
  for (let i = u.length - 2; i > 0; i--) if (u[i].bare && !u[i].n && open(u[i - 1]) && open(u[i + 1]) && !u[i + 1].cut && u[i + 1].c) u[i].v = "";
  const heavy = u.map((x) => !!x.v && (/ː|æ/.test(x.v) || !!x.n)), vowels = u.map((x, i) => (x.v ? i : -1)).filter((i) => i >= 0);
  const stress = [...vowels.slice(0, -1)].reverse().find((i) => heavy[i]) ?? vowels.find((i) => heavy[i]) ?? vowels[0];
  return u.map((x, i) => {
    let n = "";
    if (x.n) { const f = u[i + 1]?.c || ""; n = x.n === "ँ" || !f || /^[jɾlʋʃʂsh]/.test(f) ? "̃" : /^[kɡ]/.test(f) ? "ŋ" : /^[ʈɖ]/.test(f) ? "ɳ" : /^[pb]/.test(f) ? "m" : "n"; }
    return x.c + (i === stress && x.v ? "ˈ" : "") + (i === stress && x.v === "ə" ? "ʌ" : x.v || "") + n;
  }).join("");
}
const ARPA = { AA: "ɑ", AE: "æ", AH: "ʌ", AO: "ɔ", AW: "W", AY: "I", B: "b", CH: "ʧ", D: "d", DH: "ð", EH: "ɛ", ER: "ɜɹ", EY: "A", F: "f", G: "ɡ", HH: "h", IH: "ɪ", IY: "i", JH: "ʤ", K: "k", L: "l", M: "m", N: "n", NG: "ŋ", OW: "O", OY: "Y", P: "p", R: "ɹ", S: "s", SH: "ʃ", T: "t", TH: "θ", UH: "ʊ", UW: "u", V: "v", W: "w", Y: "j", Z: "z", ZH: "ʒ" };
const arpa = (s) => s.split(" ").map((p) => { const k = p.slice(0, 2).replace(/\d/, ""), d = p.at(-1); return (d === "1" ? "ˈ" : d === "2" ? "ˌ" : "") + (d === "0" && k === "AH" ? "ə" : d === "0" && k === "ER" ? "əɹ" : ARPA[k]); }).join("");
const LETTER = { a: "ˈA", b: "bˈi", c: "sˈi", d: "dˈi", e: "ˈi", f: "ˈɛf", g: "ʤˈi", h: "ˈAʧ", i: "ˈI", j: "ʤˈA", k: "kˈA", l: "ˈɛl", m: "ˈɛm", n: "ˈɛn", o: "ˈO", p: "pˈi", q: "kjˈu", r: "ˈɑɹ", s: "ˈɛs", t: "tˈi", u: "jˈu", v: "vˈi", w: "dˈʌbəlju", x: "ˈɛks", y: "wˈI", z: "zˈi" };
const RULE = [["ksh", "kʃ"], ["shr", "ʃɹ"], ["chh", "ʧʰ"], ["sh", "ʃ"], ["ch", "ʧ"], ["th", "tʰ"], ["ph", "f"], ["kh", "kʰ"], ["gh", "ɡʰ"], ["dh", "dʰ"], ["bh", "bʰ"], ["jh", "ʤʰ"], ["ng", "ŋɡ"], ["ck", "k"], ["aa", "*ɑ"], ["ee", "*i"], ["oo", "*u"], ["ai", "*I"], ["ay", "*A"], ["au", "*W"], ["ou", "*u"], ["ea", "*i"], ["ey", "*i"], ["a", "*ʌ"], ["e", "*ɛ"], ["i", "*ɪ"], ["o", "*O"], ["u", "*ʊ"], ["c", "k"], ["g", "ɡ"], ["j", "ʤ"], ["q", "k"], ["r", "ɹ"], ["x", "ks"], ["y", "j"]];
/** Names that are in no dictionary, written the way Indian names are written in English. */
function byRule(w) {
  let out = "", i = 0;
  while (i < w.length) { const r = RULE.find(([k]) => w.startsWith(k, i)); let p = r ? r[1] : /[bdfhklmnpstvwz]/.test(w[i]) ? w[i] : ""; const n = r ? r[0].length : 1; if (r && i + n === w.length) p = { a: "*ɑ", e: "*A", i: "*i", y: "*i", u: "*u" }[r[0]] || p; if (n === 1 && w[i] === w[i - 1]) p = ""; out += p; i += n; }
  return out.replace("*", "ˈ").replace(/\*/g, "");
}
function createSpeech({ lexicon, dictionary = {} }) {
  let base, cmu = null;
  const known = () => { if (!base) { base = new Map(); for (const l of fs.readFileSync(lexicon, "utf8").split("\n")) { const i = l.indexOf(" "); if (i > 0 && !base.has(l.slice(0, i))) base.set(l.slice(0, i), l.slice(i + 1).replace(/ /g, "").trim()); } } return base; };
  const more = async () => (cmu ||= (await import("cmu-pronouncing-dictionary")).dictionary);
  function english(raw, own, odd) {
    const w = raw.toLowerCase().replace(/’/g, "'"), k = known(), c = cmu || {};
    if (/^[A-Z]{2,6}$/.test(raw) && !(raw.length > 4 && k.has(w))) return [...w].map((l) => LETTER[l]).join(" ");
    const p = k.get(w) || (c[w] && arpa(c[w]));
    if (p) return p;
    if (/'s$/.test(w)) return english(raw.slice(0, -2), own, odd) + (/[ptkf]$/.test(w.slice(0, -2)) ? "s" : "z");
    if (w.length === 1) return LETTER[w];
    if (!/[aeiouy]/.test(w)) return [...w].map((l) => LETTER[l] || "").join(" ");
    odd.add(raw);
    return byRule(w.replace(/'/g, ""));
  }
  /** Returns short pieces: the text, its sounds and the pause after it. */
  async function plan(text, lang, own = dictionary) {
    await more();
    const odd = new Set(), out = [], mine = new Map(Object.entries(own).map(([a, b]) => [a.toLowerCase(), b]));
    for (const para of text.split(/\n+/)) {
      const sentences = para.match(/[^.!?।]+(?:[.!?।]+(?=\s|$|["”’)])["”’)]*|[.!?।]|$)/g) || [];
      const parts = [];
      for (const s of sentences.map((x) => x.trim()).filter(Boolean)) { if (parts.length && (parts.at(-1) + s).length < 60 && /\b[A-Z][a-z]{0,2}\.$/.test(parts.at(-1))) parts[parts.length - 1] += " " + s; else parts.push(s); }
      for (const s of parts) {
        let p = "";
        const swapped = s.replace(/[\p{L}\p{M}\p{N}'’.-]+/gu, (w) => { const t = w.replace(/[.]+$/, ""); return mine.has(t.toLowerCase()) ? mine.get(t.toLowerCase()) + w.slice(t.length) : w; });
        for (const t of spoken(swapped, lang).match(/[\p{L}\p{M}'’]+|[;:,.!?—…।()“”"-]/gu) || []) {
          if (/[\u0900-\u097f]/.test(t) && t !== "।") p += " " + devanagari(t, lang === "mr" ? "mr" : "hi");
          else if (/[a-z]/i.test(t)) p += " " + english(t, own, odd);
          else if (/[;:,.!?—…]/.test(t)) p += t;
          else if (t === "।") p += ".";
        }
        p = p.trim();
        if (!/[^\s;:,.!?—…]/.test(p)) continue;
        // The model accepts about 500 sounds at once. Long sentences are divided at a comma or a space.
        while (p) { let n = p.length; if (n > 380) { n = Math.max(p.lastIndexOf(",", 380) + 1, 0); if (n < 120) n = p.lastIndexOf(" ", 380) + 1 || 380; } out.push({ text: s, sounds: p.slice(0, n).trim(), pause: p.length > n ? 0.08 : 0.28 }); p = p.slice(n).trim(); }
      }
      if (out.length) out.at(-1).pause = 0.55;
    }
    return { parts: out, guessed: [...odd] };
  }
  return { plan };
}
module.exports = { createSpeech, spoken, words, devanagari };
