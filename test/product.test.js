import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import puppeteer from "puppeteer";

import { getScrapedData } from "../lib/core.js";
import { validateSelectors } from "../lib/scrape.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, "fixtures", "amazon-kindle.html");

// The exact spec under test, taken from the product page URL.
const PRODUCT_SPEC = {
  title: { css: "#productTitle", type: "value", value: "text" },
  price: { css: ".a-price .a-offscreen", type: "value", value: "text" },
  image: { css: "#landingImage", type: "value", value: "attr:src" },
};

describe("amazon product page fixture", () => {
  let browser;
  let server;
  let baseUrl;

  before(async () => {
    const html = fs.readFileSync(fixturePath, "utf8");

    // Mock origin that renders the stored page.
    server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    browser = await puppeteer.launch({
      args: ["--disable-dev-shm-usage", "--no-sandbox", "--disable-gpu"],
    });
  });

  after(async () => {
    if (browser) await browser.close();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  // The stored page still references third-party assets. Aborting everything
  // except the mock origin keeps the test hermetic and lets `networkidle2`
  // settle without reaching the real internet.
  //
  // `getScrapedData` opens its own page and closes it when done, so every test
  // gets a fresh intercepted page through this browser stand-in.
  async function mockBrowser() {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = req.url();
      if (url.startsWith(baseUrl) || url.startsWith("data:")) {
        req.continue();
      } else {
        req.abort();
      }
    });

    return {
      newPage: async () => page,
      close: async () => {},
    };
  }

  it("ships the stored product page", () => {
    assert.ok(fs.existsSync(fixturePath), `missing fixture: ${fixturePath}`);
    const html = fs.readFileSync(fixturePath, "utf8");
    assert.ok(html.includes("productTitle"));
    assert.ok(html.includes("landingImage"));
    assert.ok(html.includes("a-offscreen"));
  });

  it("accepts the product spec", () => {
    assert.doesNotThrow(() => validateSelectors(PRODUCT_SPEC));
  });

  it("scrapes title, price and image from the stored page", async () => {
    const result = await getScrapedData(
      await mockBrowser(),
      baseUrl,
      PRODUCT_SPEC,
      30000,
    );

    assert.equal(
      result.data.title,
      "Amazon Kindle 16 GB (modelo 2024): Ahora con cambios de página más rápidos y mayor contraste, para una experiencia de lectura mejorada - Negro",
    );
    assert.equal(result.data.price, "$2,999.00");
    assert.equal(
      result.data.image,
      "https://m.media-amazon.com/images/I/51t4ugaTx7L._AC_SX425_.jpg",
    );
  });

  it("returns a currency-formatted price", async () => {
    const result = await getScrapedData(
      await mockBrowser(),
      baseUrl,
      { price: PRODUCT_SPEC.price },
      30000,
    );

    assert.match(result.data.price, /^\$[\d,]+\.\d{2}$/);
  });

  it("returns an absolute https image url", async () => {
    const result = await getScrapedData(
      await mockBrowser(),
      baseUrl,
      { image: PRODUCT_SPEC.image },
      30000,
    );

    assert.match(result.data.image, /^https:\/\//);
  });

  it("returns null for a selector that is absent from the page", async () => {
    const result = await getScrapedData(
      await mockBrowser(),
      baseUrl,
      {
        missing: { css: "#definitely-not-here", type: "value", value: "text" },
      },
      30000,
    );

    assert.equal(result.data.missing, null);
  });
});
