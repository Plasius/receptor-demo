import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildXlsx } from "@/server/export/xlsx";

function parts(buffer: Buffer) {
  const files = unzipSync(new Uint8Array(buffer));
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

describe("buildXlsx", () => {
  it("is a zip with every part a spreadsheet needs", () => {
    const files = parts(buildXlsx("Lejátszók", [["Azonosító", "Típus"]]));
    expect(Object.keys(files).sort()).toEqual(
      ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"].sort(),
    );
    expect(files["xl/workbook.xml"]).toContain('name="Lejátszók"');
  });

  it("writes rows in order, the first bold, with Hungarian text intact", () => {
    const sheet = parts(buildXlsx("S", [["Azonosító", "Típus"], ["DEMO-01-1", "Képernyő"], ["DEMO-01-3", "Totem"]]))["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Azonosító</t>');
    expect(sheet).toContain('<c r="B2" t="inlineStr"><is><t xml:space="preserve">Képernyő</t>');
    expect(sheet).toContain('<c r="A3" t="inlineStr"><is><t xml:space="preserve">DEMO-01-3</t>');
    expect(sheet.indexOf("DEMO-01-1")).toBeLessThan(sheet.indexOf("DEMO-01-3"));
  });

  it("escapes XML and keeps a formula-like value as plain text", () => {
    const sheet = parts(buildXlsx("S", [["=1+1 <a> & \"b\"\u0001"]]))["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain("=1+1 &lt;a&gt; &amp; &quot;b&quot;</t>");
    expect(sheet).not.toContain("<f>");
  });
});
