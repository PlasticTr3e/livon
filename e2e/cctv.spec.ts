import { expect, type Page } from "@playwright/test";
import { test } from "./session-fixture";
import { guestStorageState, url } from "./support";

const preview = "/cctv/traffic-demo.mp4";
const locations = [
  ["Main entrance", "Entrance area", "001", "001"],
  ["Access road", "Neighborhood road", "002", "001"],
  ["Community area", "Shared spaces", "001", "002"],
  ["Parking area", "Resident parking", "002", "002"],
];

const cameraTest = test.extend({
  page: async ({ browserSession }, provide) => {
    const session = await browserSession("resident");
    const page = await session.newPage();
    await page.goto(url("/cctv"));
    await expect(
      page.getByRole("heading", { name: "Neighborhood cameras" }),
    ).toBeVisible();
    await provide(page);
  },
});

function cameraButton(page: Page, name: string) {
  return page.getByRole("button", { name: `Watch ${name}`, exact: true });
}

async function openCamera(page: Page, name: string) {
  const trigger = cameraButton(page, name);
  await trigger.click();
  const player = page.getByRole("dialog", { name, exact: true });
  await expect(player).toBeVisible();
  return { player, trigger, video: player.locator("video") };
}

cameraTest(
  "CCTV-01 P1 - camera identity and selected demo playback are correct",
  async ({ page, request }) => {
    const cards = page.getByRole("article");
    await expect(cards).toHaveCount(locations.length);
    for (const [name, location, rt, rw] of locations) {
      const card = cards.filter({
        has: page.getByRole("heading", { name, exact: true }),
      });
      await expect(card).toContainText(location);
      await expect(card).toContainText(`RT ${rt} / RW ${rw}`);
    }
    const track = await request.get(url(preview), {
      headers: { Range: "bytes=0-63" },
    });
    expect(track.status()).toBe(206);
    expect(track.headers()["content-type"]).toContain("video/mp4");
    const { player, video } = await openCamera(page, "Main entrance");
    await expect(player).toContainText("Demo recording");
    await expect(video).toHaveAttribute("src", preview);
    test.skip(
      !(await video.evaluate((element: HTMLVideoElement) =>
        element.canPlayType("video/mp4"),
      )),
      "Browser has no MP4 decoder.",
    );
    await expect
      .poll(() =>
        video.evaluate((element: HTMLVideoElement) => element.currentTime),
      )
      .toBeGreaterThan(0);
  },
);

cameraTest(
  "CCTV-02 P2 - combines search and RT/RW filters and resets empty results",
  async ({ page }) => {
    const search = page.getByRole("searchbox", { name: "Search cameras" });
    const rw = page.getByRole("combobox", { name: "RW", exact: true });
    const rt = page.getByRole("combobox", { name: "RT", exact: true });
    await search.fill("  ACCESS  ");
    await rw.selectOption("001");
    await rt.selectOption("002");
    await expect(
      page.getByRole("status").filter({ hasText: /^1 camera$/ }),
    ).toBeVisible();
    await expect(cameraButton(page, "Access road")).toBeVisible();
    await rw.selectOption("002");
    await expect(rt).toHaveValue("");
    await expect(
      page.getByText("No cameras found", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear camera search" }).click();
    await expect(page.getByRole("article")).toHaveCount(2);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(rw).toHaveValue("");
    await expect(rt).toHaveValue("");
    await expect(
      page.getByRole("status").filter({ hasText: /^4 cameras$/ }),
    ).toBeVisible();
  },
);

cameraTest(
  "CCTV-03 P1 - offline and failed demo video leave other cameras available",
  async ({ page }) => {
    const offline = page
      .getByRole("article")
      .filter({ hasText: "Parking area" });
    await expect(
      offline.getByText("Camera offline", { exact: true }),
    ).toBeVisible();
    await expect(offline.getByRole("button")).toHaveCount(0);
    await page.route(url(preview), (route) => route.abort());
    const { player } = await openCamera(page, "Access road");
    await expect(player.getByRole("alert")).toContainText(
      "This camera could not be loaded.",
    );
    await expect(
      player.getByRole("button", { name: "Fullscreen" }),
    ).toBeDisabled();
    await page.unroute(url(preview));
    await player.getByRole("button", { name: "Try again" }).click();
    const video = player.locator("video");
    await video.dispatchEvent("canplay");
    await expect(player.getByRole("alert")).toHaveCount(0);
    await player.getByRole("button", { name: "Close camera" }).click();
    await openCamera(page, "Community area");
  },
);

cameraTest(
  "CCTV-04 P2 - switching, Escape and navigation release the previous player",
  async ({ page }) => {
    const { player, trigger, video } = await openCamera(page, "Main entrance");
    const previous = await video.evaluateHandle(
      (element: HTMLVideoElement) => element,
    );
    await page.keyboard.press("Escape");
    await expect(player).toHaveCount(0);
    await expect(trigger).toBeFocused();
    const next = await openCamera(page, "Access road");
    await expect(page.locator("video")).toHaveCount(1);
    await expect
      .poll(() =>
        previous.evaluate((element) => !element.isConnected && element.paused),
      )
      .toBe(true);
    await previous.dispose();
    await next.player.getByRole("button", { name: "Close camera" }).click();
    await page
      .getByRole("link", { name: "Community", exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/komunitas$/);
    await expect(page.locator("video")).toHaveCount(0);
  },
);

test("CCTV-05 P1 - logged-out visitor follows the public preview policy", async ({
  browser,
}) => {
  const page = await browser.newPage({ storageState: guestStorageState });
  try {
    await page.goto(url("/cctv"));
    await expect(page).toHaveURL(url("/cctv"));
    await expect(
      page.getByRole("heading", { name: "Neighborhood cameras" }),
    ).toBeVisible();
    await expect(cameraButton(page, "Main entrance")).toBeVisible();
  } finally {
    await page.close();
  }
});

test("CCTV-05 P1 - live feed refresh, latency and reconnection", () => {
  test.skip(
    true,
    "The current build only exposes demo recordings. A live source and latency target are needed.",
  );
});
