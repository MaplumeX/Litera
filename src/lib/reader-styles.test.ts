import { describe, expect, it } from "vitest";
import {
  bookSettingsSnapshot,
  footnotePopupCss,
  generatePreviewCss,
  generateStylesCss,
  isTypographyOverridden,
  normalizeSettings,
} from "./reader-styles";

describe("normalizeSettings", () => {
  it("uses builtin defaults when nothing is stored", () => {
    expect(normalizeSettings()).toEqual({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      columnCount: 2,
      overrideFont: false,
      overrideLayout: false,
    });
  });

  it("keeps per-book overrides and falls back the rest to preferences then builtin", () => {
    expect(
      normalizeSettings(
        { fontSize: 18, fontFamily: "monospace", lineHeight: "compact" },
        { lineHeight: 2.0, contentWidth: 52, theme: "system", fontSize: 14, fontFamily: "sans-serif" },
      ),
    ).toEqual({
      fontSize: 18,
      fontFamily: "monospace",
      fontWeight: 400,
      theme: "system",
      lineHeight: 1.4,
      contentWidth: 52,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      columnCount: 2,
      overrideFont: false,
      overrideLayout: false,
    });
  });

  it("uses preference fonts when the book has no font override", () => {
    expect(normalizeSettings({}, { fontSize: 20, fontFamily: "sans-serif" })).toMatchObject({
      fontSize: 20,
      fontFamily: "sans-serif",
    });
  });

  it("treats an old font-only book record as valid", () => {
    expect(normalizeSettings({ fontSize: 20, fontFamily: "sans-serif" })).toMatchObject({
      fontSize: 20,
      fontFamily: "sans-serif",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
    });
  });

  it("maps leftover lineHeight and pageMargin enums", () => {
    expect(
      normalizeSettings({ lineHeight: "compact", pageMargin: "wide" }),
    ).toMatchObject({
      lineHeight: 1.4,
      contentWidth: 52,
      pagePadding: 2.5,
    });
  });

  it("lets stored contentWidth and pagePadding win over leftover pageMargin", () => {
    expect(
      normalizeSettings({ pageMargin: "wide", contentWidth: 30, pagePadding: 0.75 }),
    ).toMatchObject({
      contentWidth: 30,
      pagePadding: 0.75,
    });
  });

  it("keeps a valid named font family", () => {
    expect(normalizeSettings({ fontFamily: "Noto Sans" })).toMatchObject({
      fontFamily: "Noto Sans",
    });
    expect(
      normalizeSettings({}, { fontFamily: "Source Han Serif" }),
    ).toMatchObject({
      fontFamily: "Source Han Serif",
    });
  });

  it("falls back to serif for illegal font names", () => {
    expect(normalizeSettings({ fontFamily: "bad;font" })).toMatchObject({
      fontFamily: "serif",
    });
    expect(normalizeSettings({ fontFamily: "" })).toMatchObject({
      fontFamily: "serif",
    });
  });

  it("normalizes fontWeight with defaults, clamping, snapping, and override precedence", () => {
    expect(normalizeSettings()).toMatchObject({ fontWeight: 400 });
    expect(normalizeSettings({ fontWeight: 100 })).toMatchObject({ fontWeight: 300 });
    expect(normalizeSettings({ fontWeight: 900 })).toMatchObject({ fontWeight: 700 });
    expect(normalizeSettings({ fontWeight: 460 })).toMatchObject({ fontWeight: 450 });
    expect(normalizeSettings({ fontWeight: 550 }, { fontWeight: 350 })).toMatchObject({
      fontWeight: 550,
    });
    expect(normalizeSettings({}, { fontWeight: 500 })).toMatchObject({ fontWeight: 500 });
  });

  it("normalizes columnCount with defaults, clamping, and override precedence", () => {
    // missing everywhere → default 2
    expect(normalizeSettings()).toMatchObject({ columnCount: 2 });
    // out-of-range clamps via clampSnap
    expect(normalizeSettings({ columnCount: 0 })).toMatchObject({ columnCount: 1 });
    expect(normalizeSettings({ columnCount: 4 })).toMatchObject({ columnCount: 3 });
    // non-integer snaps to the nearest step
    expect(normalizeSettings({ columnCount: 2.6 })).toMatchObject({ columnCount: 3 });
    // book override wins over preference
    expect(normalizeSettings({ columnCount: 1 }, { columnCount: 3 })).toMatchObject({
      columnCount: 1,
    });
    // falls back to preference when the book has none
    expect(normalizeSettings({}, { columnCount: 3 })).toMatchObject({ columnCount: 3 });
    // non-numeric garbage falls back to the default
    expect(normalizeSettings({ columnCount: undefined }, { columnCount: undefined })).toMatchObject({
      columnCount: 2,
    });
  });

  it("resolves override flags as book ?? preferences ?? false", () => {
    expect(normalizeSettings()).toMatchObject({
      overrideFont: false,
      overrideLayout: false,
    });
    expect(
      normalizeSettings({}, { overrideFont: true, overrideLayout: true }),
    ).toMatchObject({
      overrideFont: true,
      overrideLayout: true,
    });
    expect(
      normalizeSettings(
        { overrideFont: false, overrideLayout: true },
        { overrideFont: true, overrideLayout: false },
      ),
    ).toMatchObject({
      overrideFont: false,
      overrideLayout: true,
    });
  });
});

describe("generateStylesCss", () => {
  it("declares imported font faces after the namespace rule", () => {
    const face = '@font-face { font-family: "Literata"; src: url("x.ttf"); }';
    const css = generateStylesCss(
      {
        fontSize: 16,
        fontFamily: "Literata",
        fontWeight: 400,
        theme: "light",
        lineHeight: 1.7,
        contentWidth: 42,
        pagePadding: 1.75,
        textAlign: "start",
        letterSpacing: 0,
        paragraphSpacing: 1,
        firstLineIndent: 0,
        columnCount: 1,
        overrideFont: false,
        overrideLayout: false,
      },
      face,
    );
    expect(css.startsWith("@namespace")).toBe(true);
    expect(css.indexOf(face)).toBeGreaterThan(css.indexOf("@namespace"));
    expect(css.indexOf(face)).toBeLessThan(css.indexOf("html, body"));
  });

  it("injects typography, measure, spacing, and paragraph rules", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 2,
      contentWidth: 36,
      pagePadding: 1.25,
      textAlign: "justify",
      letterSpacing: 0.02,
      paragraphSpacing: 1.1,
      firstLineIndent: 2,
      overrideFont: false,
      overrideLayout: false,
    });
    expect(css).toContain("font-family: serif;");
    expect(css).not.toContain("font-family: serif,");
    expect(css).toContain("font-size: 16px !important");
    expect(css).toContain("line-height: 2");
    expect(css).toContain("letter-spacing: 0.02em");
    expect(css).toContain("max-width: 36em");
    expect(css).toContain("margin-inline: auto");
    expect(css).toContain("padding-inline: 1.25rem");
    expect(css).toContain("text-align: justify");
    expect(css).toContain("margin-block-end: 1.1em !important");
    expect(css).toContain("text-indent: 2em !important");
    expect(css).not.toContain("Geist");
  });

  it("quotes named fonts and appends a serif fallback", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: "Noto Sans",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: false,
      overrideLayout: false,
    });
    expect(css).toContain('font-family: "Noto Sans", serif');
    expect(css).not.toContain("font-family: Noto Sans;");
  });

  it("escapes quotes and backslashes in named fonts", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: 'Foo\\Bar "Q"',
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: false,
      overrideLayout: false,
    });
    expect(css).toContain('font-family: "Foo\\\\Bar \\"Q\\"", serif');
  });

  it("keeps today's stylesheet when both override flags are off", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 2,
      contentWidth: 36,
      pagePadding: 1.25,
      textAlign: "justify",
      letterSpacing: 0.02,
      paragraphSpacing: 1.1,
      firstLineIndent: 2,
      columnCount: 2,
      overrideFont: false,
      overrideLayout: false,
    });
    expect(css).toContain(
      '@namespace epub url("http://www.idpf.org/2007/ops");' +
        "html, body { font-family: serif; font-size: 16px !important; font-weight: 400 !important; line-height: 2; letter-spacing: 0.02em; max-width: 36em; margin-inline: auto; padding-inline: 1.25rem; text-align: justify; }\n" +
        "p { margin-block-end: 1.1em !important; text-indent: 2em !important; }\n",
    );
    expect(css).toContain(":where(table) { max-width: 100%; font-variant-numeric: tabular-nums; hyphens: none; -webkit-hyphens: none; }");
    expect(css).toContain(':where(table:not([border="0"], [role="presentation"])) { border-collapse: collapse; margin-block: 1em; font-size: 0.9rem; line-height: 1.5; }');
    expect(css).toContain(":where(td, th) > p:last-child { margin-block-end: 0 !important; }");
    expect(css).toContain(":where(p) { margin-block-start: 0; }");
    expect(css).toContain(":where(html, body) { line-break: strict; hanging-punctuation: allow-end last; text-autospace: normal; text-spacing-trim: trim-start; }");
    expect(css).toContain(":where(p, li, blockquote, dd) { orphans: 2; widows: 2; }");
    expect(css).toContain(":where(p, li, blockquote, dd) { hyphens: auto; -webkit-hyphens: auto; hyphenate-limit-chars: 6 3 2; }");
    expect(css).toContain(":where(table) :where(caption) { font-size: 0.92rem; line-height: 1.55; letter-spacing: 0.01em; color: color-mix(in srgb, currentColor 86%, transparent);");
    expect(css).toContain(":where(blockquote) { margin-block: 1em;");
    expect(css).toContain(":where(blockquote > footer, blockquote > cite) { display: block;");
    expect(css).toContain(':where(figure, [data-litera-figure="block"]) { margin-block: 1.35em; margin-inline: auto; padding: 0; text-align: center; break-inside: avoid; page-break-inside: avoid; }');
    expect(css).toContain(':where(figcaption, [data-litera-figure="caption"]) { font-size: 0.92rem; line-height: 1.55; letter-spacing: 0.01em; color: color-mix(in srgb, currentColor 86%, transparent);');
    expect(css).toContain(':where([data-litera-figure="note"]) { font-size: 0.88rem; line-height: 1.52; letter-spacing: 0.01em; color: color-mix(in srgb, currentColor 76%, transparent);');
    expect(css).toContain("img, svg image { cursor: zoom-in; } a[href] img, a[href] image { cursor: pointer; }");
    expect(css).toContain("html, body { background: transparent !important; color: #18181b !important; }");
    expect(css).not.toContain("font-family: serif !important");
    expect(css).not.toContain("code, kbd, pre, samp");
    expect(css).not.toContain("line-height: 2 !important");
    expect(css).not.toContain("Geist");
  });

  it("clears forced paragraph indent and preserves breathing room for figures even at zero paragraph spacing", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 0,
      firstLineIndent: 2,
      columnCount: 2,
      overrideFont: false,
      overrideLayout: false,
    });
    expect(css).toContain(
      ':where(figure, figcaption, [data-litera-figure="block"]) p, [data-litera-figure="media"], [data-litera-figure="plate"], [data-litera-figure="caption"], [data-litera-figure="note"] { text-indent: 0 !important; }',
    );
    expect(css).toContain(
      ':is([data-litera-figure="media"], [data-litera-figure="caption"], [data-litera-figure="note"]):not([data-litera-figure-keep-next]) { margin-block-end: 1.25em !important; }',
    );
    expect(css).toContain("[data-litera-figure-keep-next] { margin-block-end: 0.45em !important; break-after: avoid; page-break-after: avoid; }");
    expect(css).toContain(':where(figcaption) :where([data-litera-figure="note"]) { color: color-mix(in srgb, currentColor 88%, transparent); }');
  });

  it("styles noteref marks as superscript with the light-theme accent", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: false,
      overrideLayout: false,
    });
    expect(css).toContain("noteref");
    expect(css).toContain('a[epub\\:type~="noteref"]');
    expect(css).toContain('a[epub|type~="noteref"]');
    expect(css).toContain('@namespace epub url("http://www.idpf.org/2007/ops")');
    expect(css).toContain('sup > a[href^="#"]');
    expect(css).toContain("a[href] > sup");
    expect(css).toContain("a[href]:has(> sup)");
    expect(css).toContain("font-size: 0.83em !important");
    expect(css).toContain("vertical-align: super !important");
    expect(css).toContain("text-decoration: none !important");
    expect(css).toContain("color: #3b5bdb !important");
    expect(css).not.toContain("color: #7c93f5 !important");
    // @namespace must be the very first statement of the sheet.
    expect(css.startsWith('@namespace epub url(')).toBe(true);
  });

  it("keeps the light page transparent so a book's own page color cannot show", () => {
    const css = generateStylesCss({ ...DARK_STYLES, theme: "light" });
    expect(css).toContain("html, body { background: transparent !important; color: #18181b !important; }");
  });

  it("keeps the dark page transparent so the hosting surface shows through", () => {
    const css = generateStylesCss({ ...DARK_STYLES });
    expect(css).toContain("html, body { background: transparent !important; color: #cfcfd4 !important; }");
  });

  it("uses the dark-theme accent for noteref marks in dark theme", () => {
    const css = generateStylesCss({ ...DARK_STYLES });
    expect(css).toContain("noteref");
    expect(css).toContain("color: #7c93f5 !important");
    expect(css).not.toContain("color: #3b5bdb !important");
    expect(css).toContain("a[href] > sup");
    expect(css).toContain("a[href]:has(> sup)");
  });

  it("matches a>sup reference marks regardless of href target but not sibling note-body sups", () => {
    const css = generateStylesCss({ ...DARK_STYLES });
    // 《黑格尔小逻辑绎注》 and 《置身事内》: the sup sits INSIDE the link and the
    // href may point to another file, so the selector must not require "#" ...
    expect(css).toContain("a[href] > sup");
    // ... but the child combinator must not match the note-body side
    // (`<a id="s7-note-1"></a><sup>①</sup>`), where the sup is a sibling of the a.
    const selector = css.match(/(^|\n)(a\[href\] > sup \{[^}]*\})/);
    expect(selector).not.toBeNull();
    expect(selector![2]).not.toContain(" + ");
    expect(selector![2]).not.toContain(" ~ ");
  });

  it("forces the user font on body text and headings, keeping code monospace", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: "Noto Sans",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: true,
      overrideLayout: false,
    });
    expect(css).toContain(
      'html, body, p, div, span, li, blockquote, aside, dt, dd, td, th, a, figcaption, caption, h1, h2, h3, h4, h5, h6 { font-family: "Noto Sans", serif !important; }',
    );
    expect(css).toContain("code, kbd, pre, samp { font-family: monospace !important; }");
    expect(css).toContain("max-width: 42em");
    expect(css).toContain("padding-inline: 1.75rem");
    expect(css).not.toContain("line-height: 1.7 !important");
    expect(css).not.toContain("Geist");
  });

  it("forces layout on body-text elements without flattening headings or captions", () => {
    const css = generateStylesCss({
      fontSize: 18,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 2,
      contentWidth: 36,
      pagePadding: 1.25,
      textAlign: "justify",
      letterSpacing: 0.02,
      paragraphSpacing: 1.1,
      firstLineIndent: 2,
      columnCount: 2,
      overrideFont: false,
      overrideLayout: true,
    });
    expect(css).toContain(
      "html, body, p, div, li, blockquote, aside, dd { font-size: 18px !important; line-height: 2 !important; letter-spacing: 0.02em !important; text-align: justify !important; }",
    );
    expect(css).toContain(
      'p:not([data-litera-figure="media"], [data-litera-figure="caption"][data-litera-figure-pos="above"], [data-litera-note-first]) { margin-block-start: 0 !important; }',
    );
    expect(css).toContain(
      ":is(h1, h2, h3, h4, h5, h6) :is(p, div) { font-size: inherit !important; line-height: inherit !important; letter-spacing: inherit !important; text-align: inherit !important; }",
    );
    expect(css).toContain('[data-litera-box="title"] { font-size: 1rem !important; line-height: 1.4 !important; text-align: start !important; }');
    expect(css).toContain("blockquote { font-size: 0.95rem !important; }");
    expect(css).toContain("blockquote > :is(footer, cite) { font-size: 0.88rem !important; line-height: 1.5 !important; text-align: end !important; }");
    expect(css).toContain('[data-litera-note="item"]) { font-size: 0.92rem !important; line-height: 1.6 !important; letter-spacing: 0.01em !important; }');
    expect(css).toContain(":is(td, th) { font-size: 0.9rem !important; line-height: 1.5 !important; letter-spacing: 0 !important; text-align: start !important; }");
    expect(css).toContain('[align="center"], [data-litera-align="center"] { text-align: center !important; }');
    expect(css).toContain('[align="right"], [data-litera-align="right"] { text-align: right !important; }');
    // Alignment overrides must come after table/box-title `text-align: start !important` rules.
    expect(css.lastIndexOf('[data-litera-align="right"] { text-align: right !important; }')).toBeGreaterThan(
      css.lastIndexOf(":is(td, th) { font-size: 0.9rem !important;"),
    );
    expect(css.lastIndexOf('[data-litera-align="center"] { text-align: center !important; }')).toBeGreaterThan(
      css.lastIndexOf('[data-litera-box="title"] { font-size: 1rem !important;'),
    );
    expect(css).toContain("pre { font-size: 0.88em !important; line-height: 1.5 !important; letter-spacing: 0 !important; text-align: start !important; }");
    expect(css).toContain(
      'figcaption, figcaption p, table caption, [data-litera-figure="caption"] { font-size: 0.92rem !important; line-height: 1.55 !important; letter-spacing: 0.01em !important; text-align: center !important; }',
    );
    expect(css).toContain(
      '[data-litera-figure="note"] { font-size: 0.88rem !important; line-height: 1.52 !important; letter-spacing: 0.01em !important; text-align: center !important; }',
    );
    expect(css).toContain("margin-block-end: 1.1em !important");
    expect(css).toContain("text-indent: 2em !important");
    expect(css).toContain("max-width: 36em");
    expect(css).toContain("padding-inline: 1.25rem");
    expect(css).not.toContain("h1, h2, h3, h4, h5, h6 { font-family:");
    expect(css).not.toContain("h1, h2, h3, h4, h5, h6 { font-size:");
    expect(css).not.toContain("code, kbd, pre, samp");
    expect(css).not.toContain("font-family: serif !important");
    expect(css).not.toContain("Geist");
  });

  it("can enable font override without layout override and the reverse", () => {
    const fontOnly = generateStylesCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: true,
      overrideLayout: false,
    });
    expect(fontOnly).toContain("h1, h2, h3, h4, h5, h6 { font-family: serif !important; }");
    expect(fontOnly).toContain("code, kbd, pre, samp");
    expect(fontOnly).not.toContain("line-height: 1.7 !important");

    const layoutOnly = generateStylesCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: false,
      overrideLayout: true,
    });
    expect(layoutOnly).toContain("line-height: 1.7 !important");
    expect(layoutOnly).not.toContain("h1, h2, h3, h4, h5, h6 { font-family:");
    expect(layoutOnly).not.toContain("code, kbd, pre, samp");
  });

  it("applies font and layout overrides together without flattening headings or code", () => {
    const css = generateStylesCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: true,
      overrideLayout: true,
    });
    expect(css).toContain(
      "html, body, p, div, span, li, blockquote, aside, dt, dd, td, th, a, figcaption, caption, h1, h2, h3, h4, h5, h6 { font-family: serif !important; }",
    );
    expect(css).toContain("code, kbd, pre, samp { font-family: monospace !important; }");
    expect(css).toContain(
      "html, body, p, div, li, blockquote, aside, dd { font-size: 16px !important; line-height: 1.7 !important; letter-spacing: 0em !important; text-align: start !important; }",
    );
    expect(css).toContain("max-width: 42em");
    expect(css).toContain("padding-inline: 1.75rem");
    expect(css).not.toContain("Geist");
  });

  it("includes fallback box styling, excludes footnote asides, and adapts boxes and pre in dark theme", () => {
    const light = generateStylesCss({ ...DARK_STYLES, theme: "light" });
    expect(light).toContain('[data-litera-box="block"]');
    expect(light).toContain('[epub|type~="sidebar"]');
    expect(light).toContain('aside:not([epub|type~="footnote"]');
    expect(light).toContain('[data-litera-box="title"], [data-litera-box="title"] p');
    expect(light).toContain("text-indent: 0 !important");
    expect(light).toContain('[data-litera-box="title"]:not(:last-child) { margin-block-end: 0.5em !important; }');
    expect(light).not.toContain('[data-litera-box="title"] { background-color: transparent !important;');

    const dark = generateStylesCss({ ...DARK_STYLES, theme: "dark" });
    expect(dark).toContain("background-color: color-mix(in srgb, currentColor 6%, transparent) !important;");
    expect(dark).toContain("border-color: color-mix(in srgb, currentColor 18%, transparent) !important;");
    expect(dark).toContain('[data-litera-box="title"] { background-color: transparent !important;');
    expect(dark).toContain("pre { background-color: color-mix(in srgb, currentColor 5%, transparent) !important;");
    expect(dark).toContain(':where(:is(p, div, section, article, header, footer, main, li, dt, dd, h1, h2, h3, h4, h5, h6, td, th):not([data-litera-figure="caption"], [data-litera-figure="note"])) { color: inherit !important; }');
    expect(dark).toContain("mark { background-color: color-mix(in srgb, #f59e0b 28%, transparent) !important; color: inherit !important; }");
    expect(dark).toContain(":is(table) th { background-color: color-mix(in srgb, currentColor 6%, transparent) !important; }");
    expect(dark).toContain("blockquote { border-color: color-mix(in srgb, currentColor 22%, transparent) !important;");
    expect(dark).toContain('figcaption, table caption, [data-litera-figure="caption"] { color: color-mix(in srgb, #cfcfd4 86%, transparent) !important; }');
    expect(dark).toContain('[data-litera-figure="note"] { color: color-mix(in srgb, #cfcfd4 76%, transparent) !important; }');
    expect(dark).toContain('[data-litera-note="item"]) { background-color: transparent !important; border-color: color-mix(in srgb, currentColor 18%, transparent) !important; color: color-mix(in srgb, #cfcfd4 88%, transparent) !important; }');
  });

  it("includes code wrapping, list cleanup, heading hierarchy, footnote blocks, alignment indent guard, micro-typography, and sup/sub stability", () => {
    const css = generateStylesCss({ ...DARK_STYLES, theme: "light" });
    expect(css).toContain("pre { white-space: pre-wrap !important; overflow-wrap: anywhere; max-width: 100%; box-sizing: border-box; }");
    expect(css).toContain(":where(pre, code, kbd, samp) { hyphens: none; -webkit-hyphens: none; text-autospace: no-autospace; text-spacing-trim: space-all; }");
    expect(css).toContain(":where(pre) { font-family:");
    expect(css).toContain(":where(:not(pre) > code) { padding: 0.1em 0.3em;");
    expect(css).toContain(":where(pre) p { text-indent: 0 !important; margin-block-end: 0 !important; }");
    expect(css).toContain(":where(li, dt, dd) p { text-indent: 0 !important; }");
    expect(css).toContain(":where(li, dt, dd) > p:last-child { margin-block-end: 0 !important; }");
    expect(css).toContain(":where(dt) { font-weight: 600; margin-block-start: 0.75em; break-after: avoid; page-break-after: avoid; }");
    expect(css).toContain(
      ":where(h1, h2, h3, h4, h5, h6) { font-weight: 600; line-height: 1.35; text-wrap: balance; text-indent: 0; break-after: avoid; page-break-after: avoid; hyphens: none; -webkit-hyphens: none; }",
    );
    expect(css).toContain(":where(h1) { font-size: 1.5em; margin-block: 1.4em 0.8em; }");
    expect(css).toContain(":where(h1, h2, h3, h4, h5, h6) p { text-indent: 0 !important; margin-block-end: 0 !important; }");
    expect(css).toContain(':where([data-litera-note-first]) { margin-block-start: 1.8em; padding-block-start: 0.9em;');
    expect(css).toContain('[data-litera-note="section"]');
    expect(css).toContain('[data-litera-note="item"]');
    expect(css).toContain('font-size: 0.92rem; line-height: 1.6; color: color-mix(in srgb, currentColor 88%, transparent);');
    expect(css).toContain('p:is([align="center"], [align="right"],');
    expect(css).toContain('[data-litera-align="center"], [data-litera-align="right"]) { text-indent: 0 !important; }');
    expect(css).toContain(":where(sup, sub) { line-height: 0; }");
    expect(css).toContain("vertical-align: super !important; line-height: 0 !important;");
    // Hyphens auto only turns on when textAlign is justify.
    expect(css).not.toContain("hyphens: auto");
  });
});

const DARK_STYLES = {
  fontSize: 16,
  fontFamily: "serif",
  fontWeight: 400,
  theme: "dark",
  lineHeight: 1.7,
  contentWidth: 42,
  pagePadding: 1.75,
  textAlign: "start" as const,
  letterSpacing: 0,
  paragraphSpacing: 1,
  firstLineIndent: 2,
  overrideFont: false,
  overrideLayout: false,
};

describe("footnotePopupCss", () => {
  it("clears page chrome and first-line indent", () => {
    const css = footnotePopupCss();
    expect(css).toContain("background: transparent !important");
    expect(css).toContain("min-height: 0 !important");
    expect(css).toContain("height: auto !important");
    expect(css).toContain("max-width: none !important");
    expect(css).toContain("margin-inline: 0 !important");
    expect(css).toContain("padding: 0.75rem !important");
    expect(css).toContain("text-indent: 0 !important");
    expect(css).toContain("margin-block-start: 0 !important");
    expect(css).toContain("margin-block-end: 0.5em !important");
    expect(css).toContain("border-block-start: none !important");
  });

  it("wins over generateStylesCss text-indent when appended", () => {
    const combined = `${generateStylesCss(DARK_STYLES)}\n${footnotePopupCss()}`;
    expect(combined).toContain("text-indent: 2em !important");
    expect(combined.lastIndexOf("text-indent: 0 !important")).toBeGreaterThan(
      combined.lastIndexOf("text-indent: 2em !important"),
    );
  });
});

describe("bookSettingsSnapshot", () => {
  it("writes only overridden keys and never emits pageMargin or theme", () => {
    expect(
      bookSettingsSnapshot(
        {
          fontSize: 18,
          fontFamily: "serif",
          lineHeight: "compact",
          pageMargin: "wide",
          textAlign: "justify",
          theme: "dark",
        },
        undefined,
        "lineHeight",
      ),
    ).toEqual({
      fontSize: 18,
      fontFamily: "serif",
      contentWidth: 52,
      pagePadding: 2.5,
      textAlign: "justify",
    });
  });

  it("can omit fonts when they are not overridden", () => {
    expect(bookSettingsSnapshot({ textAlign: "justify" })).toEqual({
      textAlign: "justify",
    });
  });

  it("treats book false as a real override and can omit it", () => {
    expect(isTypographyOverridden({ overrideFont: false }, "overrideFont")).toBe(true);
    expect(isTypographyOverridden({ overrideLayout: true }, "overrideLayout")).toBe(true);
    expect(isTypographyOverridden({}, "overrideFont")).toBe(false);
    expect(
      bookSettingsSnapshot({ overrideFont: false, overrideLayout: true }),
    ).toEqual({
      overrideFont: false,
      overrideLayout: true,
    });
    expect(
      bookSettingsSnapshot({ overrideFont: false, textAlign: "justify" }, undefined, "overrideFont"),
    ).toEqual({
      textAlign: "justify",
    });
  });

  it("treats fontWeight as a real override and can omit it to restore the default", () => {
    expect(isTypographyOverridden({ fontWeight: 550 }, "fontWeight")).toBe(true);
    expect(isTypographyOverridden({}, "fontWeight")).toBe(false);
    expect(bookSettingsSnapshot({ fontWeight: 550 })).toEqual({ fontWeight: 550 });
    expect(
      bookSettingsSnapshot({ fontWeight: 550, textAlign: "justify" }, undefined, "fontWeight"),
    ).toEqual({ textAlign: "justify" });
  });

  it("treats columnCount as a real override and can omit it to restore the default", () => {
    expect(isTypographyOverridden({ columnCount: 3 }, "columnCount")).toBe(true);
    expect(isTypographyOverridden({}, "columnCount")).toBe(false);
    expect(bookSettingsSnapshot({ columnCount: 1 })).toEqual({ columnCount: 1 });
    expect(
      bookSettingsSnapshot({ columnCount: 1, textAlign: "justify" }, undefined, "columnCount"),
    ).toEqual({ textAlign: "justify" });
  });
});

describe("generatePreviewCss", () => {
  it("scopes selectors to .litera-typography-preview and includes typography props", () => {
    const css = generatePreviewCss({
      fontSize: 18,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "light",
      lineHeight: 2,
      contentWidth: 36,
      pagePadding: 1.25,
      textAlign: "justify",
      letterSpacing: 0.02,
      paragraphSpacing: 1.1,
      firstLineIndent: 2,
      overrideFont: true,
      overrideLayout: true,
    });
    expect(css).toContain(".litera-typography-preview {");
    expect(css).toContain(".litera-typography-preview p {");
    expect(css).toContain("font-family: serif;");
    expect(css).toContain("font-size: 18px");
    expect(css).toContain("font-weight: 400");
    expect(css).toContain("line-height: 2");
    expect(css).toContain("letter-spacing: 0.02em");
    expect(css).toContain("max-width: 36em");
    expect(css).toContain("margin-inline: auto");
    expect(css).toContain("padding-inline: 1.25rem");
    expect(css).toContain("text-align: justify");
    expect(css).toContain("margin-block-end: 1.1em");
    expect(css).toContain("text-indent: 2em");
  });

  it("does not inject html/body selectors or global background/color", () => {
    const css = generatePreviewCss({
      fontSize: 16,
      fontFamily: "serif",
      fontWeight: 400,
      theme: "dark",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: true,
      overrideLayout: true,
    });
    expect(css).not.toContain("html, body");
    expect(css).not.toContain("html,body");
    expect(css).not.toContain("background");
    expect(css).not.toContain("!important");
  });

  it("quotes named fonts via cssFontFamily and never emits Geist", () => {
    const css = generatePreviewCss({
      fontSize: 16,
      fontFamily: "Noto Sans",
      fontWeight: 400,
      theme: "light",
      lineHeight: 1.7,
      contentWidth: 42,
      pagePadding: 1.75,
      textAlign: "start",
      letterSpacing: 0,
      paragraphSpacing: 1,
      firstLineIndent: 0,
      overrideFont: true,
      overrideLayout: false,
    });
    expect(css).toContain('font-family: "Noto Sans", serif');
    expect(css).not.toContain("Geist");
  });
});
