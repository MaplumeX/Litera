// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { BOX_ATTR, markReaderBoxes } from "./reader-boxes";
import { FIGURE_ATTR, markReaderFigures } from "./reader-figures";
import { markReaderFootnotes, NOTE_ATTR, NOTE_FIRST_ATTR } from "./reader-footnotes";

function chapter(html: string): Document {
  const doc = document.implementation.createHTMLDocument("chapter");
  doc.body.innerHTML = html;
  return doc;
}

describe("markReaderFootnotes", () => {
  it("tags EPUB 3 semantic footnote/endnote sections and items in HTML and XHTML", () => {
    const doc = chapter(`
      <p>正文段落。</p>
      <section epub:type="endnotes">
        <ol>
          <li epub:type="endnote"><p>第一条尾注。</p></li>
          <li epub:type="rearnote"><p>第二条后注。</p></li>
        </ol>
      </section>
      <aside role="doc-footnote"><p>单条 ARIA 脚注。</p></aside>
    `);

    markReaderFootnotes(doc);

    expect(doc.querySelector("section")!.getAttribute(NOTE_ATTR)).toBe("section");
    expect(doc.querySelector('li[epub\\:type="endnote"]')!.getAttribute(NOTE_ATTR)).toBe("item");
    expect(doc.querySelector('li[epub\\:type="rearnote"]')!.getAttribute(NOTE_ATTR)).toBe("item");
    expect(doc.querySelector("aside")!.getAttribute(NOTE_ATTR)).toBe("item");
    // Inside a section, items should not get `data-litera-note-first`.
    expect(doc.querySelector('li[epub\\:type="endnote"]')!.getAttribute(NOTE_FIRST_ATTR)).toBeNull();
    // Standalone aside preceded by a note section shouldn't draw a second divider.
    expect(doc.querySelector("aside")!.getAttribute(NOTE_FIRST_ATTR)).toBeNull();

    // Namespaced XHTML epub:type attribute
    const xmlDoc = document.implementation.createDocument(
      "http://www.w3.org/1999/xhtml",
      "html",
      null,
    );
    const body = xmlDoc.createElementNS("http://www.w3.org/1999/xhtml", "body");
    const prose = xmlDoc.createElementNS("http://www.w3.org/1999/xhtml", "p");
    prose.textContent = "正文内容。";
    const fnAside = xmlDoc.createElementNS("http://www.w3.org/1999/xhtml", "aside");
    fnAside.setAttributeNS("http://www.idpf.org/2007/ops", "epub:type", "footnote");
    fnAside.textContent = "① XML 脚注。";
    body.appendChild(prose);
    body.appendChild(fnAside);
    xmlDoc.documentElement.appendChild(body);

    markReaderFootnotes(xmlDoc);

    expect(fnAside.getAttribute(NOTE_ATTR)).toBe("item");
    expect(fnAside.getAttribute(NOTE_FIRST_ATTR)).toBe("true");
  });

  it("tags classed English and Chinese footnote containers and items", () => {
    const doc = chapter(`
      <p>正文。</p>
      <div class="footnotes">
        <p class="footnote-item">1. English footnote.</p>
        <p class="footnote-item">2. Second footnote.</p>
      </div>
      <div class="duokan-footnote-list">
        <p class="duokan-footnote">① 多看脚注。</p>
      </div>
      <div class="jiaozhu">
        <p class="zhu1">〔1〕中文脚注。</p>
      </div>
    `);

    markReaderFootnotes(doc);

    expect(doc.querySelector(".footnotes")!.getAttribute(NOTE_ATTR)).toBe("section");
    expect(doc.querySelector(".footnote-item")!.getAttribute(NOTE_ATTR)).toBe("item");
    expect(doc.querySelector(".duokan-footnote-list")!.getAttribute(NOTE_ATTR)).toBe("section");
    expect(doc.querySelector(".duokan-footnote")!.getAttribute(NOTE_ATTR)).toBe("item");
    expect(doc.querySelector(".jiaozhu")!.getAttribute(NOTE_ATTR)).toBe("section");
    expect(doc.querySelector(".zhu1")!.getAttribute(NOTE_ATTR)).toBe("item");
  });

  it("detects unclassed footnote items targeted by in-chapter noteref links and marks only the first item", () => {
    const doc = chapter(`
      <p>前文观点<a href="#note-1"><sup>①</sup></a>与后续论证<sup><a href="#note-2">②</a></sup>。</p>
      <p id="note-1">① 第一条无类名脚注。</p>
      <p><a id="note-2"></a><sup>②</sup> 第二条锚点内嵌式脚注。</p>
    `);

    markReaderFootnotes(doc);

    const ps = Array.from(doc.querySelectorAll("p"));
    expect(ps[0].getAttribute(NOTE_ATTR)).toBeNull();
    expect(ps[1].getAttribute(NOTE_ATTR)).toBe("item");
    expect(ps[1].getAttribute(NOTE_FIRST_ATTR)).toBe("true");
    expect(ps[2].getAttribute(NOTE_ATTR)).toBe("item");
    expect(ps[2].getAttribute(NOTE_FIRST_ATTR)).toBeNull();
  });

  it("skips data-litera-note-first when preceded by an <hr> or heading", () => {
    const doc = chapter(`
      <p>正文。</p>
      <hr />
      <p class="footnote">① 已有分隔线。</p>
      <h3>注释</h3>
      <p class="footnote">② 已有注释标题。</p>
    `);

    markReaderFootnotes(doc);

    const notes = Array.from(doc.querySelectorAll(".footnote"));
    expect(notes[0].getAttribute(NOTE_ATTR)).toBe("item");
    expect(notes[0].getAttribute(NOTE_FIRST_ATTR)).toBeNull();
    expect(notes[1].getAttribute(NOTE_ATTR)).toBe("item");
    expect(notes[1].getAttribute(NOTE_FIRST_ATTR)).toBeNull();
  });

  it("avoids misclassifying callout boxes, inline noterefs, nav links, or figures and stays CFI-safe", () => {
    const doc = chapter(`
      <nav epub:type="toc"><ol><li class="footnote"><a href="#ch1">第一章</a></li></ol></nav>
      <div class="note-box" style="border: 1px solid #ccc; padding: 8px;">
        <p><strong>注意</strong></p>
        <p>这是一个提示框，不是脚注。</p>
      </div>
      <div class="duokan-image-single">
        <img src="fig.png" />
        <p class="duokan-image-subtitle">注：图注。</p>
      </div>
      <p>正文引用<a class="footnote" epub:type="noteref" href="#fn1">1</a>。</p>
      <div class="footnotes" style="border-top: 1px solid #ccc; background-color: #f8f8f8; padding: 8px;">
        <p id="fn1">1. 真正的脚注区不应被误标为专栏框。</p>
      </div>
    `);

    const beforeCount = doc.body.querySelectorAll("*").length;
    markReaderFigures(doc);
    markReaderFootnotes(doc);
    markReaderFootnotes(doc);
    markReaderBoxes(doc);

    expect(doc.body.querySelectorAll("*").length).toBe(beforeCount);
    expect(doc.querySelector("nav li")!.getAttribute(NOTE_ATTR)).toBeNull();
    expect(doc.querySelector(".note-box")!.getAttribute(NOTE_ATTR)).toBeNull();
    expect(doc.querySelector(".note-box")!.getAttribute(BOX_ATTR)).toBe("block");
    expect(doc.querySelector(".duokan-image-subtitle")!.getAttribute(FIGURE_ATTR)).toBe("note");
    expect(doc.querySelector(".duokan-image-subtitle")!.getAttribute(NOTE_ATTR)).toBeNull();
    expect(doc.querySelector("a.footnote")!.getAttribute(NOTE_ATTR)).toBeNull();
    expect(doc.querySelector(".footnotes")!.getAttribute(NOTE_ATTR)).toBe("section");
    expect(doc.querySelector(".footnotes")!.getAttribute(BOX_ATTR)).toBeNull();
    expect(doc.querySelector("#fn1")!.getAttribute(NOTE_ATTR)).toBe("item");
  });
});
