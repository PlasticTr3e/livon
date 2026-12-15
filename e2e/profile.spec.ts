import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { DatabaseNotification } from "../src/lib/notifications/notification-types";
import type { UserWithProfile } from "../src/lib/profile/profile-types";
import { requireAccount, test } from "./session-fixture";
import {
  auth,
  env,
  readData,
  requireEnv,
  requireMutationOptIn,
  url,
} from "./support";

const profileApi = url("/api/users/profile");
const inboxApi = url("/api/notifications");
const inbox = (request: APIRequestContext, token: string) =>
  request
    .get(inboxApi, { headers: auth(token) })
    .then(readData<DatabaseNotification[]>);
const profile = (request: APIRequestContext, token: string) =>
  request
    .get(profileApi, { headers: auth(token) })
    .then(readData<UserWithProfile>);
const readEndpoint = (id: string) =>
  `${inboxApi}/${encodeURIComponent(id)}/read`;

function signIn(request: APIRequestContext, email: string, password: string) {
  return request.post(url("/api/auth/login"), { data: { email, password } });
}

async function saveProfile(page: Page) {
  const saved = page.waitForResponse(
    (response) =>
      response.url() === profileApi && response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  return saved;
}

async function notificationFixture(
  request: APIRequestContext,
  token: string,
  key: string,
) {
  requireEnv(key);
  const id = env(key)!;
  const entry = (await inbox(request, token)).find((item) => item.id === id);
  if (!entry?.title)
    throw new Error(`Expected notification ${key} in the owner's inbox.`);
  return { ...entry, title: entry.title };
}

function requireSingleWriter(browserName: string) {
  requireMutationOptIn();
  test.skip(
    browserName !== "chromium",
    "Uses a shared test account or notification.",
  );
}

test("PROF-01 P1 - profile edits survive refresh and fresh login", async ({
  browserSession,
  browserName,
  request,
}) => {
  requireSingleWriter(browserName);
  const credentials = requireAccount("resident");
  const { token, newPage } = await browserSession("resident");
  const before = await profile(request, token);
  const original = before.citizenProfile;
  if (!original?.fullName || !original.phone)
    throw new Error("Seed the resident with a name and phone number.");
  const page = await newPage();
  await page.goto(url("/profile"));
  const name = page.getByLabel("Full Name", { exact: true });
  const phone = page.getByLabel("Phone Number", { exact: true });
  await expect(name).toHaveValue(original.fullName);
  for (const label of [
    "Email Address",
    "House Block",
    "House Number",
    "National Identity Number (NIK)",
    "Family card Number (KK)",
  ]) {
    await expect(page.getByLabel(label, { exact: true })).toHaveJSProperty(
      "readOnly",
      true,
    );
  }
  const update = {
    fullName: `QA Profile ${randomUUID().slice(0, 8)}`,
    phone: original.phone === "081234567891" ? "081234567892" : "081234567891",
  };
  const put = (data: object) =>
    request.put(profileApi, { headers: auth(token), data });
  try {
    await name.fill(update.fullName);
    await phone.fill(update.phone);
    await readData(await saveProfile(page));
    await expect(
      page.getByText("Personal information saved.", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue(update.fullName);
    await expect(phone).toHaveValue(update.phone);
    await put({
      email: "profile-test@example.test",
      nik: "9999999999999999",
      kkNumber: "8888888888888888",
    });
    const fresh = await readData<{ token: string }>(
      await signIn(request, credentials.email, credentials.password),
    );
    expect(await profile(request, fresh.token)).toMatchObject({
      email: before.email,
      citizenProfile: {
        ...update,
        blockHouse: original.blockHouse,
        houseNumber: original.houseNumber,
        nik: original.nik,
        kkNumber: original.kkNumber,
      },
    });
  } finally {
    await readData(
      await put({ fullName: original.fullName, phone: original.phone }),
    );
  }
});

test("PROF-02 P1 - rejects invalid password edits and accepts only the new password after save", async ({
  browserSession,
  browserName,
  request,
}) => {
  requireSingleWriter(browserName);
  const { email, password } = requireAccount("residentB");
  const { token, newPage } = await browserSession("residentB");
  const page = await newPage();
  await page.goto(url("/profile"));
  const next = `QaProfile1!${randomUUID()}`;
  const fill = async (current: string, confirmation: string) => {
    await page.getByLabel("Current Password", { exact: true }).fill(current);
    await page.getByLabel("New Password", { exact: true }).fill(next);
    await page
      .getByLabel("Confirm New Password", { exact: true })
      .fill(confirmation);
  };
  await fill(`Wrong-${randomUUID()}`, next);
  const denied = await saveProfile(page);
  expect(denied.status()).toBe(400);
  expect(await denied.json()).toMatchObject({
    success: false,
    message: "Current password is incorrect",
  });
  await fill(password, "different-confirmation");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Passwords do not match.", { exact: true }),
  ).toBeVisible();
  expect((await signIn(request, email, password)).status()).toBe(200);

  let changed = false;
  let restoreToken = token;
  try {
    await fill(password, next);
    const response = await saveProfile(page);
    changed = response.ok();
    await readData(response);
    expect((await signIn(request, email, password)).status()).toBe(400);
    const fresh = await readData<{ token: string }>(
      await signIn(request, email, next),
    );
    restoreToken = fresh.token;
    expect((await profile(request, fresh.token)).email).toBe(email);
  } finally {
    if (changed) {
      await readData(
        await request.put(profileApi, {
          headers: auth(restoreToken),
          data: {
            currentPassword: next,
            newPassword: password,
            confirmPassword: password,
          },
        }),
      );
      expect((await signIn(request, email, password)).status()).toBe(200);
    }
  }
});

test("PROF-03 P1 - resident cannot retarget the profile API or change a role", async ({
  request,
  session,
}) => {
  requireMutationOptIn();
  const a = (await session("resident")).token;
  const b = (await session("residentB")).token;
  const beforeA = await profile(request, a);
  const beforeB = await profile(request, b);
  expect(beforeA.id).not.toBe(beforeB.id);
  const body = { id: beforeB.id, userId: beforeB.id, role: "DEVELOPER" };
  const direct = await request.put(
    url(`/api/users/${encodeURIComponent(beforeB.id)}/profile`),
    { headers: auth(a), data: body },
  );
  expect([400, 403, 404, 405]).toContain(direct.status());
  const retarget = await request.put(
    `${profileApi}?userId=${encodeURIComponent(beforeB.id)}`,
    { headers: auth(a), data: body },
  );
  expect([200, 400, 403, 404]).toContain(retarget.status());
  for (const [token, before] of [
    [a, beforeA],
    [b, beforeB],
  ] as const) {
    expect(await profile(request, token)).toMatchObject({
      id: before.id,
      role: before.role,
      citizenProfile: before.citizenProfile,
    });
  }
});

test("PROF-04 P2 - unread count and read status survive refresh", async ({
  browserSession,
  browserName,
  request,
}) => {
  requireSingleWriter(browserName);
  const { token, newPage } = await browserSession("resident");
  const entry = await notificationFixture(
    request,
    token,
    "E2E_PROF_UNREAD_NOTIFICATION_ID",
  );
  const alreadyRead = await notificationFixture(
    request,
    token,
    "E2E_PROF_READ_NOTIFICATION_ID",
  );
  expect(entry.isRead).toBe(false);
  expect(alreadyRead.isRead).toBe(true);
  const before = (await inbox(request, token)).filter(
    (item) => !item.isRead,
  ).length;
  const page = await newPage();
  await page.goto(url("/profile"));
  await page.getByRole("button", { name: "Open notifications" }).click();
  await expect(page).toHaveURL(url("/notifications"));
  const tab = (count: number) =>
    page.getByRole("button", {
      name: count ? `Unread (${count})` : "Unread",
      exact: true,
    });
  const title = page.getByRole("heading", { name: entry.title, exact: true });
  await tab(before).click();
  await expect(title).toBeVisible();
  await expect(
    page.getByRole("heading", { name: alreadyRead.title, exact: true }),
  ).toHaveCount(0);
  try {
    const updated = page.waitForResponse(
      (response) =>
        response.url() === readEndpoint(entry.id) &&
        response.request().method() === "PATCH",
    );
    await title
      .locator("../..")
      .getByRole("button", { name: "Mark as read" })
      .click();
    await readData(await updated);
    await expect(tab(before - 1)).toBeVisible();
    await page.reload();
    await tab(before - 1).click();
    await expect(title).toHaveCount(0);
    expect(
      (await inbox(request, token)).find((item) => item.id === entry.id)
        ?.isRead,
    ).toBe(true);
  } finally {
    await readData(
      await request.patch(readEndpoint(entry.id), {
        headers: auth(token),
        data: { isRead: false },
      }),
    );
  }
});

test("PROF-04 P2 - project notification opens the referenced content", async ({
  browserSession,
  request,
}) => {
  const { token, newPage } = await browserSession("resident");
  const entry = await notificationFixture(
    request,
    token,
    "E2E_PROF_READ_NOTIFICATION_ID",
  );
  if (!entry.projectId)
    throw new Error("The read notification fixture must reference a project.");
  const target = `/project/${encodeURIComponent(entry.projectId)}`;
  const page = await newPage();
  await page.goto(url("/notifications"));
  const title = page.getByRole("heading", { name: entry.title, exact: true });
  await expect(title).toBeVisible();
  const card = title.locator("../../..");
  const link = card.locator(`a[href="${target}"]`);
  await expect(
    link,
    "A project notification should provide a link to its project.",
  ).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(url(target));
  const project = await request.get(
    url(`/api/projects/${encodeURIComponent(entry.projectId)}`),
  );
  if (project.ok()) {
    const { title: projectTitle } = await readData<{ title: string }>(project);
    await expect(
      page.getByRole("heading", { name: projectTitle, exact: true }),
    ).toBeVisible();
  } else {
    await expect(
      page.getByText(/project not found|proyek tidak ditemukan/i),
    ).toBeVisible();
  }
});

test("PROF-05 P1 - another resident's notification is hidden and cannot be marked", async ({
  request,
  session,
}) => {
  requireMutationOptIn();
  const a = (await session("resident")).token;
  const b = (await session("residentB")).token;
  const entry = await notificationFixture(
    request,
    b,
    "E2E_PROF_OTHER_NOTIFICATION_ID",
  );
  expect((await inbox(request, a)).some((item) => item.id === entry.id)).toBe(
    false,
  );
  const access = await request.get(readEndpoint(entry.id), {
    headers: auth(a),
  });
  expect([400, 403, 404, 405]).toContain(access.status());
  const change = await request.patch(readEndpoint(entry.id), {
    headers: auth(a),
    data: { isRead: !entry.isRead },
  });
  expect([400, 403, 404]).toContain(change.status());
  expect(await change.json()).not.toHaveProperty("data");
  expect(
    (await inbox(request, b)).find((item) => item.id === entry.id)?.isRead,
  ).toBe(entry.isRead);
});
