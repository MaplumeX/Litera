// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { ALIGN_ATTR, BOX_ATTR, markReaderAlignments, markReaderBoxes } from "./reader-boxes";
import { FIGURE_ATTR, markReaderFigures } from "./reader-figures";

function chapter(html: string, css?: string): Document {
  const doc = document.implementation.createHTMLDocument("chapter");
  if (css) {
    const style = doc.createElement("style");
    style.textContent = css;
    doc.head.appendChild(style);
  }
  doc.body.innerHTML = html;
  return doc;
}

describe("markReaderBoxes", () => {
  it("tags semantic <aside>, epub:type sidebar/tip/warning, and role=complementary/note boxes", () => {
    const doc = chapter(`
      <p>正文段落。</p>
      <aside>
        <h3>延伸阅读</h3>
        <p>相关背景资料。</p>
      </aside>
      <div epub:type="sidebar">
        <p class="box-title">专栏 1-1</p>
        <p>财政收支概览。</p>
      </div>
      <section epub:type="tip">
        <p><strong>小提示</strong></p>
        <p>注意区分名义利率与实际利率。</p>
      </section>
      <div role="complementary">
        <p>补充说明。</p>
      </div>
    `);

    markReaderBoxes(doc);

    const aside = doc.querySelector("aside")!;
    expect(aside.getAttribute(BOX_ATTR)).toBe("block");
    expect(aside.querySelector("h3")!.getAttribute(BOX_ATTR)).toBe("title");

    const sidebar = doc.querySelector('[epub\\:type="sidebar"]')!;
    expect(sidebar.getAttribute(BOX_ATTR)).toBe("block");
    expect(sidebar.querySelector(".box-title")!.getAttribute(BOX_ATTR)).toBe("title");

    const tip = doc.querySelector('[epub\\:type="tip"]')!;
    expect(tip.getAttribute(BOX_ATTR)).toBe("block");
    expect(tip.querySelector("p")!.getAttribute(BOX_ATTR)).toBe("title");

    expect(doc.querySelector('[role="complementary"]')!.getAttribute(BOX_ATTR)).toBe("block");
  });

  it("excludes footnote, endnote, rearnote, and pagebreak <aside> elements (HTML and XML)", () => {
    const doc = chapter(`
      <aside epub:type="footnote"><p>① 脚注正文。</p></aside>
      <aside epub:type="endnote"><p>尾注正文。</p></aside>
      <aside epub:type="rearnote"><p>后注正文。</p></aside>
      <aside epub:type="note"><p>注释正文。</p></aside>
      <aside role="doc-footnote"><p>ARIA 脚注。</p></aside>
    `);

    markReaderBoxes(doc);

    for (const aside of Array.from(doc.querySelectorAll("aside"))) {
      expect(aside.getAttribute(BOX_ATTR)).toBeNull();
    }

    // Namespaced XHTML epub:type attribute
    const xmlDoc = document.implementation.createDocument(
      "http://www.w3.org/1999/xhtml",
      "html",
      null,
    );
    const body = xmlDoc.createElementNS("http://www.w3.org/1999/xhtml", "body");
    const footnoteAside = xmlDoc.createElementNS("http://www.w3.org/1999/xhtml", "aside");
    footnoteAside.setAttributeNS("http://www.idpf.org/2007/ops", "epub:type", "footnote");
    footnoteAside.textContent = "XML 脚注";
    const sidebarDiv = xmlDoc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    sidebarDiv.setAttributeNS("http://www.idpf.org/2007/ops", "epub:type", "sidebar");
    sidebarDiv.textContent = "XML 专栏";
    body.appendChild(footnoteAside);
    body.appendChild(sidebarDiv);
    xmlDoc.documentElement.appendChild(body);

    markReaderBoxes(xmlDoc);

    expect(footnoteAside.getAttribute(BOX_ATTR)).toBeNull();
    expect(sidebarDiv.getAttribute(BOX_ATTR)).toBe("block");
  });

  it("tags classed boxes across English and Chinese EPUB conventions without double-tagging inner wrappers", () => {
    const doc = chapter(`
      <p>前文。</p>
      <div class="box border-box">
        <div class="box-inner">
          <p class="box-title">框文标题</p>
          <p>框文正文。</p>
        </div>
      </div>
      <div class="callout-warning">
        <header><p>注意事项</p></header>
        <p>请勿混淆两个概念。</p>
      </div>
      <section class="zhuanlan-1">
        <p class="biaoti">专栏：地方债</p>
        <p>专栏内容。</p>
      </section>
      <div class="kuangwen">
        <p>框文内容。</p>
      </div>
    `);

    markReaderBoxes(doc);

    const box = doc.querySelector(".box")!;
    expect(box.getAttribute(BOX_ATTR)).toBe("block");
    expect(doc.querySelector(".box-inner")!.getAttribute(BOX_ATTR)).toBeNull();
    expect(doc.querySelector(".box-title")!.getAttribute(BOX_ATTR)).toBe("title");

    const callout = doc.querySelector(".callout-warning")!;
    expect(callout.getAttribute(BOX_ATTR)).toBe("block");
    expect(callout.querySelector("header")!.getAttribute(BOX_ATTR)).toBe("title");

    const zhuanlan = doc.querySelector(".zhuanlan-1")!;
    expect(zhuanlan.getAttribute(BOX_ATTR)).toBe("block");
    expect(zhuanlan.querySelector(".biaoti")!.getAttribute(BOX_ATTR)).toBe("title");

    expect(doc.querySelector(".kuangwen")!.getAttribute(BOX_ATTR)).toBe("block");
  });

  it("does NOT misclassify figures, layout utilities, chapter wrappers, or pure table wrappers", () => {
    const doc = chapter(`
      <div class="chapter-box">
        <h1>第一章</h1>
        <p>很长的正文段落内容，用来模拟整章包裹容器。</p>
        <div class="duokan-image-single">
          <img src="map.png"/>
          <p class="duokan-image-maintitle">图 1-1 地图</p>
        </div>
        <aside class="figure">
          <img src="chart.png"/>
          <p>图 1-2 图表</p>
        </aside>
        <div class="border-box"><p>普通布局块。</p></div>
        <div class="flexbox"><p>弹性布局块。</p></div>
        <div style="border: 1px solid #ccc;">
          <table><tr><td>单元格</td></tr></table>
        </div>
      </div>
    `);

    markReaderFigures(doc);
    markReaderBoxes(doc);

    expect(doc.querySelector(".chapter-box")!.getAttribute(BOX_ATTR)).toBeNull();
    expect(doc.querySelector(".duokan-image-single")!.getAttribute(FIGURE_ATTR)).toBe("block");
    expect(doc.querySelector(".duokan-image-single")!.getAttribute(BOX_ATTR)).toBeNull();
    expect(doc.querySelector("aside.figure")!.getAttribute(FIGURE_ATTR)).toBe("block");
    expect(doc.querySelector("aside.figure")!.getAttribute(BOX_ATTR)).toBeNull();
    expect(doc.querySelector(".border-box")!.getAttribute(BOX_ATTR)).toBeNull();
    expect(doc.querySelector(".flexbox")!.getAttribute(BOX_ATTR)).toBeNull();
    expect(doc.querySelector("table")!.parentElement!.getAttribute(BOX_ATTR)).toBeNull();
  });

  it("detects unnamed publisher-styled boxes with borders or shaded backgrounds, but skips plain white wrappers", () => {
    const doc = chapter(`
      <p>正文一。</p>
      <div class="calibre12" style="border: 1px solid #cccccc; padding: 12px;">
        <p><strong>案例 1</strong></p>
        <p>带四边边框的无语义框。</p>
      </div>
      <div class="calibre13" style="background-color: #f5f5f5; padding: 10px;">
        <p>带浅灰底色的框。</p>
      </div>
      <div class="calibre14" style="border-left: 3px solid #666; padding-left: 12px;">
        <p>带左侧强调线的框。</p>
      </div>
      <div class="calibre15" style="border-top: 1px solid #999; border-bottom: 1px solid #999; padding-top: 8px; padding-bottom: 8px;">
        <p>带上下细线的学术框。</p>
      </div>
      <div class="plain-white" style="background-color: #ffffff;">
        <p>纯白底无边框容器不应误标。</p>
      </div>
    `);

    markReaderBoxes(doc);

    expect(doc.querySelector(".calibre12")!.getAttribute(BOX_ATTR)).toBe("block");
    expect(doc.querySelector(".calibre12 p")!.getAttribute(BOX_ATTR)).toBe("title");
    expect(doc.querySelector(".calibre13")!.getAttribute(BOX_ATTR)).toBe("block");
    expect(doc.querySelector(".calibre14")!.getAttribute(BOX_ATTR)).toBe("block");
    expect(doc.querySelector(".calibre15")!.getAttribute(BOX_ATTR)).toBe("block");
    expect(doc.querySelector(".plain-white")!.getAttribute(BOX_ATTR)).toBeNull();
  });

  it("does not misclassify a full bold sentence as a box title and stays idempotent & CFI-safe", () => {
    const doc = chapter(`
      <aside>
        <p><strong>这是一句很长的整段加粗正文，末尾还有句号，所以不应该被当成框文标题。</strong></p>
        <p>第二段内容。</p>
      </aside>
    `);
    const beforeCount = doc.body.querySelectorAll("*").length;

    markReaderBoxes(doc);
    markReaderBoxes(doc);

    expect(doc.body.querySelectorAll("*").length).toBe(beforeCount);
    expect(doc.querySelector("aside")!.getAttribute(BOX_ATTR)).toBe("block");
    expect(doc.querySelector("aside p")!.getAttribute(BOX_ATTR)).toBeNull();
  });
});

describe("markReaderAlignments", () => {
  it("tags centered and right-aligned paragraphs from align attributes, inline styles, and stylesheets", () => {
    const doc = chapter(
      `
      <p>普通正文。</p>
      <p align="center">居中题词</p>
      <p align="right">——作者</p>
      <p style="text-align: center;">行内居中</p>
      <p style="text-align: right;">2026 年春</p>
      <p class="epigraph">样式表居中</p>
      <p class="signature">样式表右对齐</p>
      <p dir="rtl" style="direction: rtl;" class="rtl-p">RTL 正文</p>
    `,
      `
      .epigraph { text-align: center; }
      .signature { text-align: right; }
      .rtl-p { text-align: right; direction: rtl; }
    `,
    );

    // Attach defaultView-like getComputedStyle for stylesheet rules if jsdom document lacks defaultView.
    const ps = Array.from(doc.querySelectorAll("p"));
    markReaderAlignments(doc);

    expect(ps[0].getAttribute(ALIGN_ATTR)).toBeNull();
    expect(ps[1].getAttribute(ALIGN_ATTR)).toBe("center");
    expect(ps[2].getAttribute(ALIGN_ATTR)).toBe("right");
    expect(ps[3].getAttribute(ALIGN_ATTR)).toBe("center");
    expect(ps[4].getAttribute(ALIGN_ATTR)).toBe("right");

    // Verify stylesheet-driven detection against the live window document where getComputedStyle evaluates CSS rules,
    // including when Litera's own overrideLayout stylesheet is already injected into doc.head.
    const authorStyle = document.createElement("style");
    authorStyle.textContent =
      ".t-center { text-align: center; } .t-right { text-align: right; } .t-rtl { text-align: right; direction: rtl; } .ch-wrap { text-align: center; } .num-cell { text-align: right; }";
    document.head.appendChild(authorStyle);
    const literaStyle = document.createElement("style");
    literaStyle.textContent =
      'html, body, p, div { text-align: start !important; } [data-litera-align="center"] { text-align: center !important; }';
    document.head.appendChild(literaStyle);
    const host = document.createElement("div");
    host.innerHTML = `
      <p class="t-center">样式表居中</p>
      <p class="t-right">样式表右对齐</p>
      <p class="t-rtl">RTL 段落</p>
      <div class="ch-wrap"><h1>居中章节标题</h1></div>
      <table>
        <tr><th>默认表头</th><th align="right">显式右对齐表头</th></tr>
        <tr><td>普通列</td><td class="num-cell">123.45</td></tr>
      </table>
    `;
    document.body.appendChild(host);
    try {
      markReaderAlignments(document);
      expect(host.querySelector(".t-center")!.getAttribute(ALIGN_ATTR)).toBe("center");
      expect(host.querySelector(".t-right")!.getAttribute(ALIGN_ATTR)).toBe("right");
      expect(host.querySelector(".t-rtl")!.getAttribute(ALIGN_ATTR)).toBeNull();
      expect(host.querySelector("h1")!.getAttribute(ALIGN_ATTR)).toBe("center");
      expect(host.querySelector(".num-cell")!.getAttribute(ALIGN_ATTR)).toBe("right");
      const ths = host.querySelectorAll("th");
      expect(ths[0].getAttribute(ALIGN_ATTR)).toBeNull();
      expect(ths[1].getAttribute(ALIGN_ATTR)).toBe("right");
      // Litera's stylesheet must be restored intact after inspection.
      expect(literaStyle.textContent).toContain("text-align: start !important;");
    } finally {
      host.remove();
      literaStyle.remove();
      authorStyle.remove();
    }
  });
});
