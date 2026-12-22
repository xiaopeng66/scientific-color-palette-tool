import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { clampChroma, converter, formatHex } from 'culori';
import { getWheelMarkers } from './color-wheel';
import { getReadableTextColor } from './accessibility';
import { hexToHsb, hsbToHex, normalizeHexColor, type HsbColor } from './palette-editor';
import type { Studio } from './use-studio';
import { Icon } from './Icon';

const oklch = converter('oklch');
const toChannels = (color: string, ok: boolean): HsbColor => {
  if (!ok) return hexToHsb(color);
  const c = oklch(color)!;
  return { h: c.h ?? 0, s: c.c * 1000, b: c.l * 100 };
};
function fromChannels({ h, s, b }: HsbColor, ok: boolean) {
  return ok ? formatHex(clampChroma({ mode: 'oklch', l: b/100, c: s/1000, h }, 'oklch')).toUpperCase() : hsbToHex({ h, s, b });
}
const wrap = (hue: number) => (hue + 720) % 360;
const limit = (value: number, max: number) => Math.min(max, Math.max(0, value));

function NumericChannel({ label, value, max, step = 1, disabled, begin, end, apply, report }: {
  label: string; value: number; max: number; step?: number; disabled: boolean;
  begin: () => void; end: () => void; apply: (value: number) => void; report: (notice: string) => void;
}) {
  const [draft, setDraft] = useState<{ text: string; invalid: boolean } | null>(null);
  // Each keystroke uses the original channels, before gamut and HEX rounding.
  const initial = useRef<{ apply: typeof apply; value: number } | null>(null);
  return <input type="number" aria-label={label} aria-invalid={draft?.invalid} disabled={disabled} min={0} max={max} step={step} value={draft?.text ?? value}
    onFocus={() => { initial.current = { apply, value }; begin(); }}
    onBlur={() => { initial.current = null; setDraft(null); end(); }}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        initial.current?.apply(initial.current.value);
        report('');
      }
      if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur();
    }}
    onChange={event => {
      const { value: text, valueAsNumber, validity } = event.currentTarget;
      const invalid = !Number.isFinite(valueAsNumber) || !validity.valid;
      const start = initial.current ?? { apply, value };
      setDraft({ text, invalid });
      report('');
      start.apply(invalid ? start.value : valueAsNumber);
      if (invalid) report(`${label}需在 0–${max} 之间${step === 1 ? '且为整数' : '，最多三位小数'}。已还原本次调整。`);
    }}/>;
}

export function ColorWheel({ studio, ok }: { studio: Studio; ok: boolean }) {
  const { r, begin, end, edit, select } = studio;
  const { colors, locks, anchorIndex: index } = r;
  const color = colors[index];
  const [hex, setHex] = useState(color);
  const [error, setError] = useState('');
  const remembered = useRef<{ i: number; color: string; ok: boolean; channels: HsbColor } | null>(null);
  const [, redraw] = useState(0);
  const wheel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; i: number; dx: number; dy: number; fixed: HsbColor } | null>(null);
  const range = useRef<{ key: keyof HsbColor; apply: (value: number) => void } | null>(null);
  const keyboard = useRef<{ i: number; start: HsbColor; color: string; angle: number; saturation: number } | null>(null);
  const frame = useRef(0);
  const pending = useRef<(() => void) | null>(null);
  useEffect(() => { setHex(color); setError(''); }, [color, index]);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);
  const all = colors.map(c => toChannels(c, ok));
  const saved = remembered.current;
  if (saved && saved.i === index && saved.color === color && saved.ok === ok) all[index] = saved.channels;
  const channels = all[index];
  const maxS = ok ? 330 : 100;
  const isCenter = (i: number) => r.kind === 'diverging' && r.editMode === 'linked' && i === (colors.length-1)/2;
  const markers = getWheelMarkers(all.map(c => c.h), all.map(c => c.s * 44 / maxS));
  const actual = all.map(c => ({ x: 50 + Math.cos(c.h * Math.PI/180)*c.s*44/maxS, y: 50 + Math.sin(c.h * Math.PI/180)*c.s*44/maxS }));
  const spectrum = useMemo(() => Array.from({ length: 37 }, (_,i) => fromChannels({ h: i * 10, s: maxS, b: ok ? 73 : 98 }, ok)).join(','), [ok, maxS]);
  function change(next: HsbColor, i = index) {
    const target = fromChannels(next, ok);
    const applied = edit(i, target);
    // Retain hue while moving through neutral grey and black.
    remembered.current = applied === target ? { i, ok, color: applied, channels: ok && next.s > 0 ? { ...toChannels(applied, ok), h: next.h } : next } : null;
    redraw(n => n+1);
  }
  function changeChannel(key: keyof HsbColor, value: number) {
    // The displayed tick is rounded. Use the original HEX at that tick so the
    // gesture can also restore all linked colours and the user's redo history.
    if (value === Math.round(channels[key])) {
      edit(index, color);
      remembered.current = { i: index, ok, color, channels };
      redraw(n => n+1);
    } else change({ ...channels, [key]: value });
  }
  function startRange(key: keyof HsbColor) {
    // Keep every other channel from the start of the gesture. A previous sample
    // may have been compressed into sRGB and lost much of its chroma.
    range.current ??= { key, apply: value => changeChannel(key, value) };
    begin();
  }
  function endRange() {
    range.current = null;
    end();
  }
  function coords(e: PointerEvent) {
    const bounds = wheel.current!.getBoundingClientRect();
    return { x: (e.clientX - bounds.left) / bounds.width * 100, y: (e.clientY - bounds.top) / bounds.height * 100 };
  }
  function move(e: PointerEvent) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const p = coords(e);
    const x = p.x - 50 + d.dx, y = p.y - 50 + d.dy;
    const next = { ...d.fixed, h: wrap(Math.atan2(y, x) * 180/Math.PI), s: limit(Math.hypot(x, y)/44, 1) * maxS };
    pending.current = () => change(next, d.i);
    if (!frame.current) frame.current = requestAnimationFrame(flush);
  }
  function flush() {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    pending.current?.(); pending.current = null;
  }
  function start(e: PointerEvent, i = index, marker = false) {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    if (drag.current) return;
    // preventDefault suppresses the normal focus change. Finish the channel's
    // draft and undo step before switching groups or starting a new drag.
    const focused = e.currentTarget.ownerDocument.activeElement;
    if (focused instanceof HTMLInputElement) focused.blur();
    if (marker) select(i);
    if (locks[i] || isCenter(i)) return;
    const p = coords(e);
    drag.current = { pointerId: e.pointerId, i, dx: marker ? actual[i].x - p.x : 0, dy: marker ? actual[i].y - p.y : 0, fixed: all[i] };
    wheel.current!.setPointerCapture(e.pointerId);
    begin();
    if (!marker) move(e);
  }
  function finish(e: PointerEvent) {
    if (!drag.current || drag.current.pointerId !== e.pointerId) return;
    flush(); drag.current = null; end();
  }
  function nudge(e: KeyboardEvent, i: number) {
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    if (i !== index) select(i);
    if (locks[i] || isCenter(i)) return;
    begin();
    const step = (e.shiftKey ? 10 : 1) * (e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 1);
    // Keep the chroma from keydown, before a previous hue was gamut mapped.
    if (keyboard.current?.i !== i) keyboard.current = { i, start: all[i], color: colors[i], angle: 0, saturation: 0 };
    const gesture = keyboard.current;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') gesture.angle = wrap(gesture.angle + step);
    else gesture.saturation = Math.max(-gesture.start.s, Math.min(maxS - gesture.start.s, gesture.saturation + step * (ok ? 3 : 1)));
    const { start, angle, saturation } = gesture;
    if (!angle && !saturation) {
      edit(i, gesture.color);
      remembered.current = { i, ok, color: gesture.color, channels: start };
      redraw(n => n+1);
    } else change({ ...start, h: wrap(start.h + angle), s: start.s + saturation }, i);
  }
  function endNudge() {
    if (!keyboard.current) return;
    keyboard.current = null;
    end();
  }
  function changeHex(value: string, commit = false) {
    setHex(value); setError('');
    const parsed = normalizeHexColor(value);
    if (parsed && (commit || value.replace('#','').length === 6)) {
      setHex(edit(index, parsed));
    } else if (commit) { setError('请输入 3 位或 6 位 HEX 色值'); setHex(color); }
  }
  const rgb = [1,3,5].map(offset => parseInt(color.slice(offset, offset + 2),16));
  return <div className="color-controls">
    <div className="wheel-zone">
      <div className="hue-wheel" ref={wheel} style={{ background: `radial-gradient(circle closest-side, #fff 0%, transparent 100%), conic-gradient(from 90deg,${spectrum})` }}
        aria-label="拖动编号联动调色，方向调色相，半径调彩度" onPointerDown={e => start(e)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          {[15,30,44].map(v => <circle key={v} cx="50" cy="50" r={v}/>)}
          {actual.map((m,i) => <g key={i}><line x1="50" y1="50" x2={m.x} y2={m.y} className={i===index ? 'anchor-line' : ''}/><line className="offset-line" x1={m.x} y1={m.y} x2={markers[i].x} y2={markers[i].y}/></g>)}
        </svg>
        {markers.map((m,i) => <button className="wheel-marker" key={i} style={{ left: `${m.x}%`, top: `${m.y}%`, background: colors[i], color: getReadableTextColor(colors[i]) }}
          aria-label={`色环选择颜色 ${i+1}`} title="左右键调色相，上下键调彩度，按住 Shift 加快" aria-pressed={i === index}
          onKeyDown={e => nudge(e,i)} onKeyUp={e => { if (e.key.startsWith('Arrow')) endNudge(); }} onBlur={endNudge} onPointerDown={e => start(e,i,true)}
          onClick={e => { if (!drag.current && e.detail === 0) select(i); }}>{locks[i] ? <Icon name="lock"/> : i+1}</button>)}
      </div>
    </div>
    <div className="channel-list">
      {([['h', '色相', 360, '°'], ['s', ok ? '彩度' : '饱和度', maxS, ok ? '' : '%'], ['b', ok ? '明度' : '明亮度', 100, '%']] as const).map(([key, label, max, unit]) => {
        const disabled = locks[index] || (isCenter(index) && key !== 'b');
        const precision = ok && key === 's' ? 1000 : 1;
        const gradient = key === 'h' ? spectrum : [0, .25, .5, .75, 1].map(v => fromChannels({ ...channels, [key]: v*max }, ok)).join(',');
        return <div className="channel" key={key}>
          <div className="row"><label htmlFor={`editor-${key}`}>{label}</label><span className="grow"/>
          <NumericChannel label={`${label}数值`} disabled={disabled} max={max/precision} step={1/precision} value={Math.round(channels[key])/precision}
            begin={begin} end={end} report={studio.setNotice} apply={value => changeChannel(key, value * precision)}/><small>{unit}</small></div>
          <input type="range" disabled={disabled} id={`editor-${key}`} value={Math.round(channels[key])} min={0} max={max} step="1" style={{ background: `linear-gradient(90deg,${gradient})` }}
            onPointerDown={() => startRange(key)} onPointerUp={endRange} onPointerCancel={endRange} onLostPointerCapture={endRange}
            onKeyDown={e => { if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key)) startRange(key); }}
            onKeyUp={endRange} onBlur={endRange} onChange={e => {
              const value = e.target.valueAsNumber;
              if (range.current?.key === key) range.current.apply(value);
              else changeChannel(key, value);
            }}/>
        </div>;
      })}
    </div>
    <div className="channel-codes row">
      <label className="hex-field"><i style={{ background: color }}/>HEX<input aria-label="当前颜色 HEX" value={hex} maxLength={7} disabled={locks[index]} spellCheck={false} onFocus={begin}
        onChange={e => changeHex(e.target.value)} onBlur={e => { changeHex(e.target.value,true); end(); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/></label>
      {rgb.map((value,i) => <label key={i}>{'RGB'[i]}<NumericChannel label={`${'RGB'[i]} 通道`} disabled={locks[index]} max={255} value={value} begin={begin} end={end} report={studio.setNotice}
        apply={channel => {
          const next = rgb.map((c,j) => j === i ? Math.round(channel) : c);
          edit(index, `#${next.map(n => n.toString(16).padStart(2,'0')).join('').toUpperCase()}`);
        }}/></label>)}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
