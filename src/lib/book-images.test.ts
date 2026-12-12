import { describe, expect, it } from "vitest";
import {
  canonicalBookImageSrc,
  extractBookImageSources,
  isBookImageHref,
  resolveBookImageSrc,
  stripBookImages,
} from "./book-images";

describe("book-images", () => {
  it("recognizes book-image: hrefs and resolves packaged EPUB paths safely", () => {
    expect(isBookImageHref("book-image:OPS/images/fig1.png")).toBe(true);
    expect(isBookImageHref("OPS/images/fig1.png")).toBe(false);
    expect(isBookImageHref("https://example.com/a.png")).toBe(false);
    expect(isBookImageHref("cite:0")).toBe(false);

    expect(resolveBookImageSrc("book-image:OPS/images/fig1.png")).toBe("OPS/images/fig1.png");
    expect(resolveBookImageSrc("book-image:/OPS/images/fig1.png")).toBe("OPS/images/fig1.png");
    expect(resolveBookImageSrc("OPS/images/fig%201.png")).toBe("OPS/images/fig%201.png");

    expect(resolveBookImageSrc("book-image:")).toBeNull();
    expect(resolveBookImageSrc("book-image:https://example.com/a.png")).toBeNull();
    expect(resolveBookImageSrc("book-image://example.com/a.png")).toBeNull();
    expect(resolveBookImageSrc("https://example.com/a.png")).toBeNull();
    expect(resolveBookImageSrc("data:image/png;base64,AAA")).toBeNull();
    expect(resolveBookImageSrc("blob:http://localhost/1")).toBeNull();
    expect(resolveBookImageSrc("/assets/local.png")).toBeNull();
  });

  it("extracts canonical embedded book image paths while ignoring code and external URLs", () => {
    const md = [
      "如图：",
      "![图 1](book-image:OPS/images/fig%201.png)",
      "![图 2](OPS/images/fig2.jpg)",
      "![外链](https://example.com/ext.png)",
      "`![代码内](book-image:OPS/images/inline-code.png)`",
      "```md",
      "![围栏内](book-image:OPS/images/fence.png)",
      "```",
    ].join("\n\n");

    const extracted = extractBookImageSources(md);
    expect([...extracted]).toEqual([
      canonicalBookImageSrc("OPS/images/fig 1.png"),
      "OPS/images/fig2.jpg",
    ]);
  });

  it("strips internal book image syntax cleanly for copy and export", () => {
    const md = [
      "如架构图所示：",
      "",
      "![图 3-1 系统架构](book-image:OPS/images/arch.png)",
      "",
      "![](book-image:OPS/images/unnamed.png)",
      "",
      "外链保持不变：![logo](https://example.com/logo.png)",
      "",
      "示例语法：`![说明](book-image:OPS/example.png)`",
    ].join("\n");

    expect(stripBookImages(md)).toBe(
      [
        "如架构图所示：",
        "",
        "[图 3-1 系统架构]",
        "",
        "外链保持不变：![logo](https://example.com/logo.png)",
        "",
        "示例语法：`![说明](book-image:OPS/example.png)`",
      ].join("\n"),
    );

    expect(stripBookImages("  普通文本不变  ")).toBe("  普通文本不变  ");
  });
});
