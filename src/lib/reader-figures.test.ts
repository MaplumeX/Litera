// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  extractFigureMetadata,
  FIGURE_ATTR,
  FIGURE_FOLLOWS_ATTR,
  FIGURE_KEEP_NEXT_ATTR,
  FIGURE_POS_ATTR,
  isCaptionText,
  isMeaningfulAlt,
  isNoteText,
  markReaderFigures,
} from "./reader-figures";

function chapter(html: string): Document {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "text/html");
}

describe("isCaptionText & isNoteText & isMeaningfulAlt", () => {
  it("recognizes Chinese and English figure titles while rejecting prose references", () => {
    expect(isCaptionText("图 1-1 地方财政收支结构")).toBe(true);
    expect(isCaptionText("图1：不同地区的增长对比")).toBe(true);
    expect(isCaptionText("附图三 古代运河路线图")).toBe(true);
    expect(isCaptionText("Figure 2.1: System architecture")).toBe(true);
    expect(isCaptionText("Fig. 3 Market share in 2024")).toBe(true);

    // Body prose referring to a figure must NOT be misclassified as a caption.
    expect(isCaptionText("图1显示了改革之后地方财政收入的显著增长。")).toBe(false);
    expect(isCaptionText("图 2 表明，城市化进程正在加速。")).toBe(false);
    expect(isCaptionText("如图 1 所示，需求曲线向右下方倾斜。")).toBe(false);
    expect(isCaptionText("Figure 1 shows that revenue doubled in Q4.")).toBe(false);
    expect(isCaptionText("Fig. 2 illustrates how packets travel through the mesh.")).toBe(false);
    expect(isCaptionText("第二天清晨，雾气散去。")).toBe(false);
  });

  it("recognizes Chinese and English figure notes and source citations", () => {
    expect(isNoteText("注：数据截至 2024 年底。")).toBe(true);
    expect(isNoteText("图注：虚线代表预测区间。")).toBe(true);
    expect(isNoteText("资料来源：国家统计局，2023 年。")).toBe(true);
    expect(isNoteText("（来源：作者整理）")).toBe(true);
    expect(isNoteText("Source: World Bank Open Data, 2024.")).toBe(true);
    expect(isNoteText("Note: Values are adjusted for inflation.")).toBe(true);
    expect(isNoteText("Adapted from Smith et al. (2022).")).toBe(false);
    expect(isNoteText("Adapted from: Smith et al. (2022).")).toBe(true);
    expect(isNoteText("这是一段普通的正文内容。")).toBe(false);
  });

  it("filters generic filename-like alt text from meaningful descriptions", () => {
    expect(isMeaningfulAlt("A map of ancient Rome")).toBe(true);
    expect(isMeaningfulAlt("财政收支柱状图")).toBe(true);
    expect(isMeaningfulAlt("")).toBe(false);
    expect(isMeaningfulAlt("image001.jpg")).toBe(false);
    expect(isMeaningfulAlt("img_12")).toBe(false);
    expect(isMeaningfulAlt("图")).toBe(false);
  });
});

describe("markReaderFigures", () => {
  it("tags semantic <figure> with multi-paragraph <figcaption> (title + note) without mutating DOM nodes", () => {
    const doc = chapter(`
      <p>前文段落。</p>
      <figure>
        <p><img src="chart.png" alt="Chart"/></p>
        <figcaption>
          <p>图 1-1 财政收支对比</p>
          <p>资料来源：国家统计局。</p>
        </figcaption>
      </figure>
      <p>后文段落。</p>
    `);
    const childCountBefore = doc.body.children.length;

    markReaderFigures(doc);

    expect(doc.body.children.length).toBe(childCountBefore);
    const mediaP = doc.querySelector("figure > p")!;
    expect(mediaP.getAttribute(FIGURE_ATTR)).toBe("media");

    const [titleP, noteP] = Array.from(doc.querySelectorAll("figcaption > p"));
    expect(titleP.getAttribute(FIGURE_ATTR)).toBeNull();
    expect(titleP.hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(true);
    expect(noteP.getAttribute(FIGURE_ATTR)).toBe("note");
    expect(noteP.hasAttribute(FIGURE_FOLLOWS_ATTR)).toBe(true);

    expect(extractFigureMetadata(doc.querySelector("img")!)).toEqual({
      caption: "图 1-1 财政收支对比",
      note: "资料来源：国家统计局。",
    });
  });

  it("tags <figcaption> positioned above the image inside <figure>", () => {
    const doc = chapter(`
      <figure>
        <figcaption>Figure 1. Architecture</figcaption>
        <img src="arch.png"/>
      </figure>
    `);

    markReaderFigures(doc);

    const figcaption = doc.querySelector("figcaption")!;
    const img = doc.querySelector("img")!;
    expect(figcaption.getAttribute(FIGURE_POS_ATTR)).toBe("above");
    expect(figcaption.hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(true);
    expect(img.hasAttribute(FIGURE_FOLLOWS_ATTR)).toBe(true);
    expect(extractFigureMetadata(img)).toEqual({ caption: "Figure 1. Architecture" });
  });

  it("tags plain EPUB 2 <p><img/></p> + caption + note chain and leaves following prose untouched", () => {
    const doc = chapter(`
      <p>引言。</p>
      <p><img src="fig3.png"/></p>
      <p>图 3-2 供应链节点分布</p>
      <p>注：红色节点表示核心枢纽。</p>
      <p>来源：作者调研整理。</p>
      <p>接下来我们分析这一结构对成本的影响。</p>
    `);

    markReaderFigures(doc);

    const ps = Array.from(doc.querySelectorAll("p"));
    expect(ps[0].getAttribute(FIGURE_ATTR)).toBeNull();

    expect(ps[1].getAttribute(FIGURE_ATTR)).toBe("media");
    expect(ps[1].hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(true);

    expect(ps[2].getAttribute(FIGURE_ATTR)).toBe("caption");
    expect(ps[2].hasAttribute(FIGURE_FOLLOWS_ATTR)).toBe(true);
    expect(ps[2].hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(true);

    expect(ps[3].getAttribute(FIGURE_ATTR)).toBe("note");
    expect(ps[3].hasAttribute(FIGURE_FOLLOWS_ATTR)).toBe(true);
    expect(ps[3].hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(true);

    expect(ps[4].getAttribute(FIGURE_ATTR)).toBe("note");
    expect(ps[4].hasAttribute(FIGURE_FOLLOWS_ATTR)).toBe(true);
    expect(ps[4].hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(false);

    expect(ps[5].getAttribute(FIGURE_ATTR)).toBeNull();

    expect(extractFigureMetadata(doc.querySelector("img")!)).toEqual({
      caption: "图 3-2 供应链节点分布",
      note: "注：红色节点表示核心枢纽。\n来源：作者调研整理。",
    });
  });

  it("tags captions placed above a standalone image block", () => {
    const doc = chapter(`
      <p>前文。</p>
      <p>图 4-1 系统分层架构</p>
      <p><img src="layers.png"/></p>
      <p>后文。</p>
    `);

    markReaderFigures(doc);

    const ps = Array.from(doc.querySelectorAll("p"));
    expect(ps[1].getAttribute(FIGURE_ATTR)).toBe("caption");
    expect(ps[1].getAttribute(FIGURE_POS_ATTR)).toBe("above");
    expect(ps[1].hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(true);
    expect(ps[2].getAttribute(FIGURE_ATTR)).toBe("media");
    expect(ps[2].hasAttribute(FIGURE_FOLLOWS_ATTR)).toBe(true);
    expect(ps[3].getAttribute(FIGURE_ATTR)).toBeNull();
    expect(extractFigureMetadata(doc.querySelector("img")!)).toEqual({
      caption: "图 4-1 系统分层架构",
    });
  });

  it("tags Duokan figure containers and promotes sole .tuzhu captions without note prefixes", () => {
    const doc = chapter(`
      <div class="duokan-image-single">
        <img src="city.jpg"/>
        <p class="duokan-image-maintitle">图 2-1 城市空间结构</p>
        <p class="duokan-image-subtitle">注：虚线为规划边界</p>
      </div>
      <p><img src="hutong.jpg"/></p>
      <p class="tuzhu">1998 年的北京胡同</p>
    `);

    markReaderFigures(doc);

    const duokan = doc.querySelector(".duokan-image-single")!;
    expect(duokan.getAttribute(FIGURE_ATTR)).toBe("block");
    expect(doc.querySelector(".duokan-image-maintitle")!.getAttribute(FIGURE_ATTR)).toBe("caption");
    expect(doc.querySelector(".duokan-image-subtitle")!.getAttribute(FIGURE_ATTR)).toBe("note");
    expect(extractFigureMetadata(duokan.querySelector("img")!)).toEqual({
      caption: "图 2-1 城市空间结构",
      note: "注：虚线为规划边界",
    });

    const tuzhu = doc.querySelector(".tuzhu")!;
    expect(tuzhu.getAttribute(FIGURE_ATTR)).toBe("caption");
  });

  it("tags unclassed short captions inside explicit figure wrapper divs", () => {
    const doc = chapter(`
      <p>段落一。</p>
      <div class="figure">
        <img src="paris.jpg"/>
        <p>1920 年代的巴黎街景</p>
        <p>摄影：布列松</p>
      </div>
      <p>段落二。</p>
    `);

    markReaderFigures(doc);

    const box = doc.querySelector(".figure")!;
    expect(box.getAttribute(FIGURE_ATTR)).toBe("block");
    const [cap, note] = Array.from(box.querySelectorAll("p"));
    expect(cap.getAttribute(FIGURE_ATTR)).toBe("caption");
    expect(note.getAttribute(FIGURE_ATTR)).toBe("note");
  });

  it("does NOT misclassify inline icons, prose paragraphs, or ornament dividers", () => {
    const doc = chapter(`
      <p>点击 <img src="icon.png" width="16" height="16"/> 按钮即可。</p>
      <p><img src="divider.png" width="120" height="6"/></p>
      <p>图 1 表明，后续的叙述只是正文，不是分割线的图题。</p>
      <p><img src="photo.jpg"/></p>
      <p>第二天清晨，雾气散去。</p>
    `);

    markReaderFigures(doc);

    const ps = Array.from(doc.querySelectorAll("p"));
    // Inline image paragraph untouched.
    expect(ps[0].getAttribute(FIGURE_ATTR)).toBeNull();
    // Ornament divider gets plate (indent-safe) but never steals the next paragraph.
    expect(ps[1].getAttribute(FIGURE_ATTR)).toBe("plate");
    expect(ps[2].getAttribute(FIGURE_ATTR)).toBeNull();
    // Standalone photo is media, but plain narrative prose after it is NOT a caption.
    expect(ps[3].getAttribute(FIGURE_ATTR)).toBe("media");
    expect(ps[3].hasAttribute(FIGURE_KEEP_NEXT_ATTR)).toBe(false);
    expect(ps[4].getAttribute(FIGURE_ATTR)).toBeNull();
  });

  it("treats a single-image cover document as a plate without figure chrome", () => {
    const doc = chapter(`<div class="cover"><img src="cover.jpg"/></div>`);

    markReaderFigures(doc);

    expect(doc.querySelector(".cover")!.getAttribute(FIGURE_ATTR)).toBe("plate");
  });

  it("is idempotent when run repeatedly", () => {
    const doc = chapter(`<p><img src="a.png"/></p><p>图 1 标题</p>`);
    markReaderFigures(doc);
    markReaderFigures(doc);
    const [media, cap] = Array.from(doc.querySelectorAll("p"));
    expect(media.getAttribute(FIGURE_ATTR)).toBe("media");
    expect(cap.getAttribute(FIGURE_ATTR)).toBe("caption");
  });
});
