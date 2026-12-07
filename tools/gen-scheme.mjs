// Generates M3 Fidelity schemes the same way Angular Material's `theme-color` schematic does
// (palette derivation copied from @angular/material/schematics/ng-generate/theme-color), at any contrast level.
import {
  Hct, TonalPalette, DynamicScheme, Variant, argbFromHex, hexFromArgb,
  MaterialDynamicColors, TemperatureCache, DislikeAnalyzer,
} from '@material/material-color-utilities';

export function palettes(primaryHex, tertiaryHex) {
  const p = Hct.fromInt(argbFromHex(primaryHex));
  const primary = TonalPalette.fromHct(p);
  const secondary = TonalPalette.fromHueAndChroma(p.hue, Math.max(p.chroma - 32, p.chroma * 0.5));
  const tertiary = tertiaryHex
    ? TonalPalette.fromHct(Hct.fromInt(argbFromHex(tertiaryHex)))
    : TonalPalette.fromInt(DislikeAnalyzer.fixIfDisliked(new TemperatureCache(p).analogous(3, 6)[2]).toInt());
  const neutral = TonalPalette.fromHueAndChroma(p.hue, p.chroma / 8);
  const neutralVariant = TonalPalette.fromHueAndChroma(p.hue, p.chroma / 8 + 4);
  return { primary, secondary, tertiary, neutral, neutralVariant };
}

export function scheme(pal, isDark, contrastLevel) {
  return new DynamicScheme({
    sourceColorHct: pal.primary.keyColor, variant: Variant.FIDELITY, contrastLevel, isDark,
    primaryPalette: pal.primary, secondaryPalette: pal.secondary, tertiaryPalette: pal.tertiary,
    neutralPalette: pal.neutral, neutralVariantPalette: pal.neutralVariant,
  });
}

// Same role list + order as the schematic's getHighContrastOverides()
export const ROLES = ['primary','on-primary','primary-container','on-primary-container','inverse-primary','primary-fixed','primary-fixed-dim','on-primary-fixed','on-primary-fixed-variant','secondary','on-secondary','secondary-container','on-secondary-container','secondary-fixed','secondary-fixed-dim','on-secondary-fixed','on-secondary-fixed-variant','tertiary','on-tertiary','tertiary-container','on-tertiary-container','tertiary-fixed','tertiary-fixed-dim','on-tertiary-fixed','on-tertiary-fixed-variant','background','on-background','surface','surface-dim','surface-bright','surface-container-low','surface-container-lowest','surface-container','surface-container-high','surface-container-highest','on-surface','shadow','scrim','surface-tint','inverse-surface','inverse-on-surface','outline','outline-variant','error','on-error','error-container','on-error-container','surface-variant','on-surface-variant'];
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

export function roles(sch) {
  const out = {};
  for (const r of ROLES) out[r] = hexFromArgb(sch[camel(r)]);
  return out;
}

export function paletteTones(pal) {
  const HUE = [0,10,20,25,30,35,40,50,60,70,80,90,95,98,99,100];
  const NEU = [...HUE, 4,6,12,17,22,24,87,92,94,96];
  const o = {};
  for (const [k, p] of Object.entries(pal)) o[k] = Object.fromEntries((k === 'neutral' ? NEU : HUE).map(t => [t, hexFromArgb(p.tone(t))]));
  return o;
}

export function contrast(a, b) {
  const L = (hex) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05);
}
