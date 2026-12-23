import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const violations = async (page: import("@playwright/test").Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) }));

test("REQ-SITE-001: breaks both shops and shows what each one did", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("status")).toContainText("A normal day");
  await page.getByTestId("break-lost-payment-replies").click();
  await expect(page.getByTestId("status")).toContainText("one reply in four never arrives", { timeout: 10_000 });
  await page.getByTestId("skip").click();
  await expect(page.getByTestId("status")).toContainText("Done");
  const left = page.getByTestId("shop-left");
  await expect(left.getByTestId("result")).toContainText("promises broken");
  expect(Number(await left.getByTestId("overcharged").textContent())).toBeGreaterThan(0);
  const right = page.getByTestId("shop-right");
  await expect(right.getByTestId("result")).toContainText("All 6 promises kept");
  await expect(right.getByTestId("overcharged")).toHaveText("0");
});

test("REQ-SITE-001: plays the whole run without help", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await page.getByTestId("break-rush").click();
  await expect(page.getByTestId("status")).toContainText("The fault is over", { timeout: 30_000 });
  await expect(page.getByTestId("shop-right").getByTestId("result")).toContainText("All 6 promises kept", { timeout: 30_000 });
  await expect(page.getByTestId("shop-left").getByTestId("result")).toContainText("not within 12 seconds");
});

test("REQ-SITE-002: runs an experiment with one protection removed, from the keyboard", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("row", { name: /^A line limit/ }).getByRole("button").last().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Without a line limit" })).toBeInViewport();
  await page.getByTestId("skip").click();
  await expect(page.getByTestId("shop-left").getByTestId("result")).toContainText("3 of 6 promises broken");
});

test("a new experiment replaces one that is running", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("break-rush").click();
  await page.getByTestId("break-payments-hang").click();
  await page.getByTestId("skip").click();
  await expect(page.getByTestId("status")).toContainText("payments stop answering");
  await expect(page.getByTestId("shop-right").getByTestId("result")).toContainText("All 5 promises kept");
});

test("REQ-SITE-003: has no accessibility problems before or after a run", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("status")).toContainText("A normal day");
  expect(await violations(page)).toEqual([]);
  await page.getByTestId("break-payments-hang").click();
  await page.getByTestId("skip").click();
  await expect(page.getByTestId("status")).toContainText("Done");
  expect(await violations(page)).toEqual([]);
});

test("REQ-SITE-003: fits a screen 320 pixels wide", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  await expect(page.getByTestId("status")).toContainText("A normal day");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("REQ-SITE-003: nothing moves until asked when motion is reduced", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const canvas = page.getByTestId("shop-left").locator("canvas");
  await expect(page.getByTestId("status")).toContainText("A normal day");
  const picture = () => canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  const before = await picture();
  await page.waitForTimeout(700);
  expect(await picture()).toBe(before);
});

test("REQ-SITE-005: shows real results for every experiment", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("real-results").locator("tbody tr")).toHaveCount(5);
  await expect(page.getByTestId("real-results")).not.toContainText("not run");
});

test("REQ-SAFE-003: sends no requests once it has loaded", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.getByTestId("break-rush").click();
  await page.getByTestId("skip").click();
  await expect(page.getByTestId("status")).toContainText("Done");
  expect(requests).toEqual([]);
});
