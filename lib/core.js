import puppeteer from "puppeteer";

import { scrapeData } from "./scrape.js";

const LAUNCH_ARGS = [
  "--disable-dev-shm-usage",
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-gpu",
];

// NOJX_CHROME_PATH wins over Puppeteer's standard override so callers can
// point NoJX at a browser without changing their global Puppeteer config.
export function resolveExecutablePath(env = process.env) {
  return env.NOJX_CHROME_PATH || env.PUPPETEER_EXECUTABLE_PATH || undefined;
}

export function buildLaunchOptions(env = process.env) {
  const executablePath = resolveExecutablePath(env);
  return {
    headless: "shell",
    args: [...LAUNCH_ARGS],
    ...(executablePath ? { executablePath } : {}),
  };
}

export const LAUNCH_OPTIONS = buildLaunchOptions();

const BLOCKED_RESOURCE_TYPES = new Set(["image", "font", "media"]);

export async function initBrowser() {
  try {
    return await puppeteer.launch(buildLaunchOptions());
  } catch (error) {
    console.error("Error initializing browser:", error);
    return null;
  }
}

export async function getPageData(browser, url, timeout = 15000) {
  const page = await preparePage(browser, url, timeout, {
    blockResources: true,
  });
  try {
    const html = await page.content();
    const colors = await extractColorSummary(page);
    return { html: html, colors: colors };
  } finally {
    await page.close();
  }
}

export async function getScreenshot(browser, url, timeout = 15000) {
  const page = await preparePage(browser, url, timeout);
  try {
    return await page.screenshot({ type: "jpeg", quality: 80 });
  } finally {
    await page.close();
  }
}

export async function getScrapedData(browser, url, selectors, timeout = 15000) {
  const page = await preparePage(browser, url, timeout, {
    blockResources: true,
  });
  try {
    const data = await scrapeData(page, selectors);
    return { data };
  } finally {
    await page.close();
  }
}

async function preparePage(
  browser,
  url,
  timeout = 15000,
  { blockResources = false } = {},
) {
  const page = await browser.newPage();
  try {
    if (blockResources) {
      await page.setRequestInterception(true);
      page.on("request", (request) => {
        // Another handler (e.g. a test) may already have resolved this request.
        if (request.isInterceptResolutionHandled()) return;
        if (BLOCKED_RESOURCE_TYPES.has(request.resourceType())) {
          request.abort("blockedbyclient", 0);
        } else {
          request.continue(request.continueRequestOverrides(), 0);
        }
      });
    }
    await page.setViewport({ width: 1280, height: 800 });
    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
    );
    await page.setDefaultNavigationTimeout(timeout);
    await page.setDefaultTimeout(timeout);
    await page.goto(url, {
      waitUntil: "networkidle2",
      timeout,
    });
    return page;
  } catch (error) {
    await page.close().catch(() => {});
    throw error;
  }
}

async function extractColorSummary(page) {
  return await page.evaluate(() => {
    function toHex(color) {
      const rgba = color
        .replace(/^rgba?\(|\s+|\)$/g, "")
        .split(",")
        .map(Number);

      const [r, g, b, a] = rgba;
      if (r === 0 && g === 0 && b === 0) {
        return null;
      }
      if (rgba.length === 4 && a < 1) {
        return color;
      }

      return (
        "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")
      );
    }

    const bgMap = {};
    const fgMap = {};
    const allMap = {};
    const elements = Array.from(document.querySelectorAll("*"));
    elements.forEach((el) => {
      const styles = window.getComputedStyle(el);
      const bg = toHex(styles.getPropertyValue("background-color"));
      const fg = toHex(styles.getPropertyValue("color"));

      if (bg !== null) {
        bgMap[bg] = (bgMap[bg] || 0) + 1;
        allMap[bg] = (allMap[bg] || 0) + 1;
      }
      if (fg !== null) {
        fgMap[fg] = (fgMap[fg] || 0) + 1;
        allMap[fg] = (allMap[fg] || 0) + 1;
      }
    });
    return {
      "background-colors": bgMap,
      "foreground-colors": fgMap,
      colors: allMap,
    };
  });
}
