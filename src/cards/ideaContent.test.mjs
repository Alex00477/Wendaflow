import test from "node:test";
import assert from "node:assert/strict";
import { ideaDisplayContent } from "./ideaContent.mjs";

test("renders legacy idea title and body in one markdown content string", () => {
  const node = { type: "thought", title: "A useful idea", content: "**Keep** the details." };
  assert.equal(ideaDisplayContent(node), "# A useful idea\n\n**Keep** the details.");
  assert.deepEqual(node, { type: "thought", title: "A useful idea", content: "**Keep** the details." });
});

test("does not duplicate ideas whose title already contains their body", () => {
  assert.equal(ideaDisplayContent({ title: "One thought", content: " One  thought " }), " One  thought ");
  assert.equal(ideaDisplayContent({ title: "Title only", content: "" }), "Title only");
});
