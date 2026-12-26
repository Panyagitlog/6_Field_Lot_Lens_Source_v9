// Certificate field extraction. Pure functions, no DOM / Node APIs.
//
// Every extractor returns a *field result*:
//   { value, state, warnings[], lines[], ... }
// where `state` is one of FIELD_STATE (valid | missing | ambiguous | invalid)
// and `lines` are indexes into the prepared line array (used to look up OCR
// confidence). Nothing here ever invents a value: when evidence is missing the
// value is "" and the state says why.

import { FIELD_STATE, REGISTER } from "./constants.mjs";
import { flatten, prepareLines } from "./text.mjs";

const { VALID, MISSING, AMBIGUOUS, INVALID } = FIELD_STATE;

function result(partial = {}) {
  return { value: "", state: MISSING, warnings: [], lines: [], ...partial };
}

/* ------------------------------------------------------------------ */
/* Register number                                                     */
/* ------------------------------------------------------------------ */

// Characters OCR commonly confuses with digits. Substitution is applied ONLY
// inside the year / numeric-suffix slots of an otherwise well-formed pattern,
// and every substitution is recorded so the record is flagged for review.
const DIGIT_CONFUSIONS = { O: "0", Q: "0", D: "0", I: "1", L: "1", "|": "1", "!": "1", S: "5", B: "8", Z: "2" };

const DIGITISH = "[0-9OQDILSBZ|!]";
const SEP = "[\\s\\-]{0,2}";

function buildRegisterRegex() {
  const suffix = `(${DIGITISH}{${REGISTER.suffixLength}})`;
  // year | J | C | S | V | suffix. Spaces between parts are allowed because
  // PDF text fragments and OCR both insert them ("24JCSV 124770").
  return new RegExp(
    `(?<![A-Z0-9])(${DIGITISH}{2})${SEP}([J1I|!])${SEP}(C)${SEP}([S5])${SEP}([VUY])${SEP}${suffix}(?![A-Z0-9])`,
    "g",
  );
}

const REGISTER_LABEL = /REG[A-Z]{0,10}\s*N[A-Z\s.]{0,8}[:#-]?\s*\(?\s*$/;

export function isValidRegisterNumber(value) {
  const text = String(value ?? "");
  const match = new RegExp(`^(\\d{2})${REGISTER.letters}(\\d{${REGISTER.suffixLength}})$`).exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  if (year < REGISTER.yearMin || year > REGISTER.yearMax) return false;
  return !/^0+$/.test(match[2]); // 000000 style placeholders are never valid
}

function mapDigits(chars, corrections, label) {
  let out = "";
  for (const ch of chars) {
    if (/\d/.test(ch)) {
      out += ch;
    } else {
      const mapped = DIGIT_CONFUSIONS[ch];
      if (mapped === undefined) return null;
      corrections.push(`${label}: '${ch}' read as '${mapped}'`);
      out += mapped;
    }
  }
  return out;
}

/**
 * Extract the register number (e.g. 24JCSV124770).
 * Result adds: `corrections[]`, `candidates[]`, `labelled`.
 */
export function extractRegisterNumber(input) {
  const lines = prepareLines(input);
  const { flat, lineAt } = flatten(lines);
  const upper = flat.toUpperCase();
  const regex = buildRegisterRegex();

  const candidates = [];
  let match;
  while ((match = regex.exec(upper)) !== null) {
    const corrections = [];
    const year = mapDigits(match[1], corrections, "year");
    const suffix = mapDigits(match[6], corrections, "number");
    if (year === null || suffix === null) continue;
    if (match[2] !== "J") corrections.push(`prefix: '${match[2]}' read as 'J'`);
    if (match[4] !== "S") corrections.push(`prefix: '${match[4]}' read as 'S'`);
    if (match[5] !== "V") corrections.push(`prefix: '${match[5]}' read as 'V'`);

    const value = `${year}${REGISTER.letters}${suffix}`;
    if (!isValidRegisterNumber(value)) continue;

    const before = upper.slice(Math.max(0, match.index - 48), match.index);
    candidates.push({
      value,
      raw: match[0],
      corrections,
      labelled: REGISTER_LABEL.test(before),
      line: lineAt(match.index),
    });
  }

  if (candidates.length === 0) {
    const partial = /(?<![A-Z0-9])\d{2}\s?J\s?C\s?S\s?V\b[^\n]{0,14}/.exec(upper);
    if (partial) {
      return result({
        state: INVALID,
        warnings: [
          `A register prefix was found ("${partial[0].trim()}") but the number is incomplete or unreadable. Enter it manually.`,
        ],
        lines: [lineAt(partial.index)],
        corrections: [],
        candidates: [],
        labelled: false,
      });
    }
    return result({ corrections: [], candidates: [], labelled: false });
  }

  const labelled = candidates.filter((c) => c.labelled);
  const pool = labelled.length ? labelled : candidates;
  const distinct = [...new Set(pool.map((c) => c.value))];
  const allDistinct = [...new Set(candidates.map((c) => c.value))];

  if (distinct.length > 1) {
    return result({
      state: AMBIGUOUS,
      warnings: [`Conflicting register numbers found: ${distinct.join(", ")}.`],
      lines: [...new Set(pool.map((c) => c.line))],
      corrections: [],
      candidates: allDistinct,
      labelled: labelled.length > 0,
    });
  }

  const chosen = pool.find((c) => c.corrections.length === 0) ?? pool[0];
  const warnings = [];
  if (chosen.corrections.length) {
    warnings.push(
      `OCR-style characters were corrected (${chosen.corrections.join("; ")}). Check against the certificate.`,
    );
  }
  if (!chosen.labelled) {
    warnings.push("Register number was found without a 'REGISTER NUMBER' label nearby.");
  }
  if (allDistinct.length > 1) {
    warnings.push(`Other register-like values also appear: ${allDistinct.filter((v) => v !== chosen.value).join(", ")}.`);
  }

  return result({
    value: chosen.value,
    state: chosen.corrections.length || !chosen.labelled || allDistinct.length > 1 ? AMBIGUOUS : VALID,
    warnings,
    lines: [chosen.line],
    corrections: chosen.corrections,
    candidates: allDistinct,
    labelled: chosen.labelled,
  });
}

/* ------------------------------------------------------------------ */
/* Student name                                                        */
/* ------------------------------------------------------------------ */

// Words that mean the text is certificate boilerplate, not a person's name.
// (JAIN is deliberately absent: it is also a common surname.)
const NAME_DENYLIST =
  /\b(REGISTER|REGISTRATION|NUMBER|CERTIFICATE|CERTIFY|CERTIFIED|SKILL|SKILLS|DIPLOMA|UNIVERSITY|CENTRE|CENTER|EXAMINATION|SUCCESSFULLY|COMPLETED|REQUIREMENTS|DECLARED|DEEMED|DIRECTOR|COORDINATOR|MANUFACTURING|ELECTRONICS|AUTOMOTIVE|LEVEL|COURSE|ADVANCED|DATE|SECURING|GUIDELINES|GRADE|THAT|HAS|THE)\b/i;

const NAME_ANCHOR = /\b[I1L]S\s+TO\s+CERT[I1L]FY\s+THAT\b/i;
const NAME_TERMINATOR = /\(\s*REG|\bREG(?:ISTER|ISTRATION)?\b|\bBEARING\b|\bHAS\b|\bHAVING\b|\bS\/O\b|\bD\/O\b|\bW\/O\b|\bSON\s+OF\b|\bDAUGHTER\s+OF\b|\d/i;
const TITLES = /^(?:MR|MRS|MS|MISS|SHRI|SHREE|SMT|KUMARI|KU|DR)\.?\s+/i;

export function isPlausibleStudentName(value) {
  const name = String(value ?? "").trim();
  if (name.length < 2 || name.length > 60) return false;
  if (!/^[A-Za-z][A-Za-z .'-]*$/.test(name)) return false;
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length > 6) return false;
  return !NAME_DENYLIST.test(name);
}

function cleanName(raw) {
  return String(raw ?? "")
    .replace(TITLES, "")
    .replace(/[,.:;\-_|~"]+$/g, "")
    .replace(/^[,.:;\-_|~"(]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cutAtTerminator(text) {
  const m = NAME_TERMINATOR.exec(text);
  return m ? { text: text.slice(0, m.index), terminated: true, atStart: m.index === 0 } : { text, terminated: false, atStart: false };
}

function nameResult(rawCandidate, usedLines, method) {
  const name = cleanName(rawCandidate);
  if (!name) return null;
  if (!isPlausibleStudentName(name)) {
    return result({
      state: INVALID,
      warnings: [`Text after the certificate wording ("${name}") does not look like a person's name.`],
      lines: usedLines,
      method,
      raw: name,
    });
  }
  const upper = name.toUpperCase();
  const words = upper.split(/\s+/).length;
  const warnings = [];
  let state = VALID;
  if (words < 2) {
    state = AMBIGUOUS;
    warnings.push("Only one word was read as the name. Check for a missing surname.");
  }
  if (method === "position") {
    state = AMBIGUOUS;
    warnings.push("Name was inferred from its position near the register number (no 'This is to certify that' wording found).");
  }
  return result({ value: upper, state, warnings, lines: usedLines, method, raw: name });
}

/** Extract the student's name. Result adds `method` (anchor | label | position). */
export function extractStudentName(input) {
  const lines = prepareLines(input);

  // 1. Anchor: "This is to certify that <NAME>" on the same or following lines.
  for (let i = 0; i < lines.length; i++) {
    const anchor = NAME_ANCHOR.exec(lines[i].text);
    if (!anchor) continue;

    const tail = lines[i].text.slice(anchor.index + anchor[0].length).trim();
    let index = i;
    let first;
    if (tail) {
      first = tail;
    } else {
      index = i + 1;
      if (index >= lines.length) continue;
      first = lines[index].text;
    }

    const cut = cutAtTerminator(first);
    if (cut.atStart) continue; // directly followed by "(REGISTER ..." - no name text
    let candidate = cut.text;
    const used = [index];

    // A long name may wrap: accept a second short, name-like line only when the
    // line after it is clearly the end of the name block.
    if (!cut.terminated && lines[index + 1] && lines[index + 2]) {
      const next = lines[index + 1].text;
      const after = lines[index + 2].text;
      if (/^[A-Za-z][A-Za-z .'-]{1,40}$/.test(next) && !NAME_DENYLIST.test(next) && NAME_TERMINATOR.test(after)) {
        candidate = `${candidate} ${next}`;
        used.push(index + 1);
      }
    }

    const res = nameResult(candidate, used, "anchor");
    if (res) return res;
  }

  // 2. Explicit label: "Name of the student: X".
  const labelRe = /(?:NAME\s+OF\s+(?:THE\s+)?(?:STUDENT|CANDIDATE)|STUDENT(?:'S)?\s+NAME|CANDIDATE(?:'S)?\s+NAME)\s*[:-]\s*(.+)$/i;
  for (let i = 0; i < lines.length; i++) {
    const m = labelRe.exec(lines[i].text);
    if (m) {
      const res = nameResult(cutAtTerminator(m[1]).text, [i], "label");
      if (res) return res;
    }
  }

  // 3. Position: the line directly above a register-number line/label.
  for (let i = 1; i < lines.length; i++) {
    if (/\(?\s*REG(?:ISTER|ISTRATION)?\b/i.test(lines[i].text) || extractRegisterNumber([lines[i]]).value) {
      const res = nameResult(cutAtTerminator(lines[i - 1].text).text, [i - 1], "position");
      if (res && res.state !== INVALID) return res;
      break;
    }
  }

  return result({ method: null });
}

/* ------------------------------------------------------------------ */
/* Filename candidate                                                  */
/* ------------------------------------------------------------------ */

/**
 * Derive a name candidate from the PDF filename. This is NOT evidence about the
 * certificate: it is only a fallback and cross-check, and is always labelled
 * FILENAME by the pipeline. Tokens containing digits (register prefixes,
 * DMC… ids) are dropped.
 */
export function filenameNameCandidate(filename) {
  const base = String(filename ?? "")
    .replace(/^.*[\\/]/, "")
    .replace(/\.pdf$/i, "");
  const tokens = base
    .split(/[\s_\-.]+/)
    .map((t) => t.trim())
    .filter((t) => t && !/\d/.test(t));
  const candidate = tokens.join(" ").toUpperCase();
  return isPlausibleStudentName(candidate) && tokens.length >= 1 ? candidate : "";
}

function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/**
 * Compare the certificate name with the filename candidate.
 *   "match"   every name token appears in the file name (or vice versa)
 *   "near"    all tokens match within one character (likely an OCR slip)
 *   "partial" some tokens match, others do not (e.g. wrong surname)
 *   "n/a"     the file name carries no usable signal - either it has no name
 *             words, or shares none with the certificate (files such as
 *             "Image_001_pages_0001-0002.pdf" must not be penalised)
 */
export function compareNames(certificateName, filename) {
  const fileName = filenameNameCandidate(filename);
  const cert = String(certificateName ?? "").toUpperCase().split(/[\s.]+/).filter(Boolean);
  if (!fileName || cert.length === 0) return "n/a";
  const file = fileName.split(/[\s.]+/).filter(Boolean);

  const exact = (a, b) => a.every((t) => b.includes(t));
  if (exact(cert, file) || exact(file, cert)) return "match";

  const close = (t, u) => t === u || (t.length >= 5 && levenshtein(t, u) <= 1);
  const near = (a, b) => a.every((t) => b.some((u) => close(t, u)));
  if (near(cert, file) || near(file, cert)) return "near";

  const overlap = cert.some((t) => file.some((u) => close(t, u)));
  return overlap ? "partial" : "n/a";
}

/* ------------------------------------------------------------------ */
/* Course name                                                         */
/* ------------------------------------------------------------------ */

// "Skill Diploma in", "Advanced Skill Diploma in", "Skill Certificate in",
// "Certificate in", "Diploma in", "Post Graduate Diploma in" ... (not exhaustive).
// Plain "CERTIFICATE" (the heading) does not match because "IN" is required.
const COURSE_ANCHOR =
  /\b(?:ADVAN[CG]ED\s+)?(?:SKILL\s+)?(?:(?:PG|POST\s+GRADUATE)\s+)?(?:CERT[I1L]F[I1L]CATE|D[I1L]PLOMA)(?:\s+PROGRAM(?:ME)?)?\s+[I1]N\b/i;

// Text that begins the NEXT part of the certificate, i.e. ends the title.
const COURSE_TERMINATOR =
  /\b(?:SECUR(?:ING|ED)|SUCCESSFULLY|HAS\s+(?:BEEN|COMPLETED)|IN\s+THE\s+EXAMINATION|AS\s+PER\s+THE|CENTRE\s+FOR|CENTER\s+FOR|DEEMED|DECLARED|UNIVERSITY|UGC|EXAMINATION|REGISTER|GRADE|CGPA|DATED?|AWARDED|PASSED|HELD\s+IN|CONDUCTED|ISSUED)\b/i;

const COURSE_BAD_BODY = /^(?:THE|EXERCISE|ACCORDANCE|TESTIMONY|WITNESS|RECOGNITION|ACKNOWLEDGEMENT|RESPECT|PURSUANCE)\b/i;

const MAX_COURSE_CONTINUATION_LINES = 2;

function upperRatio(text) {
  const letters = text.replace(/[^A-Za-z]/g, "");
  if (!letters.length) return 0;
  return letters.replace(/[^A-Z]/g, "").length / letters.length;
}

/** Cosmetic OCR fixes inside a course title (e.g. "LEVEL.- 1" -> "LEVEL - 1"). */
function cleanCourse(raw) {
  return String(raw ?? "")
    .replace(/\bLEVEL\b[^A-Za-z0-9)]*?(\d+|[IVX]+)\b/gi, "LEVEL - $1")
    .replace(/[^A-Za-z0-9 &(),.'/+-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.,;:-]+|[\s.,;:-]+$/g, "")
    .trim()
    .toUpperCase();
}

export function isPlausibleCourseName(value) {
  const text = String(value ?? "").trim();
  // eslint-disable-next-line no-control-regex -- Reject control characters in user data.
  return text.length >= 8 && text.length <= 140 && text.split(/\s+/).length >= 2 && !/[\u0000-\u001f]/.test(text);
}

function balanced(text) {
  let depth = 0;
  for (const ch of text) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** Extract the course title, including titles wrapped across lines. */
export function extractCourseName(input) {
  const lines = prepareLines(input);
  const found = [];

  for (let i = 0; i < lines.length; i++) {
    const anchor = COURSE_ANCHOR.exec(lines[i].text);
    if (!anchor) continue;

    let text = lines[i].text.slice(anchor.index);
    const used = [i];
    let stoppedBy = "end";

    const head = COURSE_TERMINATOR.exec(text);
    if (head) {
      text = text.slice(0, head.index);
      stoppedBy = "terminator";
    } else {
      const uppercaseTitle = upperRatio(text) >= 0.8;
      let extra = 0;
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].text;
        if (COURSE_ANCHOR.test(next)) { stoppedBy = "anchor"; break; }
        const cut = COURSE_TERMINATOR.exec(next);
        if (cut) {
          if (cut.index > 0) { text += ` ${next.slice(0, cut.index)}`; used.push(j); }
          stoppedBy = "terminator";
          break;
        }
        // A bold uppercase title is not continued by italic mixed-case prose.
        if (uppercaseTitle && upperRatio(next) < 0.7) { stoppedBy = "case-change"; break; }
        if (/\d{4}|@|\bwww\b/i.test(next)) { stoppedBy = "non-title"; break; }
        if (extra >= MAX_COURSE_CONTINUATION_LINES) { stoppedBy = "limit"; break; }
        text += ` ${next}`;
        used.push(j);
        extra++;
      }
    }

    const value = cleanCourse(text);
    const body = value.replace(COURSE_ANCHOR, "").trim();
    if (body.split(/\s+/).filter((w) => w.length >= 2).length < 1 || COURSE_BAD_BODY.test(body)) continue;
    found.push({ value, used, stoppedBy });
  }

  if (found.length === 0) {
    // Explicit label fallback: "Course: X" / "Programme: X".
    for (let i = 0; i < lines.length; i++) {
      const m = /^(?:COURSE|PROGRAMME|PROGRAM)(?:\s+NAME)?\s*[:-]\s*(.{6,})$/i.exec(lines[i].text);
      if (m) {
        const value = cleanCourse(COURSE_TERMINATOR.exec(m[1]) ? m[1].slice(0, COURSE_TERMINATOR.exec(m[1]).index) : m[1]);
        if (isPlausibleCourseName(value)) {
          return result({ value, state: AMBIGUOUS, lines: [i], warnings: ["Course title came from a 'Course:' label rather than a certificate heading."], stoppedBy: "label" });
        }
      }
    }
    return result({ stoppedBy: null });
  }

  // Prefer the longest title; others are acceptable only if they are prefixes of it.
  found.sort((a, b) => b.value.length - a.value.length);
  const best = found[0];
  const conflicting = found.slice(1).filter((f) => !best.value.includes(f.value));
  const warnings = [];
  let state = VALID;

  if (conflicting.length) {
    state = AMBIGUOUS;
    warnings.push(`Different course titles were found: ${[best, ...conflicting].map((f) => `"${f.value}"`).join(" / ")}.`);
  }
  if (best.stoppedBy === "limit") {
    state = AMBIGUOUS;
    warnings.push("The course title may continue past the lines that were read. Check the full title.");
  }
  if (!balanced(best.value)) {
    state = AMBIGUOUS;
    warnings.push("The course title has an unbalanced parenthesis; it may be truncated.");
  }
  const suspicious = best.value
    .split(/\s+/)
    .filter((w) => /^[A-Z]+['.][A-Z]+/.test(w) || (/^[A-Z]$/.test(w) && !"AIVX".includes(w)));
  if (suspicious.length) {
    state = AMBIGUOUS;
    warnings.push(`The course title contains characters that look like misread text (${suspicious.join(", ")}).`);
  }
  if (best.value.split(/\s+/).length > 14) {
    state = AMBIGUOUS;
    warnings.push("The course title is unusually long. Check that unrelated text was not included.");
  }
  if (!isPlausibleCourseName(best.value)) {
    state = INVALID;
    warnings.push("The extracted course title is too short or malformed.");
  }

  return result({ value: best.value, state, warnings, lines: best.used, stoppedBy: best.stoppedBy });
}

/* ------------------------------------------------------------------ */
/* Combined                                                            */
/* ------------------------------------------------------------------ */

/** Attach OCR confidence (min over the lines used) to a field result. */
function withConfidence(field, lines) {
  const values = (field.lines ?? []).map((i) => lines[i]?.confidence).filter(Number.isFinite);
  return { ...field, confidence: values.length ? Math.min(...values) : null };
}

/** Extract all three fields from text / lines. */
export function extractCertificateFields(input) {
  const lines = prepareLines(input);
  return {
    studentName: withConfidence(extractStudentName(lines), lines),
    registerNumber: withConfidence(extractRegisterNumber(lines), lines),
    courseName: withConfidence(extractCourseName(lines), lines),
    lineCount: lines.length,
  };
}
