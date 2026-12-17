import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the image cleanup workspace", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>净图 · 本地图片修复工具<\/title>/);
  assert.match(html, /图片仅在本机处理/);
  assert.match(html, /把图片拖到这里/);
  assert.match(html, /上传图片/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("keeps both canvases mounted before the first upload", async () => {
  const response = await render();
  const html = await response.text();
  assert.equal((html.match(/<canvas/g) ?? []).length, 2);
  assert.match(html, /canvas-wrap is-waiting/);
  assert.match(html, /aria-hidden="true"/);

  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /!hasImage && \(/);
  assert.match(page, /canvas-wrap \$\{!hasImage \? "is-waiting" : ""\}/);
});

test("keeps rectangle pointer capture on the interactive mask canvas", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /event\.currentTarget\.setPointerCapture\(event\.pointerId\)/);
  assert.doesNotMatch(page, /canvas\.setPointerCapture\(event\.pointerId\)/);
  assert.match(page, /drawRectPreview\(startRef\.current, point\)/);
});
