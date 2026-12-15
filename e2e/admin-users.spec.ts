import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { AdminUser } from "../src/lib/admin-users/admin-users-types";
import { adminTest, commentsApi, projectComments } from "./admin-fixtures";
import { requireAccount } from "./session-fixture";
import {
  auth,
  env,
  readData,
  requireEnv,
  requireMutationOptIn,
  url,
} from "./support";

const usersPage = "/admin/users";
const usersApi = "/api/admin/users";
const citizenApi = (id: string) =>
  `/api/agency/citizens/${encodeURIComponent(id)}`;
const userRow = (page: Page, email: string) =>
  page.getByRole("row").filter({ has: page.getByText(email, { exact: true }) });

async function searchUser(page: Page, value: string) {
  const search = page.getByPlaceholder("Search user...");
  await search.fill(value);
  await search.press("Enter");
  await expect(page).toHaveURL(
    (address) => address.searchParams.get("search") === value,
  );
}

type Approval = {
  emailVerified: string | null;
  citizenProfile: {
    isVerified: boolean;
    verifiedAt: string | null;
    verifiedBy: string | null;
  };
};

adminTest(
  "ADM-01 P1 - approval persists separately from email verification",
  async ({ browserName, browserSession, request, session }) => {
    requireMutationOptIn();
    adminTest.skip(
      browserName !== "chromium",
      "The pending resident is a shared fixture.",
    );
    requireEnv("E2E_PENDING_RESIDENT_ID");
    const credentials = requireAccount("residentB");
    const residentHeaders = auth((await session("residentB")).token);
    const profile = await readData<{ id: string }>(
      await request.get(url("/api/users/profile"), {
        headers: residentHeaders,
      }),
    );
    expect(profile.id).toBe(env("E2E_PENDING_RESIDENT_ID"));
    const detailUrl = url(citizenApi(profile.id));
    const { token, newPage } = await browserSession("admin");
    const headers = auth(token);
    const actor = await readData<{ agencyProfile: { id: string } | null }>(
      await request.get(url("/api/users/profile"), { headers }),
    );
    expect(
      Boolean(actor.agencyProfile),
      "ADM-01 requires an admin with an agency profile",
    ).toBe(true);
    const before = await readData<Approval>(
      await request.get(detailUrl, { headers }),
    );
    expect(before.emailVerified).toEqual(expect.any(String));
    expect(before.citizenProfile).toMatchObject({
      isVerified: false,
      verifiedAt: null,
      verifiedBy: null,
    });
    const page = await newPage();
    await page.goto(
      url(`${usersPage}?search=${encodeURIComponent(credentials.email)}`),
    );
    const row = userRow(page, credentials.email);
    await expect(row.getByText("Pending", { exact: true })).toBeVisible();

    try {
      await row
        .getByRole("button", { name: "Verify user", exact: true })
        .click();
      await expect(row.getByText("Verified", { exact: true })).toBeVisible();
      await page.reload();
      await expect(row.getByText("Verified", { exact: true })).toBeVisible();

      const fresh = await readData<{ token: string }>(
        await request.post(url("/api/auth/login"), { data: credentials }),
      );
      const approvedProfile = await readData<Pick<Approval, "citizenProfile">>(
        await request.get(url("/api/users/profile"), {
          headers: auth(fresh.token),
        }),
      );
      expect(approvedProfile.citizenProfile.isVerified).toBe(true);
      const after = await readData<Approval>(
        await request.get(detailUrl, { headers }),
      );
      expect(after.emailVerified).toBe(before.emailVerified);
      expect(after.citizenProfile).toMatchObject({
        isVerified: true,
        verifiedAt: expect.any(String),
        verifiedBy: actor.agencyProfile!.id,
      });
    } finally {
      await readData(
        await request.patch(`${detailUrl}/verify`, {
          headers,
          data: { isVerified: false },
        }),
      );
    }
  },
);

adminTest(
  "ADM-02 P2 - user search, role and status filters, detail and empty state agree",
  async ({ browserSession, request }) => {
    const { email } = requireAccount("resident");
    const manager = await browserSession("admin");
    const response = await request.get(url(usersApi), {
      headers: auth(manager.token),
      params: { search: email, filter: "resident" },
    });
    expect(response.status()).toBe(200);
    const data = (await response.json()) as { users: AdminUser[] };
    const resident = data.users.find((user) => user.email === email);
    expect(Boolean(resident)).toBe(true);
    const expectedStatus = resident!.deletedAt
      ? "Blocked"
      : resident!.citizenProfile?.isVerified
        ? "Verified"
        : "Pending";

    const page = await manager.newPage();
    await page.goto(url(usersPage));
    await searchUser(page, email);
    const row = userRow(page, email);
    await expect(row.getByText(expectedStatus, { exact: true })).toBeVisible();
    const filter = page.locator('select[name="filter"]');
    for (const choice of ["resident", expectedStatus]) {
      await filter.selectOption(choice);
      await expect(page).toHaveURL(
        (address) =>
          address.searchParams.get("filter") === choice &&
          address.searchParams.get("search") === email,
      );
      await expect(row).toBeVisible();
    }
    await row.getByRole("button", { name: "View user", exact: true }).click();
    const closeDetails = page
      .getByRole("button", { name: "Close user details", exact: true })
      .last();
    const detail = closeDetails.locator("../..");
    await expect(detail.getByText(email, { exact: true })).toBeVisible();
    await expect(page.getByText("NIK", { exact: true })).toBeVisible();
    await closeDetails.click();
    await expect(page.getByText("NIK", { exact: true })).toHaveCount(0);
    await searchUser(page, randomUUID());
    await expect(page.getByRole("table").getByRole("row")).toHaveCount(1);
    await expect(page.getByText("0 Users", { exact: true })).toBeVisible();
  },
);

adminTest(
  "ADM-02 P2 - residents and guests are denied the management list",
  async ({ request, browserSession }) => {
    expect((await request.get(url(usersApi))).status()).toBe(401);
    const resident = await browserSession("resident");
    const denied = await request.get(url(usersApi), {
      headers: auth(resident.token),
    });
    expect(denied.status()).toBe(403);
    expect(await denied.json()).not.toHaveProperty("users");
    const page = await resident.newPage();
    await page.goto(url(usersPage));
    await expect(page).toHaveURL(/\/map(?:\?.*)?$/);
    await expect(
      page.getByRole("heading", { name: "User Management" }),
    ).toHaveCount(0);
  },
);

adminTest(
  "ADM-03 P1 - admin hides the chosen project comment and preserves another",
  async ({ request, browserSession, createProjectComment }) => {
    requireMutationOptIn();
    requireEnv("E2E_MODERATION_PROJECT_ID");
    const id = env("E2E_MODERATION_PROJECT_ID")!;
    const project = await readData<{ title: string }>(
      await request.get(url(`/api/projects/${encodeURIComponent(id)}`)),
    );
    const target = await createProjectComment(
      id,
      `E2E moderate ${randomUUID()}`,
    );
    const other = await createProjectComment(id, `E2E keep ${randomUUID()}`);
    const admin = await browserSession("admin");
    const page = await admin.newPage();
    await page.goto(url("/admin/comments"));
    await page.getByPlaceholder("Search projects...").fill(project.title);
    await page
      .getByRole("heading", { name: project.title, exact: true })
      .click();

    const card = page.getByText(target.text, { exact: true }).locator("..");
    const removed = page.waitForResponse(
      (response) =>
        response.url() === url(`${commentsApi}/${target.id}`) &&
        response.request().method() === "DELETE",
    );
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    expect((await removed).status()).toBe(200);
    await expect(page.getByText(target.text, { exact: true })).toHaveCount(0);
    await expect(page.getByText(other.text, { exact: true })).toBeVisible();
    const resident = await browserSession("resident");
    const residentPage = await resident.newPage();
    await residentPage.goto(url(`/project/${encodeURIComponent(id)}`));
    await expect(
      residentPage.getByText(other.text, { exact: true }),
    ).toBeVisible();
    await expect(
      residentPage.getByText(target.text, { exact: true }),
    ).toHaveCount(0);
    const comments = await projectComments(request, id);
    expect(comments.map(({ id }) => id)).toContain(other.id);
    expect(comments.map(({ id }) => id)).not.toContain(target.id);
  },
);
