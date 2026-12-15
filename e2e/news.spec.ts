import {
  expect,
  type APIRequestContext,
  type Page,
  type Request,
} from "@playwright/test";

import { test } from "./session-fixture";
import {
  auth,
  baseUrl,
  env,
  guestStorageState,
  requireMutationOptIn,
  responseData,
  url,
} from "./support";

function uniqueLabel() {
  return `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
}

const validPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lckAAAAASUVORK5CYII=",
  "base64",
);

async function listNews(request: APIRequestContext) {
  const response = await request.get(url("/api/news?page=1&limit=100"));
  expect(response.ok()).toBeTruthy();
  return responseData<
    Array<{ id: string; title: string; publishedAt: string | null }>
  >(await response.json());
}

async function createNews(
  request: APIRequestContext,
  token: string,
  title: string,
  content: string,
) {
  const response = await request.post(url("/api/news"), {
    headers: auth(token),
    data: { title, content },
  });
  expect(response.status()).toBe(201);
  return responseData<{ id: string }>(await response.json());
}

async function deleteNews(
  request: APIRequestContext,
  token: string,
  id: string,
) {
  const response = await request.delete(url(`/api/news/${id}`), {
    headers: auth(token),
  });
  expect(response.ok()).toBeTruthy();
}

async function fillNewsEditor(
  page: Page,
  values: { title: string; hook: string; content: string },
  includeThumbnail = true,
) {
  await page.locator("#news-title").fill(values.title);
  await page.locator("#news-hook").fill(values.hook);
  await page.locator("#news-content").fill(values.content);
  if (includeThumbnail) {
    await page.locator("#news-thumbnail-input").setInputFiles({
      name: "qa-thumbnail.png",
      mimeType: "image/png",
      buffer: validPng,
    });
  }
}

async function publishFromAdminForm(
  page: Page,
  request: APIRequestContext,
  values: { title: string; hook: string; content: string },
) {
  await page.goto(url("/admin/news/create"));
  await fillNewsEditor(page, values);
  const uploadResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes("/api/upload") &&
      response.request().method() === "POST",
  );
  await page.locator('button[form="admin-news-editor-form"]').click();
  const uploadResponse = await uploadResponsePromise;
  expect(uploadResponse.status()).toBe(200);
  const uploaded = responseData<{ url: string }>(await uploadResponse.json());
  await expect(page).toHaveURL(/\/admin\/news(?:\?.*)?$/);

  const item = (await listNews(request)).find(
    (news) => news.title === values.title,
  );
  expect(item).toBeTruthy();
  return { id: item!.id, thumbnailUrl: uploaded.url };
}

test.use({ storageState: guestStorageState });

test.describe("News and media", () => {
  test("NEWS-01 P1 - publishes a complete article for admins and residents", async ({
    request,
    browserSession,
  }) => {
    requireMutationOptIn();
    const residentSession = await browserSession("resident");
    const { token, newPage } = await browserSession("newsAdmin");
    const page = await newPage();
    const idLabel = uniqueLabel();
    const values = {
      title: `QA News ${idLabel}`,
      hook: `QA opening hook ${idLabel}`,
      content: `QA full news content ${idLabel}`,
    };
    let newsId: string | undefined;

    try {
      const published = await publishFromAdminForm(page, request, values);
      newsId = published.id;
      const row = page.getByRole("row").filter({ hasText: values.title });
      await expect(row).toBeVisible();
      await expect(row.locator("img")).toHaveAttribute(
        "src",
        new RegExp(encodeURIComponent(published.thumbnailUrl)),
      );

      const apiDetail = responseData<{
        title: string;
        content: string;
        thumbnailUrl: string;
        publishedAt: string;
      }>(await (await request.get(url(`/api/news/${newsId}`))).json());
      expect(apiDetail).toMatchObject({
        title: values.title,
        content: `${values.hook}\n\n${values.content}`,
        thumbnailUrl: published.thumbnailUrl,
      });
      expect(Number.isNaN(Date.parse(apiDetail.publishedAt))).toBe(false);

      const resident = await residentSession.newPage();
      await resident.goto(url(`/news/${newsId}`));
      await expect(
        resident.getByRole("heading", { name: values.title }),
      ).toBeVisible();
      await expect(
        resident.getByText(values.hook, { exact: true }),
      ).toBeVisible();
      await expect(
        resident.getByText(values.content, { exact: true }),
      ).toBeVisible();
      await expect(
        resident.getByText(
          new Date(apiDetail.publishedAt).toLocaleDateString("en-GB"),
          { exact: true },
        ),
      ).toBeVisible();
      await expect(
        resident.locator(`img[alt="${values.title}"]`),
      ).toHaveAttribute(
        "src",
        new RegExp(encodeURIComponent(published.thumbnailUrl)),
      );
      expect(
        (await request.get(url(published.thumbnailUrl))).ok(),
      ).toBeTruthy();

      await resident.reload();
      await expect(
        resident.getByRole("heading", { name: values.title }),
      ).toBeVisible();
    } finally {
      if (newsId) await deleteNews(request, token, newsId);
    }
  });

  test("NEWS-02 P1 - uploaded /media thumbnail URL is accepted and serves an image", async ({
    request,
    browserSession,
  }) => {
    requireMutationOptIn();
    const { token, newPage } = await browserSession("newsAdmin");
    const page = await newPage();
    const label = uniqueLabel();
    const values = {
      title: `QA URL News ${label}`,
      hook: `QA URL hook ${label}`,
      content: `QA URL content ${label}`,
    };
    let newsId: string | undefined;

    try {
      const published = await publishFromAdminForm(page, request, values);
      newsId = published.id;
      const thumbnailPath = new URL(published.thumbnailUrl, baseUrl).pathname;
      expect(thumbnailPath).toMatch(/^\/media\/uploads\//);

      const detailResponse = await request.get(url(`/api/news/${newsId}`));
      expect(detailResponse.ok()).toBeTruthy();
      const detail = responseData<{ thumbnailUrl: string }>(
        await detailResponse.json(),
      );
      expect(detail.thumbnailUrl).toBe(published.thumbnailUrl);

      const imageResponse = await request.get(url(detail.thumbnailUrl));
      expect(imageResponse.ok()).toBeTruthy();
      expect(imageResponse.headers()["content-type"]).toContain("image/png");

      await page.goto(url("/admin/news"));
      const row = page.getByRole("row").filter({ hasText: values.title });
      await expect(row.locator("img")).toHaveAttribute(
        "src",
        new RegExp(encodeURIComponent(published.thumbnailUrl)),
      );
      await page.goto(url(`/news/${newsId}`));
      await expect(page.locator(`img[alt="${values.title}"]`)).toHaveAttribute(
        "src",
        new RegExp(encodeURIComponent(published.thumbnailUrl)),
      );
    } finally {
      if (newsId) await deleteNews(request, token, newsId);
    }
  });

  test("NEWS-03 P1 - editor rejects short title and missing hook, content, or thumbnail", async ({
    browserSession,
  }) => {
    const user = await browserSession("newsAdmin");
    const page = await user.newPage();
    const valid = {
      title: `QA Valid News ${uniqueLabel()}`,
      hook: "A valid QA hook",
      content: "A valid QA article body",
    };
    const cases = [
      {
        values: { ...valid, title: "Tiny" },
        includeThumbnail: true,
        message: "News name must be at least 5 characters.",
      },
      {
        values: { ...valid, hook: "" },
        includeThumbnail: true,
        message: "Hook sentence is required.",
      },
      {
        values: { ...valid, content: "" },
        includeThumbnail: true,
        message: "Content is required.",
      },
      {
        values: valid,
        includeThumbnail: false,
        message: "Thumbnail is required.",
      },
    ];

    for (const invalidCase of cases) {
      await page.goto(url("/admin/news/create"));
      await fillNewsEditor(
        page,
        invalidCase.values,
        invalidCase.includeThumbnail,
      );
      let createWasSent = false;
      const onRequest = (request: Request) => {
        if (
          request.url().includes("/api/news") &&
          request.method() === "POST"
        ) {
          createWasSent = true;
        }
      };
      page.on("request", onRequest);
      await page.locator('button[form="admin-news-editor-form"]').click();
      await expect(
        page.getByText(invalidCase.message, { exact: true }),
      ).toBeVisible();
      page.off("request", onRequest);
      expect(createWasSent).toBe(false);
    }
  });

  test("NEWS-04 P1 - edits article fields, then deletes the article from active views", async ({
    request,
    browserSession,
  }) => {
    requireMutationOptIn();
    const { token, newPage } = await browserSession("newsAdmin");
    const page = await newPage();
    const oldTitle = `QA Edit News ${uniqueLabel()}`;
    const created = await createNews(
      request,
      token,
      oldTitle,
      "Initial QA hook\n\nInitial QA body",
    );
    const updated = {
      title: `QA Updated News ${uniqueLabel()}`,
      hook: "Updated QA hook",
      content: "Updated QA article body",
    };

    try {
      await page.goto(url(`/admin/news/${created.id}`));
      await expect(page.locator("#news-title")).toHaveValue(oldTitle);
      await fillNewsEditor(page, updated);
      const uploadResponsePromise = page.waitForResponse(
        (response) =>
          response.url().includes("/api/upload") &&
          response.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Save Changes" }).click();
      const uploadResponse = await uploadResponsePromise;
      expect(uploadResponse.status()).toBe(200);
      const uploaded = responseData<{ url: string }>(
        await uploadResponse.json(),
      );
      await expect(page).toHaveURL(/\/admin\/news(?:\?.*)?$/);

      const detailResponse = await request.get(url(`/api/news/${created.id}`));
      const detail = responseData<{
        title: string;
        content: string;
        thumbnailUrl: string;
      }>(await detailResponse.json());
      expect(detail).toMatchObject({
        title: updated.title,
        content: `${updated.hook}\n\n${updated.content}`,
        thumbnailUrl: uploaded.url,
      });
      await page.reload();
      await expect(
        page.getByRole("row").filter({ hasText: updated.title }),
      ).toBeVisible();

      const row = page.getByRole("row").filter({ hasText: updated.title });
      page.once("dialog", (dialog) => dialog.accept());
      await row.getByRole("button").last().click();
      await expect(row).toHaveCount(0);
      expect((await request.get(url(`/api/news/${created.id}`))).status()).toBe(
        404,
      );
      await page.goto(url(`/news/${created.id}`));
      await expect(
        page.getByText("Article not found.", { exact: true }),
      ).toBeVisible();
      expect(
        (await listNews(request)).some((news) => news.id === created.id),
      ).toBe(false);
    } finally {
      const detail = await request.get(url(`/api/news/${created.id}`));
      if (detail.ok()) await deleteNews(request, token, created.id);
    }
  });

  test("NEWS-05 P2 - searches full and partial titles, sorts by date, and shows an empty state", async ({
    page,
    request,
    session,
  }) => {
    requireMutationOptIn();
    const { token } = await session("newsAdmin");
    const label = uniqueLabel();
    const olderTitle = `QA Search ${label} Older`;
    const newerTitle = `QA Search ${label} Newer`;
    const older = await createNews(request, token, olderTitle, "Older QA body");
    const newer = await createNews(request, token, newerTitle, "Newer QA body");

    try {
      const setDate = async (id: string, publishedAt: string) => {
        const response = await request.put(url(`/api/news/${id}`), {
          headers: auth(token),
          data: { publishedAt },
        });
        expect(response.ok()).toBeTruthy();
      };
      await setDate(older.id, "2024-01-01T00:00:00.000Z");
      await setDate(newer.id, "2025-01-01T00:00:00.000Z");

      await page.goto(url("/news"));
      const search = page.getByPlaceholder("Search news...");
      await search.fill(olderTitle);
      await search.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/news\\?q=.*${label}`));
      await expect(
        page.getByRole("link", { name: new RegExp(olderTitle) }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(newerTitle) }),
      ).toHaveCount(0);

      await search.fill(label);
      await search.press("Enter");
      await expect(
        page.getByRole("link", { name: new RegExp(olderTitle) }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: new RegExp(newerTitle) }),
      ).toBeVisible();

      await page.locator("select").selectOption("oldest");
      await expect(page).toHaveURL(/sort=oldest/);
      const oldestOrder = await page
        .locator('a[href^="/news/"]')
        .evaluateAll((links) => links.map((link) => link.textContent ?? ""));
      expect(
        oldestOrder.findIndex((text) => text.includes(olderTitle)),
      ).toBeLessThan(
        oldestOrder.findIndex((text) => text.includes(newerTitle)),
      );

      await page.locator("select").selectOption("latest");
      await expect(page).toHaveURL(/sort=latest/);
      const latestOrder = await page
        .locator('a[href^="/news/"]')
        .evaluateAll((links) => links.map((link) => link.textContent ?? ""));
      expect(
        latestOrder.findIndex((text) => text.includes(newerTitle)),
      ).toBeLessThan(
        latestOrder.findIndex((text) => text.includes(olderTitle)),
      );

      await search.fill(`missing-${label}`);
      await search.press("Enter");
      await expect(
        page.getByText("No news matches your search.", { exact: true }),
      ).toBeVisible();
    } finally {
      await deleteNews(request, token, older.id);
      await deleteNews(request, token, newer.id);
    }
  });

  test("NEWS-06 P1 - upload validates supported content and size and rejects corrupt files", async ({
    request,
    session,
  }) => {
    requireMutationOptIn();
    const { token } = await session("newsAdmin");
    const upload = (name: string, mimeType: string, buffer: Buffer) =>
      request.post(url("/api/upload"), {
        headers: auth(token),
        multipart: {
          file: { name, mimeType, buffer },
        },
      });

    const supported = await upload("qa-thumbnail.png", "image/png", validPng);
    expect(supported.ok()).toBeTruthy();
    const supportedUrl = responseData<{ url: string }>(
      await supported.json(),
    ).url;
    expect(new URL(supportedUrl, baseUrl).pathname).toMatch(/\.png$/);

    const maxUploadMb = Number(env("E2E_UPLOAD_MAX_MB") ?? "10");
    const oversized = await upload(
      "too-large.png",
      "image/png",
      Buffer.alloc(maxUploadMb * 1024 * 1024 + 1),
    );
    expect(oversized.status()).toBe(400);
    expect((await oversized.json()).message).toMatch(/too large|maximum/i);

    const corrupt = await upload(
      "corrupt.png",
      "image/png",
      Buffer.from("not an image"),
    );
    expect(corrupt.status()).toBe(400);
    expect((await corrupt.json()).message).toMatch(/unsupported file type/i);

    const mismatchedExtension = await upload(
      "valid-png.jpg",
      "image/jpeg",
      validPng,
    );
    expect(mismatchedExtension.ok()).toBeTruthy();
    const detectedUrl = responseData<{ url: string }>(
      await mismatchedExtension.json(),
    ).url;
    expect(new URL(detectedUrl, baseUrl).pathname).toMatch(/\.png$/);
  });
});
