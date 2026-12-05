import { after, before, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";

import puppeteer from "puppeteer";

import { getScrapedData } from "../lib/core.js";
import { scrapeData, validateSelectors } from "../lib/scrape.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.join(__dirname, "..", "bin", "cli.js");

function createFakePage(overrides = {}) {
  return {
    setViewport: mock.fn(async () => {}),
    setUserAgent: mock.fn(async () => {}),
    setDefaultNavigationTimeout: mock.fn(() => {}),
    setDefaultTimeout: mock.fn(() => {}),
    goto: mock.fn(async () => {}),
    content: mock.fn(async () => "<html>mock</html>"),
    evaluate: mock.fn(async () => ({})),
    screenshot: mock.fn(async () => Buffer.from("fake-image")),
    close: mock.fn(async () => {}),
    ...overrides,
  };
}

function createFakeBrowser(page) {
  const fakePage = page || createFakePage();
  return {
    newPage: mock.fn(async () => fakePage),
    close: mock.fn(async () => {}),
    _page: fakePage,
  };
}

function spawnCli(args) {
  return new Promise((resolve) => {
    const proc = spawn("node", [cliPath, ...args], { stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    proc.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
    proc.on("error", (err) => {
      resolve({ code: 1, stdout, stderr: stderr + err.message });
    });
  });
}

describe("validateSelectors", () => {
  it("accepts valid selectors", () => {
    assert.doesNotThrow(() =>
      validateSelectors({
        title: { css: "h1", type: "value", value: "text" },
        products: { css: ".p", type: "list", value: "text" },
      }),
    );
  });

  it("throws when css missing", () => {
    assert.throws(
      () => validateSelectors({ title: { type: "value" } }),
      /requires a "css" string/,
    );
  });

  it("throws on invalid type", () => {
    assert.throws(
      () => validateSelectors({ x: { css: "div", type: "bad" } }),
      /invalid type/,
    );
  });

  it("throws on empty object", () => {
    assert.throws(() => validateSelectors({}), /non-empty object/);
  });

  it("throws on empty fields", () => {
    assert.throws(
      () => validateSelectors({ x: { css: "div", fields: {} } }),
      /empty "fields"/,
    );
  });

  it("validates nested fields recursively", () => {
    assert.throws(
      () =>
        validateSelectors({
          product: {
            css: ".p",
            type: "value",
            fields: { name: { type: "value" } },
          },
        }),
      /requires a "css" string/,
    );
  });

  it("accepts nested fields", () => {
    assert.doesNotThrow(() =>
      validateSelectors({
        product: {
          css: ".p",
          type: "value",
          fields: {
            name: { css: ".name", value: "text" },
            price: { css: ".price", value: "attr:href" },
          },
        },
      }),
    );
  });
});

describe("scrapeData", () => {
  it("validates and calls page.evaluate", async () => {
    const page = createFakePage({
      evaluate: mock.fn(async (fn, defs) => {
        assert.deepStrictEqual(defs, { title: { css: "h1" } });
        return { title: "hello" };
      }),
    });
    const result = await scrapeData(page, { title: { css: "h1" } });
    assert.deepStrictEqual(result, { title: "hello" });
    assert.equal(page.evaluate.mock.calls.length, 1);
  });

  it("throws on invalid selectors before evaluate", async () => {
    const page = createFakePage();
    await assert.rejects(
      () => scrapeData(page, { bad: { type: "value" } }),
      /requires a "css" string/,
    );
    assert.equal(page.evaluate.mock.calls.length, 0);
  });
});

describe("getScrapedData", () => {
  it("prepares page, scrapes, and closes page", async () => {
    const page = createFakePage({
      evaluate: mock.fn(async () => ({ title: "hi" })),
    });
    const browser = createFakeBrowser(page);
    const result = await getScrapedData(browser, "http://example.com", {
      title: { css: "h1" },
    });
    assert.equal(browser.newPage.mock.calls.length, 1);
    assert.equal(page.goto.mock.calls[0].arguments[0], "http://example.com");
    assert.equal(page.evaluate.mock.calls.length, 1);
    assert.equal(page.close.mock.calls.length, 1);
    assert.deepStrictEqual(result.data, { title: "hi" });
  });

  it("propagates timeout", async () => {
    const page = createFakePage({
      evaluate: mock.fn(async () => ({})),
    });
    const browser = createFakeBrowser(page);
    await getScrapedData(
      browser,
      "http://example.com",
      { title: { css: "h1" } },
      9999,
    );
    assert.equal(page.goto.mock.calls[0].arguments[1].timeout, 9999);
  });
});

describe("scrapeData integration", () => {
  it("extracts value text", { timeout: 30000 }, async () => {
    const browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
    try {
      const html = `<html><body><h1 class="page-title">Hello World</h1></body></html>`;
      const dataUrl = "data:text/html," + encodeURIComponent(html);
      const result = await getScrapedData(browser, dataUrl, {
        title: { css: "h1.page-title", type: "value", value: "text" },
      });
      assert.equal(result.data.title, "Hello World");
    } finally {
      await browser.close();
    }
  });

  it("extracts list text", { timeout: 30000 }, async () => {
    const browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
    try {
      const html = `<html><body><ul><li class="item">a</li><li class="item">b</li></ul></body></html>`;
      const dataUrl = "data:text/html," + encodeURIComponent(html);
      const result = await getScrapedData(browser, dataUrl, {
        items: { css: ".item", type: "list", value: "text" },
      });
      assert.deepStrictEqual(result.data.items, ["a", "b"]);
    } finally {
      await browser.close();
    }
  });

  it("extracts attr via attr: syntax", { timeout: 30000 }, async () => {
    const browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
    try {
      const html = `<html><body><img class="pic" src="https://example.com/a.jpg"></body></html>`;
      const dataUrl = "data:text/html," + encodeURIComponent(html);
      const result = await getScrapedData(browser, dataUrl, {
        src: { css: "img.pic", type: "value", value: "attr:src" },
      });
      assert.equal(result.data.src, "https://example.com/a.jpg");
    } finally {
      await browser.close();
    }
  });

  it(
    "extracts attr via value:attr + attr field",
    { timeout: 30000 },
    async () => {
      const browser = await puppeteer.launch({
        args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
      });
      try {
        const html = `<html><body><a class="link" href="/foo">x</a></body></html>`;
        const dataUrl = "data:text/html," + encodeURIComponent(html);
        const result = await getScrapedData(browser, dataUrl, {
          href: { css: "a.link", type: "value", value: "attr", attr: "href" },
        });
        assert.equal(result.data.href, "/foo");
      } finally {
        await browser.close();
      }
    },
  );

  it("extracts html", { timeout: 30000 }, async () => {
    const browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
    try {
      const html = `<html><body><div class="desc"><b>bold</b> text</div></body></html>`;
      const dataUrl = "data:text/html," + encodeURIComponent(html);
      const result = await getScrapedData(browser, dataUrl, {
        desc: { css: ".desc", type: "value", value: "html" },
      });
      assert.ok(result.data.desc.includes("<b>bold</b>"));
    } finally {
      await browser.close();
    }
  });

  it(
    "extracts nested list with fields (product page)",
    { timeout: 30000 },
    async () => {
      const browser = await puppeteer.launch({
        args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
      });
      try {
        const html = `
          <html><body>
            <h1 class="page-title">My Product</h1>
            <div class="products">
              <div class="product"><span class="name">A</span><span class="price">10</span><a href="/a">link</a></div>
              <div class="product"><span class="name">B</span><span class="price">20</span><a href="/b">link</a></div>
            </div>
          </body></html>`;
        const dataUrl = "data:text/html," + encodeURIComponent(html);
        const result = await getScrapedData(browser, dataUrl, {
          title: { css: "h1.page-title", type: "value", value: "text" },
          products: {
            css: ".product",
            type: "list",
            fields: {
              name: { css: ".name", value: "text" },
              price: { css: ".price", value: "text" },
              url: { css: "a", value: "attr:href" },
            },
          },
        });
        assert.equal(result.data.title, "My Product");
        assert.equal(result.data.products.length, 2);
        assert.deepStrictEqual(result.data.products[0], {
          name: "A",
          price: "10",
          url: "/a",
        });
        assert.deepStrictEqual(result.data.products[1], {
          name: "B",
          price: "20",
          url: "/b",
        });
      } finally {
        await browser.close();
      }
    },
  );

  it("extracts nested value with fields", { timeout: 30000 }, async () => {
    const browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
    try {
      const html = `<html><body><div class="product"><span class="name">Solo</span><span class="price">99</span></div></body></html>`;
      const dataUrl = "data:text/html," + encodeURIComponent(html);
      const result = await getScrapedData(browser, dataUrl, {
        product: {
          css: ".product",
          type: "value",
          fields: {
            name: { css: ".name", value: "text" },
            price: { css: ".price", value: "text" },
          },
        },
      });
      assert.deepStrictEqual(result.data.product, {
        name: "Solo",
        price: "99",
      });
    } finally {
      await browser.close();
    }
  });

  it(
    "returns null for missing value and [] for missing list",
    { timeout: 30000 },
    async () => {
      const browser = await puppeteer.launch({
        args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
      });
      try {
        const html = `<html><body><p>hi</p></body></html>`;
        const dataUrl = "data:text/html," + encodeURIComponent(html);
        const result = await getScrapedData(browser, dataUrl, {
          missing: { css: ".nope", type: "value", value: "text" },
          missingList: { css: ".nope", type: "list", value: "text" },
        });
        assert.equal(result.data.missing, null);
        assert.deepStrictEqual(result.data.missingList, []);
      } finally {
        await browser.close();
      }
    },
  );

  it("handles deep nesting", { timeout: 30000 }, async () => {
    const browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
    try {
      const html = `<html><body>
          <div class="outer"><div class="inner"><span class="leaf">deep</span></div></div>
        </body></html>`;
      const dataUrl = "data:text/html," + encodeURIComponent(html);
      const result = await getScrapedData(browser, dataUrl, {
        outer: {
          css: ".outer",
          type: "value",
          fields: {
            inner: {
              css: ".inner",
              type: "value",
              fields: { leaf: { css: ".leaf", value: "text" } },
            },
          },
        },
      });
      assert.deepStrictEqual(result.data.outer, { inner: { leaf: "deep" } });
    } finally {
      await browser.close();
    }
  });
});

describe("CLI scrape", () => {
  it("outputs JSON via --scrape", { timeout: 30000 }, async () => {
    const html = `<html><body><h1 class="page-title">CLI Title</h1><div class="product"><span class="name">X</span></div></body></html>`;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const selectors = JSON.stringify({
        title: { css: "h1.page-title", type: "value", value: "text" },
        products: {
          css: ".product",
          type: "list",
          fields: { name: { css: ".name", value: "text" } },
        },
      });
      const { code, stdout } = await spawnCli([
        `http://127.0.0.1:${port}`,
        "--scrape",
        selectors,
      ]);
      assert.equal(code, 0);
      const parsed = JSON.parse(stdout);
      assert.equal(parsed.title, "CLI Title");
      assert.deepStrictEqual(parsed.products, [{ name: "X" }]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("outputs JSON via --scrape-file", { timeout: 30000 }, async () => {
    const html = `<html><body><h1>File Title</h1></body></html>`;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nojx-"));
    const filePath = path.join(tmpDir, "selectors.json");
    fs.writeFileSync(
      filePath,
      JSON.stringify({ title: { css: "h1", type: "value", value: "text" } }),
    );
    try {
      const { code, stdout } = await spawnCli([
        `http://127.0.0.1:${port}`,
        "--scrape-file",
        filePath,
      ]);
      assert.equal(code, 0);
      const parsed = JSON.parse(stdout);
      assert.equal(parsed.title, "File Title");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("errors when --scrape and --colors are combined", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape",
      '{"a":{"css":"h1"}}',
      "--colors",
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("mutually exclusive"));
  });

  it("errors when --scrape and --scrape-file are combined", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape",
      '{"a":{"css":"h1"}}',
      "--scrape-file",
      "/tmp/x.json",
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("mutually exclusive"));
  });

  it("errors on invalid JSON for --scrape", async () => {
    const html = `<html><body>hi</body></html>`;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const { code, stderr } = await spawnCli([
        `http://127.0.0.1:${port}`,
        "--scrape",
        "{bad",
      ]);
      assert.equal(code, 1);
      assert.ok(stderr.includes("Invalid JSON"));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("errors when selector missing css", async () => {
    const html = `<html><body>hi</body></html>`;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      const { code, stderr } = await spawnCli([
        `http://127.0.0.1:${port}`,
        "--scrape",
        JSON.stringify({ bad: { type: "value" } }),
      ]);
      assert.equal(code, 1);
      assert.ok(stderr.includes('requires a "css"'));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("errors when --scrape-file path missing", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape-file",
      "/nonexistent/path.json",
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("Error:"));
  });
});

describe("validateSelectors input shapes", () => {
  it("throws when selectors is null", () => {
    assert.throws(() => validateSelectors(null), /non-empty object/);
  });

  it("throws when selectors is undefined", () => {
    assert.throws(() => validateSelectors(undefined), /non-empty object/);
  });

  it("throws when selectors is a string", () => {
    assert.throws(() => validateSelectors("h1"), /non-empty object/);
  });

  it("throws when selectors is a number", () => {
    assert.throws(() => validateSelectors(42), /non-empty object/);
  });

  it("throws when selectors is an array", () => {
    assert.throws(() => validateSelectors([{ css: "h1" }]), /non-empty object/);
  });

  it("throws when a spec is null", () => {
    assert.throws(
      () => validateSelectors({ title: null }),
      /Selector "title" must be an object/,
    );
  });

  it("throws when a spec is a string", () => {
    assert.throws(
      () => validateSelectors({ title: "h1" }),
      /Selector "title" must be an object/,
    );
  });

  it("throws when a spec is an array", () => {
    assert.throws(
      () => validateSelectors({ title: [{ css: "h1" }] }),
      /Selector "title" must be an object/,
    );
  });

  it("throws when css is not a string", () => {
    assert.throws(
      () => validateSelectors({ title: { css: 123 } }),
      /requires a "css" string/,
    );
  });

  it("throws when css is whitespace only", () => {
    assert.throws(
      () => validateSelectors({ title: { css: "   " } }),
      /requires a "css" string/,
    );
  });

  it("throws when value is not a string", () => {
    assert.throws(
      () => validateSelectors({ title: { css: "h1", value: 5 } }),
      /invalid "value" \(expected string\)/,
    );
  });

  it("throws when attr is not a string", () => {
    assert.throws(
      () => validateSelectors({ title: { css: "h1", value: "attr", attr: 5 } }),
      /invalid "attr" \(expected string\)/,
    );
  });

  it("throws when fields is not an object", () => {
    assert.throws(
      () => validateSelectors({ title: { css: "h1", fields: "nope" } }),
      /invalid "fields" \(expected object\)/,
    );
  });

  it("throws when fields is an array", () => {
    assert.throws(
      () => validateSelectors({ title: { css: "h1", fields: [] } }),
      /invalid "fields" \(expected object\)/,
    );
  });

  it("throws when a nested field has a non-string attr", () => {
    assert.throws(
      () =>
        validateSelectors({
          product: {
            css: ".p",
            fields: { link: { css: "a", value: "attr", attr: 7 } },
          },
        }),
      /Selector "product.link" has invalid "attr"/,
    );
  });

  it("throws when a nested field has a non-string value", () => {
    assert.throws(
      () =>
        validateSelectors({
          product: {
            css: ".p",
            fields: { name: { css: ".n", value: true } },
          },
        }),
      /Selector "product.name" has invalid "value"/,
    );
  });

  it("accepts a spec with only css", () => {
    assert.doesNotThrow(() => validateSelectors({ title: { css: "h1" } }));
  });
});

describe("scrapeData extraction modes", () => {
  let browser;

  const dataUrl = (html) =>
    "data:text/html;charset=utf-8," + encodeURIComponent(html);

  const html = `<html><body>
    <input id="i" value="typed">
    <select id="s"><option value="o1" selected>One</option><option value="o2">Two</option></select>
    <textarea id="ta">area text</textarea>
    <div id="dv" value="attr-only">div</div>
    <div id="d" data-x="dx">  spaced  </div>
    <a id="a" href="/l">link</a>
    <div class="p"><span class="n">N1</span></div>
    <div class="u">café — ñandú</div>
  </body></html>`;

  before(async () => {
    browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
  });

  after(async () => {
    if (browser) await browser.close();
  });

  async function scrape(spec) {
    const result = await getScrapedData(browser, dataUrl(html), spec);
    return result.data;
  }

  it("reads the value property of an input", async () => {
    const data = await scrape({ v: { css: "#i", value: "value" } });
    assert.equal(data.v, "typed");
  });

  it("reads the selected option value of a select", async () => {
    const data = await scrape({ v: { css: "#s", value: "value" } });
    assert.equal(data.v, "o1");
  });

  it("reads the value of a textarea", async () => {
    const data = await scrape({ v: { css: "#ta", value: "value" } });
    assert.equal(data.v, "area text");
  });

  it("falls back to the value attribute when the element has no value property", async () => {
    const data = await scrape({ v: { css: "#dv", value: "value" } });
    assert.equal(data.v, "attr-only");
  });

  it("returns null for value 'attr' when no attr name is given", async () => {
    const data = await scrape({ v: { css: "#a", value: "attr" } });
    assert.equal(data.v, null);
  });

  it("returns null for attr:<name> when the attribute is absent", async () => {
    const data = await scrape({ v: { css: "#a", value: "attr:data-nope" } });
    assert.equal(data.v, null);
  });

  it("falls back to text for an unknown value mode", async () => {
    const data = await scrape({ v: { css: "#d", value: "bogus" } });
    assert.equal(data.v, "spaced");
  });

  it("trims surrounding whitespace from text", async () => {
    const data = await scrape({ v: { css: "#d", value: "text" } });
    assert.equal(data.v, "spaced");
  });

  it("defaults to text when value is omitted", async () => {
    const data = await scrape({ v: { css: "#d" } });
    assert.equal(data.v, "spaced");
  });

  it("preserves non-ascii text", async () => {
    const data = await scrape({ v: { css: ".u", value: "text" } });
    assert.equal(data.v, "café — ñandú");
  });

  it("returns null for type value with fields when the parent is missing", async () => {
    const data = await scrape({
      v: { css: ".nope", type: "value", fields: { n: { css: ".n" } } },
    });
    assert.equal(data.v, null);
  });

  it("returns an empty array for type list with fields when no parent matches", async () => {
    const data = await scrape({
      v: { css: ".nope", type: "list", fields: { n: { css: ".n" } } },
    });
    assert.deepStrictEqual(data.v, []);
  });

  it("sets a missing child field to null inside a matched list parent", async () => {
    const data = await scrape({
      v: {
        css: ".p",
        type: "list",
        fields: { n: { css: ".n" }, gone: { css: ".gone" } },
      },
    });
    assert.deepStrictEqual(data.v, [{ n: "N1", gone: null }]);
  });

  it("defaults a field spec without type to value", async () => {
    const data = await scrape({
      v: { css: ".p", fields: { n: { css: ".n" } } },
    });
    assert.deepStrictEqual(data.v, { n: "N1" });
  });
});

describe("CLI scrape argument handling", () => {
  it("errors when --scrape has no argument", async () => {
    const { code, stderr } = await spawnCli(["http://127.0.0.1:1", "--scrape"]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("--scrape requires a JSON string argument"));
  });

  it("errors when --scrape is followed by another flag", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape",
      "--bogus",
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("--scrape requires a JSON string argument"));
  });

  it("errors when --scrape-file has no argument", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape-file",
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("--scrape-file requires a file path argument"));
  });

  it("errors when --scrape-file is followed by another flag", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape-file",
      "--bogus",
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("--scrape-file requires a file path argument"));
  });

  it("errors when --scrape-file and --colors are combined", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape-file",
      "/tmp/x.json",
      "--colors",
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("mutually exclusive"));
  });

  it("errors on invalid JSON in --scrape-file", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nojx-"));
    const filePath = path.join(tmpDir, "bad.json");
    fs.writeFileSync(filePath, "{bad");
    try {
      const { code, stderr } = await spawnCli([
        "http://127.0.0.1:1",
        "--scrape-file",
        filePath,
      ]);
      assert.equal(code, 1);
      assert.ok(stderr.includes("Invalid JSON"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("errors on invalid selectors in --scrape-file", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nojx-"));
    const filePath = path.join(tmpDir, "invalid.json");
    fs.writeFileSync(filePath, JSON.stringify({ bad: { type: "value" } }));
    try {
      const { code, stderr } = await spawnCli([
        "http://127.0.0.1:1",
        "--scrape-file",
        filePath,
      ]);
      assert.equal(code, 1);
      assert.ok(stderr.includes('requires a "css"'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("exits with code 1 when the URL is unreachable while scraping", async () => {
    const { code, stderr } = await spawnCli([
      "http://127.0.0.1:1",
      "--scrape",
      '{"a":{"css":"h1"}}',
    ]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("Error:"));
  });

  it("treats a leading flag as the URL and fails", async () => {
    const { code, stderr } = await spawnCli(["--colors", "http://127.0.0.1:1"]);
    assert.equal(code, 1);
    assert.ok(stderr.includes("Error:"));
  });
});
