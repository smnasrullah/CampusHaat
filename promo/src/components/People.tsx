import { useCurrentFrame } from 'remotion';
import { T } from '../theme';
import { prog, E, mix } from '../lib';

const SKIN = { a: '#c68863', b: '#a9714f', c: '#d8a27c', d: '#8d5a3e' };

/** A face: eyes, optional brows and mouth, drawn around (0,0) = chin-centre of the head ellipse. */
function Face({ look = 0, worry = 0, mouth = 'flat' }: { look?: number; worry?: number; mouth?: 'flat' | 'frown' | 'smile' | 'o' }) {
  const m = { flat: 'M-8 22 Q0 24 8 22', frown: 'M-9 25 Q0 18 9 25', smile: 'M-10 20 Q0 30 10 20', o: 'M-5 20 Q0 28 5 20 Q0 16 -5 20' }[mouth];
  return (
    <g>
      <circle cx={-12 + look} cy={0} r={3.6} fill="#1b1612" /><circle cx={12 + look} cy={0} r={3.6} fill="#1b1612" />
      <path d={`M${-21} ${-10 - worry * 2} L${-6} ${-10 - worry * 7}`} stroke="#1b1612" strokeWidth="3.2" strokeLinecap="round" />
      <path d={`M${21} ${-10 - worry * 2} L${6} ${-10 - worry * 7}`} stroke="#1b1612" strokeWidth="3.2" strokeLinecap="round" />
      <path d={m} stroke="#4a2a22" strokeWidth="3.2" strokeLinecap="round" fill={mouth === 'o' ? '#4a2a22' : 'none'} />
    </g>
  );
}

/** A student sitting on a step, worried, with a thick textbook on the lap. Origin = feet, centred. */
export function SitStudent({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  const f = useCurrentFrame();
  const breathe = Math.sin(f / 16) * 2.2;
  const sigh = prog(f, 54, 10, E.inOut) * (1 - prog(f, 66, 22, E.inOut)); // head dips once
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="0" cy="4" rx="110" ry="12" fill="#000" opacity=".22" />
      <ellipse cx="-30" cy="-2" rx="24" ry="10" fill="#242a36" /><ellipse cx="30" cy="-2" rx="24" ry="10" fill="#242a36" />
      <rect x="-44" y="-76" width="28" height="74" rx="12" fill="#34506b" /><rect x="16" y="-76" width="28" height="74" rx="12" fill="#34506b" />
      <rect x="-56" y="-120" width="112" height="60" rx="24" fill="#3a5a7a" />
      <g transform={`translate(0 ${breathe * 0.4 + sigh * 5})`}>
        <rect x="-50" y="-238" width="100" height="136" rx="34" fill="#e76f51" />
        <path d="M-30 -230 L-34 -130 M30 -230 L34 -130" stroke="#2a9d8f" strokeWidth="9" strokeLinecap="round" opacity=".95" />
        <rect x="-11" y="-258" width="22" height="26" rx="8" fill={SKIN.a} />
        <g transform={`translate(0 ${sigh * 8}) rotate(${sigh * 4} 0 -240)`}>
          <ellipse cx="-34" cy="-282" rx="6" ry="9" fill={SKIN.a} /><ellipse cx="34" cy="-282" rx="6" ry="9" fill={SKIN.a} />
          <ellipse cx="0" cy="-284" rx="34" ry="38" fill={SKIN.a} />
          <path d="M-37 -286 Q-42 -332 0 -332 Q42 -332 37 -286 Q24 -310 -2 -306 Q-26 -304 -37 -286Z" fill="#1d1a1a" />
          <g transform="translate(0 -280)"><Face look={0} worry={1} mouth="frown" /></g>
          {/* sweat drop */}
          <path d={`M44 -296 q-7 12 0 17 q7 -5 0 -17Z`} fill="#9ad7ff" opacity={0.5 + 0.5 * Math.abs(Math.sin(f / 12))} transform={`translate(0 ${(f % 40) / 5})`} />
        </g>
        <path d="M-50 -212 Q-84 -150 -38 -122" stroke="#e76f51" strokeWidth="28" strokeLinecap="round" fill="none" />
        <path d="M50 -212 Q84 -150 38 -122" stroke="#e76f51" strokeWidth="28" strokeLinecap="round" fill="none" />
      </g>
      {/* thick textbook */}
      <g transform={`rotate(-5 0 -126) translate(0 ${breathe * 0.4})`}>
        <rect x="-68" y="-158" width="136" height="46" rx="5" fill="#2d5fa8" />
        <rect x="-62" y="-116" width="124" height="9" rx="2" fill="#f5f0e1" /><rect x="-62" y="-107" width="124" height="3" fill="#d9d0bb" />
        <rect x="-68" y="-158" width="14" height="46" rx="3" fill="#224a86" />
        <circle cx="10" cy="-135" r="13" fill="none" stroke="#f1c24a" strokeWidth="3" /><path d="M0 -135 h20 M10 -145 v20" stroke="#f1c24a" strokeWidth="2.5" />
        <circle cx="-38" cy="-120" r="13" fill={SKIN.a} /><circle cx="44" cy="-124" r="13" fill={SKIN.a} />
      </g>
      {/* sigh puff */}
      {[0, 1, 2].map((i) => {
        const p = prog(f, 60 + i * 5, 26, E.standard);
        return <circle key={i} cx={52 + p * 60 + i * 8} cy={-262 - p * 20 - i * 6} r={5 + i * 3} fill="#fff" opacity={p > 0 ? (1 - p) * 0.45 : 0} />;
      })}
    </g>
  );
}

/** Medical student in a white coat, one hand on the head, one hand digging in a cluttered bag. Origin = feet, centred. */
export function MedStudent({ x, y, s = 1, frame }: { x: number; y: number; s?: number; frame: number }) {
  const dig = Math.sin(frame / 5) * 5;
  const scratch = Math.sin(frame / 7) * 4;
  const items: { dx: number; kind: 'calc' | 'book' | 'pen' | 'flask' | 'ruler'; delay: number; ph: number }[] = [
    { dx: -24, kind: 'calc', delay: 6, ph: 0 }, { dx: 6, kind: 'book', delay: 12, ph: 1.7 }, { dx: 34, kind: 'flask', delay: 18, ph: 3.1 },
    { dx: 58, kind: 'pen', delay: 24, ph: 4.4 }, { dx: -4, kind: 'ruler', delay: 30, ph: 5.2 },
  ];
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx="40" cy="4" rx="190" ry="12" fill="#000" opacity=".22" />
      <ellipse cx="-28" cy="-2" rx="26" ry="10" fill="#fafafa" /><ellipse cx="28" cy="-2" rx="26" ry="10" fill="#fafafa" />
      <rect x="-42" y="-130" width="30" height="128" rx="12" fill="#2e3b4e" /><rect x="12" y="-130" width="30" height="128" rx="12" fill="#2e3b4e" />
      {/* coat */}
      <path d="M-58 -246 Q-70 -160 -56 -70 L56 -70 Q70 -160 58 -246 Q0 -262 -58 -246Z" fill="#f4f6f6" />
      <path d="M-14 -250 L14 -250 L9 -80 L-9 -80Z" fill="#2a9d8f" />
      <path d="M-14 -250 L-34 -196 L-14 -176Z M14 -250 L34 -196 L14 -176Z" fill="#e3e9e9" />
      <path d="M0 -80 V-250" stroke="#cdd6d6" strokeWidth="2" />
      <rect x="-48" y="-150" width="30" height="34" rx="4" fill="#e6ecec" /><rect x="-38" y="-160" width="4" height="22" rx="2" fill="#2d5fa8" />
      <rect x="-11" y="-266" width="22" height="26" rx="8" fill={SKIN.b} />
      {/* head */}
      <g transform={`rotate(${-4 + scratch * 0.4} 0 -270)`}>
        <ellipse cx="-34" cy="-296" rx="6" ry="9" fill={SKIN.b} /><ellipse cx="34" cy="-296" rx="6" ry="9" fill={SKIN.b} />
        <ellipse cx="0" cy="-298" rx="34" ry="38" fill={SKIN.b} />
        <path d="M-36 -302 Q-38 -348 0 -348 Q40 -348 36 -302 Q30 -326 8 -320 Q-14 -318 -36 -302Z" fill="#241b17" />
        <g transform="translate(14 -296)"><Face look={6} worry={1} mouth="o" /></g>
        <g transform="translate(0 -296)" />
      </g>
      {/* arms */}
      <path d={`M-58 -232 Q-112 -252 -52 ${-318 + scratch}`} stroke="#f4f6f6" strokeWidth="30" strokeLinecap="round" fill="none" />
      <circle cx="-48" cy={-322 + scratch} r="13" fill={SKIN.b} />
      <path d={`M58 -232 Q122 -200 ${150 + dig} ${-124 + dig}`} stroke="#f4f6f6" strokeWidth="30" strokeLinecap="round" fill="none" />
      {/* bag on the bench */}
      <rect x="110" y="-66" width="200" height="12" rx="4" fill="#8c5a3b" /><rect x="128" y="-54" width="10" height="54" fill="#6d4630" /><rect x="282" y="-54" width="10" height="54" fill="#6d4630" />
      {items.map((it, i) => {
        const up = prog(frame, it.delay, 14, E.standard);
        const wob = Math.sin(frame / 9 + it.ph);
        const rise = 30 + 54 * up + wob * 14 + Math.max(0, Math.sin(frame / 14 + it.ph)) * 26;
        const cx = 214 + it.dx * 1.6 + Math.cos(frame / 11 + it.ph) * 10;
        return (
          <g key={i} transform={`translate(${cx} ${-70 - rise}) rotate(${wob * 22 + it.ph * 8})`} opacity={up}>
            {it.kind === 'calc' && <g><rect x="-14" y="-20" width="28" height="40" rx="5" fill="#2b3340" /><rect x="-10" y="-16" width="20" height="9" rx="2" fill="#9be0d0" />{[0, 1, 2].map((r) => [0, 1, 2].map((c) => <circle key={r + '' + c} cx={-7 + c * 7} cy={-1 + r * 8} r="2" fill="#f1c24a" />))}</g>}
            {it.kind === 'book' && <g><rect x="-20" y="-14" width="40" height="28" rx="3" fill="#d1493f" /><rect x="-16" y="-10" width="30" height="3" fill="#f5f0e1" /></g>}
            {it.kind === 'flask' && <g><path d="M-6 -22 H6 V-6 L18 16 H-18 L-6 -6Z" fill="#9ad7ff" opacity=".85" /><rect x="-7" y="-26" width="14" height="5" fill="#d9e2e6" /></g>}
            {it.kind === 'pen' && <rect x="-3" y="-24" width="6" height="48" rx="3" fill="#2a9d8f" />}
            {it.kind === 'ruler' && <g><rect x="-6" y="-26" width="12" height="52" rx="2" fill="#f1c24a" />{[0, 1, 2, 3, 4].map((k) => <path key={k} d={`M-6 ${-20 + k * 10} h6`} stroke="#7a5a10" strokeWidth="1.5" />)}</g>}
          </g>
        );
      })}
      <path d="M118 -150 Q114 -76 128 -64 L296 -64 Q312 -76 306 -150 Z" fill="#8a5a3c" />
      <ellipse cx="212" cy="-150" rx="94" ry="16" fill="#2a1d17" />
      <path d="M118 -150 Q212 -118 306 -150" fill="none" stroke="#a87a55" strokeWidth="6" />
      <rect x="198" y="-120" width="28" height="24" rx="5" fill="#f1c24a" />
      <circle cx={150 + dig} cy={-124 + dig} r="13" fill={SKIN.b} />
    </g>
  );
}

/** Upper body of a seated student (for the library scene), seen at a slight angle behind a laptop. Origin = base of torso, centred. */
export function Bust({ x, y, s = 1, shirt, skin = SKIN.c, hair = '#1d1a1a', hijab, look = 0, frame = 0, glasses }: { x: number; y: number; s?: number; shirt: string; skin?: string; hair?: string; hijab?: string; look?: number; frame?: number; glasses?: boolean }) {
  const nod = Math.sin(frame / 22 + x) * 1.5;
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-86 0 Q-90 -92 -40 -112 L40 -112 Q90 -92 86 0Z" fill={shirt} />
      <rect x="-12" y="-136" width="24" height="30" rx="9" fill={skin} />
      <g transform={`translate(${look} ${nod})`}>
        {hijab ? (
          <>
            <path d="M-50 -90 Q-60 -190 0 -192 Q60 -190 50 -90 Q30 -120 0 -120 Q-30 -120 -50 -90Z" fill={hijab} />
            <ellipse cx="0" cy="-158" rx="29" ry="33" fill={skin} />
            <path d="M-34 -166 Q-30 -196 0 -196 Q30 -196 34 -166 Q20 -184 0 -182 Q-20 -184 -34 -166Z" fill={hijab} />
          </>
        ) : (
          <>
            <ellipse cx="-31" cy="-160" rx="5" ry="8" fill={skin} /><ellipse cx="31" cy="-160" rx="5" ry="8" fill={skin} />
            <ellipse cx="0" cy="-162" rx="31" ry="35" fill={skin} />
            <path d="M-34 -166 Q-38 -208 0 -208 Q38 -208 34 -166 Q22 -188 0 -184 Q-22 -184 -34 -166Z" fill={hair} />
          </>
        )}
        <circle cx={-11 + look * 0.3} cy="-158" r="3.2" fill="#1b1612" /><circle cx={11 + look * 0.3} cy="-158" r="3.2" fill="#1b1612" />
        <path d="M-8 -142 Q0 -135 8 -142" stroke="#4a2a22" strokeWidth="3" strokeLinecap="round" fill="none" />
        {glasses && <g fill="none" stroke="#1b2224" strokeWidth="2.6"><circle cx="-12" cy="-158" r="10" /><circle cx="12" cy="-158" r="10" /><path d="M-2 -158 h4" /></g>}
      </g>
    </g>
  );
}

export { SKIN, mix };
export const tagColor = T.accent;
