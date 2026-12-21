/**
 * chartFonts.ts — the one font stack the backend embeds glyphs for.
 *
 * `chart_glyphs.rs::FONTSTACK` is the same string: a style that names any other stack gets an
 * error from the glyph command, so the name lives in one place here and both the MVT style
 * (`chartStyle.ts`) and the MLT style (`chartMltStyle.ts`) import it.  Kept free of imports so a
 * gate script running in plain Node can load the style modules that depend on it.
 */
export const CHART_FONT_STACK = "Noto Sans Regular";
