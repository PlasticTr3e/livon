import { randomUUID } from "node:crypto";
import {
  expect,
  type APIRequestContext,
  type Page,
  type Route,
} from "@playwright/test";
import type { PaymentRecord } from "../src/lib/payment/finance-types";
import {
  createDonation,
  financeClient,
  gatewayNotice,
  incomeSnapshot,
  notify,
  orderHistory,
  paymentPath,
  requireFinanceWrites,
  verifySandbox,
} from "./finance-support";
import { requireAccount, test } from "./session-fixture";
import {
  auth,
  env,
  guestStorageState,
  login,
  readData,
  requireEnv,
  requireMutationOptIn,
  url,
} from "./support";

const postsApi = "/api/community/posts";
const newsApi = "/api/news";
const projectsApi = "/api/projects";
const categoryApi = `${projectsApi}/categories`;
const dashboardApi = "/api/agency/dashboard";
const marker = (label: string) => `QA ${label} ${randomUUID()}`;
type RecordId = { id: string };
type News = RecordId & { title: string };
type CommunityPost = RecordId & { content: string };

function onlyChromium(browserName: string) {
  requireMutationOptIn();
  test.skip(
    browserName !== "chromium",
    "Runs once on a dedicated browser project.",
  );
}

function loginToken(
  request: APIRequestContext,
  email: string,
  password: string,
) {
  return request
    .post(url("/api/auth/login"), { data: { email, password } })
    .then(readData<{ token: string }>);
}

function findNews(request: APIRequestContext, title: string) {
  return request
    .get(url(newsApi), { params: { limit: 100 } })
    .then(readData<{ items: News[] }>)
    .then(({ items }) => items.filter((item) => item.title === title));
}

async function sendAndLoseResponse(
  page: Page,
  endpoint: string,
  payload: object,
  token?: string,
) {
  const handler = async (route: Route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    serverStatus = response.status();
    await route.abort("timedout");
  };
  let serverStatus: number | undefined;
  await page.route(url(endpoint), handler);
  try {
    const disconnected = await page.evaluate(
      async ({ endpoint, payload, token }) => {
        try {
          await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify(payload),
          });
          return false;
        } catch {
          return true;
        }
      },
      { endpoint, payload, token },
    );
    expect(disconnected).toBe(true);
    return serverStatus;
  } finally {
    await page.unroute(url(endpoint), handler);
  }
}

test.use({ storageState: guestStorageState });

test("SYS-01 P1 - a published record survives logout, a fresh browser, and a server restart", async ({
  browser,
  browserName,
  request,
}) => {
  onlyChromium(browserName);
  test.setTimeout(180_000);
  requireEnv("E2E_SYS_RESTART_URL", "E2E_SYS_RESTART_TOKEN");
  const supervisor = new URL(env("E2E_SYS_RESTART_URL")!);
  if (supervisor.protocol !== "http:" || supervisor.hostname !== "127.0.0.1") {
    throw new Error("Use the loopback test app supervisor.");
  }
  const supervisorHeaders = auth(env("E2E_SYS_RESTART_TOKEN")!);
  const statusUrl = new URL("/status", supervisor).href;
  const getStatus = async () => {
    const response = await request.get(statusUrl, {
      headers: supervisorHeaders,
    });
    expect(response.status()).toBe(200);
    return response.json() as Promise<{ generation: number; appUrl: string }>;
  };
  const before = await getStatus();
  expect(new URL(before.appUrl).origin).toBe(new URL(url("/")).origin);
  const { email, password } = requireAccount("resident");
  const a = await browser.newPage({ storageState: guestStorageState });
  let id: string | undefined;
  try {
    const credentials = await loginToken(request, email, password);
    const content = marker("persistence");
    id = (
      await readData<CommunityPost>(
        await request.post(url(postsApi), {
          headers: auth(credentials.token),
          data: { content },
        }),
        201,
      )
    ).id;
    const detail = url(`/komunitas?post=${id}`);
    await login(a, email, password);
    await expect(a).toHaveURL(/\/map(?:\?.*)?$/, { timeout: 20_000 });
    await a.goto(detail);
    await expect(a.getByText(content, { exact: true })).toBeVisible();
    await a.getByRole("button", { name: "Account menu" }).click();
    const loggedOut = a.waitForResponse(
      (response) =>
        response.url() === url("/api/auth/logout") &&
        response.request().method() === "POST",
    );
    await a.getByRole("menuitem", { name: "Logout" }).click();
    expect((await loggedOut).status()).toBe(200);
    await expect(a).toHaveURL(/\/auth\/login/);
    await a.close();

    const b = await browser.newPage({ storageState: guestStorageState });
    try {
      await login(b, email, password);
      await expect(b).toHaveURL(/\/map(?:\?.*)?$/, { timeout: 20_000 });
      await b.goto(detail);
      await expect(b.getByText(content, { exact: true })).toBeVisible();
      const restart = await request.post(new URL("/restart", supervisor).href, {
        headers: supervisorHeaders,
        timeout: 90_000,
      });
      expect(restart.status()).toBe(200);
      expect(await getStatus()).toMatchObject({
        generation: before.generation + 1,
      });
      await b.reload();
      await expect(
        b.getByText(content, { exact: true }),
        "The post must exist after restart.",
      ).toBeVisible({ timeout: 20_000 });
      expect(
        await readData<CommunityPost>(
          await request.get(url(`${postsApi}/${id}`)),
        ),
      ).toMatchObject({ id, content });
    } finally {
      await b.close();
    }
  } finally {
    if (!a.isClosed()) await a.close();
    if (id) {
      const fresh = await loginToken(request, email, password);
      expect(
        (
          await request.delete(url(`${postsApi}/${id}`), {
            headers: auth(fresh.token),
          })
        ).status(),
      ).toBe(200);
    }
  }
});

const retryFlows = [
  {
    label: "finance",
    path: "/crowdfunding",
    api: "/api/finance/hub",
    error:
      /QA temporary interruption|503|unavailable|failed|gagal|tidak dapat/i,
  },
  {
    label: "community",
    path: "/komunitas",
    api: postsApi,
    error: /QA temporary interruption/,
  },
];

for (const flow of retryFlows) {
  test(`SYS-02 P1 - ${flow.label} recovers from a failed request after retry`, async ({
    browserSession,
    request,
  }) => {
    const { token, newPage } = await browserSession("resident");
    const page = await newPage();
    const client = financeClient(request, token);
    const before =
      flow.label === "finance"
        ? (await orderHistory(client, "DONASI")).orderPagination.total
        : undefined;
    let unavailable = true;
    await page.route(
      (address) => address.pathname === flow.api,
      (route) =>
        unavailable
          ? route.fulfill({
              status: 503,
              json: { success: false, message: "QA temporary interruption" },
            })
          : route.continue(),
    );
    await page.goto(url(flow.path));
    const retry = page.getByRole("button", { name: "Try again", exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByText(flow.error).first()).toBeVisible();
    unavailable = false;
    const recovered = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === flow.api &&
        response.status() === 200,
    );
    await retry.click();
    await recovered;
    await expect(retry).toHaveCount(0);
    if (before !== undefined) {
      expect((await orderHistory(client, "DONASI")).orderPagination.total).toBe(
        before,
      );
    }
  });
}

test("SYS-02 P1 - the server-rendered news page recovers after a network interruption", async ({
  page,
}) => {
  // The news list is rendered on the server. Interrupt the document request.
  await page.route(url("/news"), (route) =>
    route.abort("internetdisconnected"),
  );
  await expect(page.goto(url("/news"))).rejects.toThrow();
  await page.unroute(url("/news"));
  expect((await page.goto(url("/news")))?.status()).toBe(200);
  await expect(page.getByPlaceholder("Search news...")).toBeVisible();
});

test("SYS-03 P2 - warmed categories, news, and dashboard reflect changes after refresh", async ({
  browserName,
  browserSession,
  request,
  session,
}) => {
  onlyChromium(browserName);
  test.skip(
    env("E2E_SYS_DISPOSABLE_DB") !== "true",
    "Uses a disposable database for the new category fixture.",
  );
  const developer = await browserSession("projectAdmin");
  const manager = await browserSession("admin");
  const news = await session("newsAdmin");
  const developerHeaders = auth(developer.token);
  const managerHeaders = auth(manager.token);
  const newsHeaders = auth(news.token);
  const categoryName = marker("category");
  const newsTitle = marker("news");
  const editedTitle = `${newsTitle} updated`;
  const projectTitle = marker("summary");
  const totals = () =>
    request
      .get(url(dashboardApi), { headers: managerHeaders })
      .then(readData<{ totalProyek: number }>);
  const categories = () =>
    request
      .get(url(categoryApi))
      .then(readData<Array<{ id: number; name: string }>>);
  const before = await totals();
  expect((await categories()).some(({ name }) => name === categoryName)).toBe(
    false,
  );
  expect(await findNews(request, editedTitle)).toHaveLength(0);
  const developerPage = await developer.newPage();
  const adminPage = await manager.newPage();
  await Promise.all([
    developerPage.goto(url("/admin/projects/create")),
    adminPage.goto(url("/admin/dashboard")),
  ]);
  const editorCategories = developerPage.getByRole("option", {
    name: categoryName,
    exact: true,
  });
  await expect(
    developerPage.getByRole("option", { name: "Select Category", exact: true }),
  ).toBeAttached();
  await expect(editorCategories).toHaveCount(0);
  const total = adminPage
    .getByText("Total Projects", { exact: true })
    .locator("..");
  await expect(
    total.getByText(String(before.totalProyek), { exact: true }),
  ).toBeVisible();
  let newsId: string | undefined;
  let projectId: string | undefined;
  try {
    const category = await readData<{ id: number; name: string }>(
      await request.post(url(categoryApi), {
        headers: developerHeaders,
        data: { name: categoryName },
      }),
      201,
    );
    const created = await readData<News>(
      await request.post(url(newsApi), {
        headers: newsHeaders,
        data: {
          title: newsTitle,
          content: "QA cache fixture for updating an article.",
        },
      }),
      201,
    );
    newsId = created.id;
    const detailApi = url(`${newsApi}/${newsId}`);
    expect((await readData<News>(await request.get(detailApi))).title).toBe(
      newsTitle,
    );
    const reader = await developer.newPage();
    await reader.goto(url(`/news/${newsId}`));
    await expect(
      reader.getByRole("heading", { name: newsTitle, exact: true }),
    ).toBeVisible();
    await readData(
      await request.put(detailApi, {
        headers: newsHeaders,
        data: { title: editedTitle },
      }),
    );
    const project = await readData<RecordId>(
      await request.post(url(projectsApi), {
        headers: developerHeaders,
        data: {
          title: projectTitle,
          description: "QA cache fixture for project totals.",
          budgetTarget: 10000,
          categoryId: category.id,
        },
      }),
      201,
    );
    projectId = project.id;
    await Promise.all([
      developerPage.reload(),
      adminPage.reload(),
      reader.reload(),
    ]);
    expect(await categories()).toContainEqual(
      expect.objectContaining(category),
    );
    await expect(editorCategories).toBeAttached();
    expect((await readData<News>(await request.get(detailApi))).title).toBe(
      editedTitle,
    );
    expect(await findNews(request, editedTitle)).toHaveLength(1);
    await expect(
      reader.getByRole("heading", { name: editedTitle, exact: true }),
    ).toBeVisible();
    expect((await totals()).totalProyek).toBe(before.totalProyek + 1);
    await expect(
      total.getByText(String(before.totalProyek + 1), { exact: true }),
    ).toBeVisible();
  } finally {
    if (projectId)
      await readData(
        await request.delete(url(`${projectsApi}/${projectId}`), {
          headers: developerHeaders,
        }),
      );
    if (newsId)
      await readData(
        await request.delete(url(`${newsApi}/${newsId}`), {
          headers: newsHeaders,
        }),
      );
  }
});

for (const [label, width, height] of [
  ["desktop", 1280, 800],
  ["mobile", 390, 844],
] as const) {
  test(`SYS-04 P2 - form, camera modal, and account menu are keyboard accessible on ${label}`, async ({
    browserSession,
  }) => {
    const session = await browserSession("resident");
    const page = await session.newPage();
    await page.setViewportSize({ width, height });
    await page.goto(url("/profile"));
    const name = page.getByLabel("Full Name", { exact: true });
    await expect(name).toBeVisible();
    await name.focus();
    await page.keyboard.press("Tab");
    const email = page.getByLabel("Email Address", { exact: true });
    await expect(email).toBeFocused();
    expect(
      await email.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          element.matches(":focus-visible") &&
          (parseFloat(style.outlineWidth) > 0 || style.boxShadow !== "none")
        );
      }),
    ).toBe(true);
    const confirmation = page.getByLabel("Confirm New Password", {
      exact: true,
    });
    await confirmation.fill("QaKeyboard1!");
    await confirmation.focus();
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: "Save", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText(
        "Current password, new password, and confirmation are required.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
    await page.goto(url("/cctv"));
    const trigger = page.getByRole("button", {
      name: "Watch Main entrance",
      exact: true,
    });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds?.width).toBeLessThanOrEqual(width);
    await page.keyboard.press("Tab");
    expect(
      await dialog.evaluate((element) =>
        element.contains(document.activeElement),
      ),
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    const account = page.getByRole("button", { name: "Account menu" });
    await account.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Logout" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
    await page.keyboard.press("Enter");
    const myAccount = page.getByRole("menuitem", { name: "My account" });
    await expect(myAccount).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(url("/profile"));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}

test("SYS-05 P1 - a timed-out payment callback can be checked and retried without a second credit", async ({
  browserName,
  browserSession,
  request,
}) => {
  requireFinanceWrites(browserName);
  await verifySandbox(request);
  const { token, newPage } = await browserSession("resident");
  const client = financeClient(request, token);
  const before = await incomeSnapshot(client, "DONASI");
  const order = await createDonation(client, 12500);
  const notice = await gatewayNotice(request, order, "settlement");
  const page = await newPage();
  await page.goto(url("/profile"));
  expect(
    await sendAndLoseResponse(page, `${paymentPath}/webhook`, notice),
  ).toBe(200);
  expect(
    await readData<PaymentRecord>(await client.payment(order.id)),
  ).toMatchObject({ id: order.id, status: "PAID" });
  expect((await notify(request, notice)).status()).toBe(200);
  expect(await incomeSnapshot(client, "DONASI")).toEqual({
    balance: before.balance + order.amount,
    count: before.count + 1,
  });
});

test("SYS-05 P1 - a timed-out news publish can be checked and retried without a duplicate", async ({
  browserName,
  browserSession,
  request,
}) => {
  onlyChromium(browserName);
  const { token, newPage } = await browserSession("newsAdmin");
  const page = await newPage();
  await page.goto(url("/admin/news"));
  const data = {
    title: marker("publish"),
    content: "QA loss of acknowledgement after publication.",
  };
  const headers = auth(token);
  try {
    expect(await sendAndLoseResponse(page, newsApi, data, token)).toBe(201);
    expect(await findNews(request, data.title)).toHaveLength(1);
    const replay = await request.post(url(newsApi), { headers, data });
    expect([200, 201, 400, 409]).toContain(replay.status());
    expect(
      await findNews(request, data.title),
      "A repeated publication must not create a second article.",
    ).toHaveLength(1);
  } finally {
    for (const article of await findNews(request, data.title)) {
      await readData(
        await request.delete(url(`${newsApi}/${article.id}`), { headers }),
      );
    }
  }
});
