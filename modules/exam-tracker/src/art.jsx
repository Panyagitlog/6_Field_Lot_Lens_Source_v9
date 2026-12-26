import React, { useEffect, useRef } from 'react';

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const HUE = { d: '--c-done', r: '--c-review', m: '--c-missing', a: '--c-absent' };

/** The exam as a small room: one desk per student, coloured by status, filling from the front when it appears. */
export function MiniHall({ hall, height = 74 }) {
  const ref = useRef();
  useEffect(() => {
    const c = ref.current, css = getComputedStyle(c), col = Object.fromEntries(Object.entries(HUE).map(([k, v]) => [k, css.getPropertyValue(v).trim()])), x = c.getContext('2d');
    let id, t0 = 0;
    const draw = (t) => {
      const w = c.clientWidth, h = c.clientHeight, r = devicePixelRatio || 1; if (!w) return;
      if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
      x.setTransform(r, 0, 0, r, 0, 0); x.clearRect(0, 0, w, h);
      let s = Math.min(15, Math.sqrt((w * h) / Math.max(1, hall.length))); while (Math.ceil(hall.length / Math.floor(w / s)) * s > h) s *= 0.985;
      const cols = Math.floor(w / s), rows = Math.ceil(hall.length / cols), k = calm() ? 1 : Math.min(1, (t - t0) / 800);
      for (let i = 0; i < hall.length; i++) {
        const row = Math.floor(i / cols), at = Math.max(0, Math.min(1, k * 2.2 - (row / Math.max(1, rows) + (i % cols) / cols) * 0.6)); if (!at) continue;
        const g = s * 0.8 * at; x.fillStyle = col[hall[i]] || col.m; x.beginPath(); x.roundRect((i % cols) * s + (s - g) / 2, row * s + (s - g) / 2, g, g * 0.84, Math.min(2.5, g / 4)); x.fill();
      }
      if (k < 1) id = requestAnimationFrame(draw);
    };
    id = requestAnimationFrame((t) => { t0 = t; draw(t); });
    const o = new ResizeObserver(() => { t0 = -1e6; draw(0); }); o.observe(c);
    return () => { cancelAnimationFrame(id); o.disconnect(); };
  }, [hall]);
  return <canvas ref={ref} className="minihall" style={{ height }} aria-hidden="true" />;
}

const SHIRT = ['#2FBFA9', '#F4B740', '#6FA8E8', '#F08A6B', '#8E9BE8'], SKIN = ['#8D5B3E', '#A9714B', '#C68F65', '#74482F'], HAIR = ['#1B1E2B', '#2A1D1A', '#14141C'];
function Pupil({ x, y, s, i }) {
  const long = i % 3 === 1;
  return <g transform={`translate(${x} ${y}) scale(${s})`}>
    <g className="write" style={{ animationDelay: `${(i * 0.37) % 2}s` }}>
      {long && <path d="M-13-32c0-19 26-19 26 0v19h-26z" fill={HAIR[i % 3]} />}
      <path d="M-21 8c0-17 8-23 21-23S21-9 21 8z" fill={SHIRT[(i * 2) % 5]} /><rect x="-4" y="-21" width="8" height="9" rx="3" fill={SKIN[i % 4]} /><circle cy="-29" r="11" fill={SKIN[i % 4]} />
      <path d={long ? 'M-12-29c-1-17 25-17 24 0-7-1-14-4-17-8-1 4-4 7-7 8z' : 'M-12-30c-1-16 25-16 24 0-2-4-5-7-9-7-6 0-11 1-15 7z'} fill={HAIR[i % 3]} />
    </g>
    <rect x="-34" y="4" width="68" height="8" rx="3" fill="#C98E54" /><path d="M-27 12v23M27 12v23" stroke="#8E6038" strokeWidth="4" /><path d="M-11 4l3-7h17l-3 7z" fill="#fff" />
    <g className="tickpop" style={{ animationDelay: `${0.6 + ((i * 7) % 15) * 0.42}s` }}><circle cx="24" cy="-43" r="10" fill="#2FD0B6" /><path d="M19.500-43l3.200 3.400 6-6.800" stroke="#06382F" strokeWidth="2.800" fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>
  </g>;
}
/** Home illustration: students writing, each getting a tick as their screenshot arrives. */
export function HallScene() {
  const rows = [[84, 0.6, 7, 62], [131, 0.78, 6, 79], [192, 1, 5, 101]];
  let i = 0;
  return <svg className="hallscene" viewBox="0 0 560 236" aria-hidden="true">
    <path d="M18 42Q18 22 38 22H522Q542 22 542 42V236H18Z" fill="#17456B" /><path d="M18 118H542V236H18Z" fill="#123A5C" />
    {[62, 142, 340].map((x) => <g key={x}><rect x={x} y="36" width="62" height="40" rx="4" fill="#2C6C9C" /><path d={`M${x + 31} 36v40M${x} 56h62`} stroke="#17456B" strokeWidth="3" /><path className="sun" d={`M${x + 7} 71l18-30h9l-18 30z`} fill="#8FC7EE" /></g>)}
    <circle cx="272" cy="50" r="21" fill="#F5F9FC" stroke="#F4B740" strokeWidth="4" /><path className="hour" d="M272 50v-9" stroke="#123A5C" strokeWidth="3.500" strokeLinecap="round" /><path className="minute" d="M272 50v-14" stroke="#123A5C" strokeWidth="2.500" strokeLinecap="round" /><circle cx="272" cy="50" r="2.500" fill="#F08A6B" />
    <rect x="428" y="34" width="86" height="44" rx="4" fill="#0E6458" stroke="#C98E54" strokeWidth="4" /><path className="chalk" d="M440 48h44M440 58h58M440 67h30" stroke="#D9F5EE" strokeWidth="3" strokeLinecap="round" />
    {rows.map(([y, s, n, gap]) => <g key={y}>{Array.from({ length: n }, (_, k) => <Pupil key={k} x={280 + (k - (n - 1) / 2) * gap} y={y} s={s} i={i++} />)}</g>)}
  </svg>;
}

/** Phone sending sheets into a tray: used where screenshots can be dropped. */
export function DropArt() {
  return <svg className="spot" viewBox="0 0 300 170" aria-hidden="true"><ellipse cx="150" cy="156" rx="120" ry="8" className="shade" /><path className="route" d="M96 62C130 14 176 24 206 92" fill="none" stroke="#2FBFA9" strokeWidth="2.500" strokeDasharray="5 7" />
    <g className="float"><rect x="34" y="28" width="66" height="116" rx="13" fill="#123A5C" /><rect x="40" y="37" width="54" height="98" rx="7" fill="#fff" /><path d="M40 44a7 7 0 0 1 7-7h40a7 7 0 0 1 7 7v9H40z" fill="#4C6FD0" /><circle cx="67" cy="75" r="13" fill="#CFF3EA" /><path d="M61 75l4.500 4.500 8-9" stroke="#0E7C6B" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" /><rect x="51" y="97" width="32" height="5" rx="2.500" fill="#123A5C" /><rect x="48" y="109" width="38" height="16" rx="4" fill="#E3EBF2" /></g>
    {[0, 1, 2].map((k) => <g key={k} className="flying" style={{ animationDelay: `${k * 0.9}s` }}><rect x="-13" y="-17" width="26" height="34" rx="4" fill="#fff" stroke="#6FA8E8" strokeWidth="2" /><path d="M-6-2l4 4 8-9" stroke="#16A394" strokeWidth="3" fill="none" strokeLinecap="round" /></g>)}
    <path d="M166 104h96l10 40a8 8 0 0 1-8 10H164a8 8 0 0 1-8-10z" fill="#F4B740" /><path d="M166 104h96l3 12H163z" fill="#C98E2A" /><rect x="196" y="124" width="36" height="12" rx="6" fill="#fff" /></svg>;
}
/** Clipboard with every line ticked. */
export function ClearArt() {
  return <svg className="spot" viewBox="0 0 300 170" aria-hidden="true"><ellipse cx="150" cy="158" rx="96" ry="8" className="shade" /><g className="float"><rect x="98" y="22" width="104" height="130" rx="12" fill="#C98E54" /><rect x="107" y="36" width="86" height="107" rx="5" fill="#fff" /><rect x="128" y="14" width="44" height="20" rx="7" fill="#123A5C" />
    {[56, 80, 104, 128].map((y, k) => <g key={y}><circle className="tickpop once" style={{ animationDelay: `${k * 0.18}s` }} cx="123" cy={y} r="8" fill="#2FBFA9" /><path d={`M119.500 ${y}l2.500 2.700 5-5.400`} stroke="#fff" strokeWidth="2.200" fill="none" strokeLinecap="round" /><rect x="138" y={y - 3} width={[42, 34, 44, 30][k]} height="6" rx="3" fill="#D3DEE8" /></g>)}</g>
    {[[70, 50, '#F4B740'], [232, 62, '#F08A6B'], [240, 116, '#6FA8E8'], [58, 108, '#8E9BE8']].map(([x, y, f], k) => <path key={k} className="twinkle" style={{ animationDelay: `${k * 0.4}s` }} d={`M${x} ${y - 9}l2.600 6.400 6.400 2.600-6.400 2.600-2.600 6.400-2.600-6.400-6.400-2.600 6.400-2.600z`} fill={f} />)}</svg>;
}
export function ChartArt() {
  return <svg className="spot" viewBox="0 0 300 170" aria-hidden="true"><ellipse cx="150" cy="156" rx="112" ry="8" className="shade" /><rect x="50" y="22" width="200" height="124" rx="12" fill="#123A5C" /><path d="M70 122h160" stroke="#48749A" strokeWidth="3" />{[34, 52, 44, 70, 84].map((h, k) => <rect key={k} className="grow" style={{ animationDelay: `${k * 0.12}s` }} x={78 + k * 30} y={121 - h} width="18" height={h} rx="4" fill={['#6FA8E8', '#2FBFA9', '#F4B740', '#2FBFA9', '#2FD0B6'][k]} />)}</svg>;
}
export function FilesArt() {
  return <svg className="spot" viewBox="0 0 300 170" aria-hidden="true"><ellipse cx="150" cy="156" rx="112" ry="8" className="shade" />{[['#6FA8E8', 60, 0], ['#F4B740', 108, 1], ['#2FBFA9', 156, 2]].map(([f, x, k]) => <g key={k} className="float" style={{ animationDelay: `${k * 0.5}s` }}><rect x={x} y="36" width="84" height="108" rx="9" fill="#fff" stroke={f} strokeWidth="4" /><path d={`M${x} 60h84`} stroke={f} strokeWidth="4" />{[76, 92, 108, 124].map((y) => <path key={y} d={`M${x + 13} ${y}h15M${x + 36} ${y}h34`} stroke="#C9D6E2" strokeWidth="5" strokeLinecap="round" />)}</g>)}</svg>;
}
/** A short burst of paper when the last student is accounted for. */
export function Confetti() {
  if (calm()) return null;
  return <div className="confetti" aria-hidden="true">{Array.from({ length: 44 }, (_, i) => <i key={i} style={{ left: `${(i * 37) % 100}%`, background: SHIRT[i % 5], animationDelay: `${(i % 11) * 0.09}s`, animationDuration: `${1.9 + (i % 5) * 0.28}s`, '--turn': `${(i % 2 ? 1 : -1) * (300 + i * 14)}deg` }} />)}</div>;
}
export function Logo({ size = 30 }) {
  return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#16A394" />{[0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => (r + c < 4 ? <rect key={`${r}${c}`} x={6 + c * 7} y={7 + r * 6.500} width="5" height="4.200" rx="1.200" fill={r === 0 || (r === 1 && c === 0) ? '#fff' : '#7FDCCF'} /> : null)))}<path d="M14.500 21.500l4 4 8-9" stroke="#F4B740" strokeWidth="3.400" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
