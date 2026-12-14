import { expect, test } from "vitest";
import { renderMarkdown } from "../src/render.ts";

test("Markdown tables and code blocks are keyboard accessible without enabling raw attributes", () => {
  const html = renderMarkdown([
    "| File | Size |", "| --- | --- |", "| a | 10 |", "",
    ">     code", "", "Inline `code` and [link](https://example.org/).", "",
    '<table tabindex="5"><tr><td>raw</td></tr></table>',
  ].join("\n"));
  expect(html).toContain('<table tabindex="0">');
  expect(html).toContain('<pre tabindex="0"><code>code');
  expect(html.match(/tabindex=/g)).toHaveLength(2);
  expect(html).toContain('rel="ugc nofollow noopener"');
  expect(html).not.toContain('tabindex="5"');
});
