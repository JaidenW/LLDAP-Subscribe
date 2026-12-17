import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Pipette } from 'lucide-react';
import { clamp, hslToRgb, hsvToRgb, parseHex, rgbaToHex, rgbToHsl, rgbToHsv, type Hsv, type Rgba } from '../color';

type Format = 'hex' | 'rgb' | 'hsl';

declare global {
  interface Window {
    EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
  }
}

// Photoshop-style colour picker: saturation/value square, hue and alpha
// sliders, HEX/RGB(A)/HSL(A) inputs, eyedropper where the browser offers
// one, and old/new preview. Replaces the system <input type="color">.
export function ColorPickerButton({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const [above, setAbove] = useState(false);
  const [format, setFormat] = useState<Format>('hex');
  const initial = parseHex(value) ?? { r: 128, g: 0, b: 255, a: 1 };
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(initial));
  const [alpha, setAlpha] = useState(initial.a);
  const [hexDraft, setHexDraft] = useState(value);
  const oldRef = useRef(value);
  const emittedRef = useRef(value);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const squareRef = useRef<HTMLDivElement>(null);

  const rgba: Rgba = hsvToRgb(hsv, alpha);
  const hex = rgbaToHex(rgba);
  const hsl = rgbToHsl(rgba);

  // Follow external changes (preset picked, accent derivation, hex typed
  // in the card) without fighting our own emissions while dragging.
  useEffect(() => {
    if (value.toLowerCase() === emittedRef.current.toLowerCase()) return;
    const parsed = parseHex(value);
    if (!parsed) return;
    emittedRef.current = value;
    setHsv(rgbToHsv(parsed));
    setAlpha(parsed.a);
    setHexDraft(value);
  }, [value]);

  const emit = (nextHsv: Hsv, nextAlpha: number) => {
    setHsv(nextHsv);
    setAlpha(nextAlpha);
    const nextHex = rgbaToHex(hsvToRgb(nextHsv, nextAlpha));
    emittedRef.current = nextHex;
    setHexDraft(nextHex);
    onChange(nextHex);
  };

  const emitRgba = (next: Rgba) => emit(rgbToHsv(next), next.a);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);

  // Compact popover (~220px wide, ~330px tall): flip above the swatch
  // when it would run past the bottom edge, clamp to the right edge.
  const place = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setAlignRight(rect.left + 232 > window.innerWidth);
    setAbove(rect.bottom + 340 > window.innerHeight && rect.top > 340);
  };
  useEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open ]);
  const toggle = () => {
    if (!open) {
      oldRef.current = value;
      place();
    }
    setOpen(!open);
  };

  const pickFromSquare = (event: PointerEvent<HTMLDivElement>) => {
    const rect = squareRef.current?.getBoundingClientRect();
    if (!rect) return;
    const s = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const v = 1 - clamp((event.clientY - rect.top) / rect.height, 0, 1);
    emit({ ...hsv, s, v }, alpha);
  };

  const squareKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0],
      ArrowDown: [0, -step], ArrowUp: [0, step],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    emit({ ...hsv, s: clamp(hsv.s + move[0], 0, 1), v: clamp(hsv.v + move[1], 0, 1) }, alpha);
  };

  const numberField = (
    fieldLabel: string,
    fieldValue: number,
    min: number,
    max: number,
    apply: (next: number) => void,
  ) => (
    <label className="color-picker-field">
      <span>{fieldLabel}</span>
      <input
        type="number"
        min={min}
        max={max}
        value={Math.round(fieldValue)}
        aria-label={label + ' ' + fieldLabel}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (Number.isFinite(next)) apply(clamp(next, min, max));
        }}
      />
    </label>
  );

  const eyedropper = async () => {
    if (!window.EyeDropper) return;
    try {
      const result = await new window.EyeDropper().open();
      const parsed = parseHex(result.sRGBHex);
      if (parsed) emitRgba({ ...parsed, a: alpha });
    } catch {
      // User cancelled the eyedropper.
    }
  };

  return (
    <span className="color-picker" ref={rootRef}>
      <button
        type="button"
        ref={buttonRef}
        className="branding-palette-picker"
        aria-label={label + ' colour picker'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <i style={{ background: value }} />
      </button>
      {open && (
        <span
          role="dialog"
          aria-label={label + ' colour picker'}
          className={'color-picker-popover' + (alignRight ? ' color-picker-popover-right' : '') + (above ? ' color-picker-popover-above' : '')}
        >
          <span className="color-picker-head">
            <strong>{label}</strong>
            {window.EyeDropper && (
              <button type="button" className="color-picker-eyedropper" onClick={eyedropper} aria-label="Pick a colour from the screen">
                <Pipette className="w-4 h-4" />
              </button>
            )}
          </span>
          <div
            ref={squareRef}
            className="color-picker-square"
            role="slider"
            tabIndex={0}
            aria-label={label + ' saturation and brightness'}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsv.s * 100)}
            aria-valuetext={'Saturation ' + Math.round(hsv.s * 100) + '%, brightness ' + Math.round(hsv.v * 100) + '%'}
            style={{ background: 'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(' + hsv.h + ' 100% 50%))' }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pickFromSquare(e); }}
            onPointerMove={(e) => { if (e.buttons) pickFromSquare(e); }}
            onKeyDown={squareKeys}
          >
            <i style={{ left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%' }} />
          </div>
          <input
            type="range"
            className="color-picker-hue"
            min={0}
            max={360}
            value={Math.round(hsv.h)}
            aria-label={label + ' hue'}
            onChange={(e) => emit({ ...hsv, h: Number(e.target.value) }, alpha)}
          />
          <input
            type="range"
            className="color-picker-alpha"
            min={0}
            max={100}
            value={Math.round(alpha * 100)}
            aria-label={label + ' opacity'}
            style={{ background: 'linear-gradient(to right, transparent, ' + rgbaToHex({ ...rgba, a: 1 }) + '), repeating-conic-gradient(#888 0% 25%, #ccc 0% 50%) 0 0 / 12px 12px' }}
            onChange={(e) => emit(hsv, Number(e.target.value) / 100)}
          />
          <span className="color-picker-preview">
            <button
              type="button"
              title={'Revert to ' + oldRef.current}
              aria-label={'Revert to previous colour ' + oldRef.current}
              onClick={() => { const parsed = parseHex(oldRef.current); if (parsed) emitRgba(parsed); }}
            >
              <i style={{ background: oldRef.current }} />
              <small>Old</small>
            </button>
            <span>
              <i style={{ background: hex }} />
              <small>New</small>
            </span>
          </span>
          <span className="color-picker-tabs" role="tablist" aria-label="Colour format">
            {(['hex', 'rgb', 'hsl'] as Format[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={format === tab}
                className={format === tab ? 'color-picker-tab-active' : ''}
                onClick={() => setFormat(tab)}
              >
                {tab === 'hex' ? 'HEX' : tab === 'rgb' ? 'RGBA' : 'HSLA'}
              </button>
            ))}
          </span>
          {format === 'hex' && (
            <label className="color-picker-field color-picker-hex-field">
              <span>Hex</span>
              <input
                type="text"
                value={hexDraft}
                spellCheck={false}
                aria-label={label + ' hex value'}
                onChange={(e) => {
                  setHexDraft(e.target.value);
                  const parsed = parseHex(e.target.value);
                  if (parsed) emitRgba(parsed);
                }}
              />
            </label>
          )}
          {format === 'rgb' && (
            <span className="color-picker-fields">
              {numberField('R', rgba.r, 0, 255, (r) => emitRgba({ ...rgba, r }))}
              {numberField('G', rgba.g, 0, 255, (g) => emitRgba({ ...rgba, g }))}
              {numberField('B', rgba.b, 0, 255, (b) => emitRgba({ ...rgba, b }))}
              {numberField('A %', alpha * 100, 0, 100, (a) => emit(hsv, a / 100))}
            </span>
          )}
          {format === 'hsl' && (
            <span className="color-picker-fields">
              {numberField('H', hsl.h, 0, 360, (h) => emitRgba(hslToRgb({ ...hsl, h }, alpha)))}
              {numberField('S %', hsl.s * 100, 0, 100, (s) => emitRgba(hslToRgb({ ...hsl, s: s / 100 }, alpha)))}
              {numberField('L %', hsl.l * 100, 0, 100, (l) => emitRgba(hslToRgb({ ...hsl, l: l / 100 }, alpha)))}
              {numberField('A %', alpha * 100, 0, 100, (a) => emit(hsv, a / 100))}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
