import { expect, type Page, type APIRequestContext } from "@playwright/test";
import { requireAccount, test } from "./session-fixture";
import {
  auth,
  env,
  guestStorageState,
  login,
  requireEnv,
  requireMutationOptIn,
  url,
} from "./support";

async function getToken(page: Page) {
  return page.evaluate(() => localStorage.getItem("livon-token"));
}

async function getProfile(request: APIRequestContext, token: string) {
  return request.get(url("/api/users/profile"), {
    headers: auth(token),
  });
}

type RegistrationPayload = {
  email: string;
  password: string;
  role: "WARGA";
  fullName: string;
  phone: string;
  kkNumber: string;
  nik: string;
  blockHouse: string;
  houseNumber: string;
};

function uniqueDigits() {
  return `${Date.now()}${Math.floor(Math.random() * 1_000_000)
    .toString()
    .padStart(6, "0")}`.slice(-16);
}

function registrationPayload(
  overrides: Partial<RegistrationPayload> = {},
): RegistrationPayload {
  const unique = uniqueDigits();
  return {
    email: `e2e-${Date.now()}-${unique.slice(-4)}@example.test`,
    password: "InternalTest-Pass123!",
    role: "WARGA",
    fullName: "E2E Internal Test",
    phone: "081234567890",
    kkNumber: unique,
    nik: uniqueDigits(),
    blockHouse: "E2E",
    houseNumber: "1",
    ...overrides,
  };
}

test.use({ storageState: guestStorageState });

test.describe("Authentication scenarios", () => {
  test("AUTH-01 P1 - resident login and session survives refresh", async ({
    page,
    request,
  }) => {
    const { email, password } = requireAccount("resident");
    await login(page, email, password);

    await expect(page).toHaveURL(/\/map(?:\?.*)?$/);
    const tokenBeforeRefresh = await getToken(page);
    expect(tokenBeforeRefresh).toBeTruthy();

    await page.reload();
    await expect(page).toHaveURL(/\/map(?:\?.*)?$/);
    expect(await getToken(page)).toBe(tokenBeforeRefresh);

    const profileResponse = await getProfile(request, tokenBeforeRefresh!);
    expect(profileResponse.ok()).toBeTruthy();
    const profileBody = await profileResponse.json();
    const profile = profileBody.data?.data ?? profileBody.data;
    expect(profile.email).toBe(email);
    expect(profile.role).toBe("WARGA");
  });

  test("AUTH-02 P1 - admin opens dashboard with the correct identity", async ({
    page,
    request,
  }) => {
    const { email, password } = requireAccount("admin");
    await login(page, email, password);
    await expect(page).toHaveURL(/\/admin\/users(?:\?.*)?$/);

    const dashboardResponse = await page.goto(url("/admin/dashboard"));
    expect(dashboardResponse?.ok()).toBeTruthy();
    await expect(page).toHaveURL(/\/admin\/dashboard(?:\?.*)?$/);
    await expect(
      page.getByRole("heading", { name: "Admin Dashboard" }),
    ).toBeVisible();

    const token = await getToken(page);
    expect(token).toBeTruthy();
    const profileResponse = await getProfile(request, token!);
    expect(profileResponse.ok()).toBeTruthy();
    const profileBody = await profileResponse.json();
    const profile = profileBody.data?.data ?? profileBody.data;
    expect(profile.email).toBe(email);
    expect(["AGENCY", "DEVELOPER"]).toContain(profile.role);
  });

  test("AUTH-03 P1 - unknown email and wrong password are rejected without a token", async ({
    request,
  }) => {
    const { email, password } = requireAccount("resident");
    const cases = [
      {
        email: `unknown-${Date.now()}@example.test`,
        password: "InternalTest-Pass123!",
      },
      {
        email,
        password: `${password}wrong`,
      },
    ];

    for (const credentials of cases) {
      const response = await request.post(url("/api/auth/login"), {
        data: credentials,
      });
      expect(response.ok()).toBeFalsy();
      const body = await response.json();
      expect(body.data?.token).toBeUndefined();
    }
  });

  test("AUTH-04 P1 - unverified resident login is rejected with verification guidance", async ({
    request,
  }) => {
    requireEnv("E2E_UNVERIFIED_EMAIL", "E2E_UNVERIFIED_PASSWORD");
    const response = await request.post(url("/api/auth/login"), {
      data: {
        email: env("E2E_UNVERIFIED_EMAIL"),
        password: env("E2E_UNVERIFIED_PASSWORD"),
      },
    });

    expect(response.ok()).toBeFalsy();
    const body = await response.json();
    expect(body.message).toMatch(/verify.*email|email.*verif/i);
    expect(body.data?.token).toBeUndefined();
  });

  test("AUTH-05 P1 - registration succeeds once and rejects duplicate email, NIK, and KK", async ({
    request,
  }) => {
    requireMutationOptIn();
    requireEnv("E2E_DUPLICATE_NIK", "E2E_DUPLICATE_KK");

    const validRegistration = registrationPayload();
    const firstRegistration = await request.post(url("/api/auth/register"), {
      data: validRegistration,
    });
    expect(firstRegistration.status()).toBe(201);
    expect((await firstRegistration.json()).success).toBeTruthy();

    const duplicateEmail = await request.post(url("/api/auth/register"), {
      data: validRegistration,
    });
    expect([400, 409]).toContain(duplicateEmail.status());

    const duplicateNik = await request.post(url("/api/auth/register"), {
      data: registrationPayload({ nik: env("E2E_DUPLICATE_NIK")! }),
    });
    expect([400, 409]).toContain(duplicateNik.status());

    const duplicateKk = await request.post(url("/api/auth/register"), {
      data: registrationPayload({ kkNumber: env("E2E_DUPLICATE_KK")! }),
    });
    expect([400, 409]).toContain(duplicateKk.status());
  });

  test("AUTH-06 P2 - registration form rejects missing and invalid fields", async ({
    page,
  }) => {
    await page.goto(url("/auth/register"));

    const registerButton = page.getByRole("button", {
      name: "Register",
      exact: true,
    });
    await expect(registerButton).toBeDisabled();

    await page.getByPlaceholder("Email address").fill("invalid-email");
    await expect(page.getByText("Email is invalid")).toBeVisible();

    const nik = page.getByPlaceholder("NIK (16 digits)");
    await nik.fill("123456789012345");
    await expect(page.getByText("NIK must be exactly 16 digits")).toBeVisible();
    await nik.fill("12345678901234567");
    await expect(page.getByText("NIK must be exactly 16 digits")).toBeVisible();

    const kk = page.getByPlaceholder("Family Card Number (16 digits)");
    await kk.fill("123456789012345");
    await expect(
      page.getByText("Family Card Number must be exactly 16 digits"),
    ).toBeVisible();
    await kk.fill("12345678901234567");
    await expect(
      page.getByText("Family Card Number must be exactly 16 digits"),
    ).toBeVisible();

    await page.getByPlaceholder("Password", { exact: true }).fill("Pass123!");
    await page.getByPlaceholder("Confirm password").fill("Different123!");
    await expect(page.getByText("Passwords do not match")).toBeVisible();
    await expect(registerButton).toBeDisabled();
  });

  test("AUTH-07 P1 - verification link verifies the account and rejects invalid, expired, and reused links", async ({
    page,
    request,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "Verification links are one-time use; run this scenario once in Chromium.",
    );
    requireMutationOptIn();
    requireEnv(
      "E2E_VERIFY_URL",
      "E2E_NEW_ACCOUNT_EMAIL",
      "E2E_NEW_ACCOUNT_PASSWORD",
      "E2E_EXPIRED_VERIFY_TOKEN",
    );

    const verifyUrl = new URL(env("E2E_VERIFY_URL")!);
    const token = verifyUrl.searchParams.get("token");
    expect(token).toBeTruthy();

    await page.goto(verifyUrl.toString());
    await expect(page).toHaveURL(/\/auth\/login\?verified=true/);
    await login(
      page,
      env("E2E_NEW_ACCOUNT_EMAIL")!,
      env("E2E_NEW_ACCOUNT_PASSWORD")!,
    );
    await expect(page).toHaveURL(/\/map(?:\?.*)?$/);

    const usedTokenResponse = await request.get(
      url(`/api/auth/verify?token=${encodeURIComponent(token!)}`),
    );
    expect(usedTokenResponse.status()).toBe(400);

    const invalidTokenResponse = await request.get(
      url("/api/auth/verify?token=invalid-e2e-token"),
    );
    expect(invalidTokenResponse.status()).toBe(400);

    const expiredTokenResponse = await request.get(
      url(
        `/api/auth/verify?token=${encodeURIComponent(env("E2E_EXPIRED_VERIFY_TOKEN")!)}`,
      ),
    );
    expect(expiredTokenResponse.status()).toBe(400);
  });

  test("AUTH-08 P1 - logout and invalid tokens cannot access protected profile API", async ({
    page,
    request,
  }) => {
    const { email, password } = requireAccount("resident");
    await login(page, email, password);
    await expect(page).toHaveURL(/\/map(?:\?.*)?$/);

    const token = await getToken(page);
    expect(token).toBeTruthy();
    await page.getByRole("button", { name: "Account menu" }).click();
    const logoutResponse = page.waitForResponse(
      (response) =>
        response.url() === url("/api/auth/logout") &&
        response.request().method() === "POST",
    );
    await page.getByRole("menuitem", { name: "Logout" }).click();
    expect((await logoutResponse).ok()).toBeTruthy();
    await expect(page).toHaveURL(/\/auth\/login(?:\?.*)?$/);

    await page.goto(url("/admin/dashboard"));
    await expect(page).toHaveURL(/\/auth\/login(?:\?.*)?$/);

    const loggedOutResponse = await getProfile(request, token!);
    expect(loggedOutResponse.ok()).toBeFalsy();

    const invalidTokenResponse = await request.get(url("/api/users/profile"), {
      headers: { Authorization: "Bearer invalid-e2e-token" },
    });
    expect(invalidTokenResponse.ok()).toBeFalsy();
  });

  test("AUTH-09 P1 - resident is denied admin bill, news, and citizen-verification actions", async ({
    request,
    session,
  }) => {
    requireMutationOptIn();
    requireEnv("E2E_CITIZEN_USER_ID");
    const { token } = await session("resident");
    const headers = auth(token);

    const billResponse = await request.post(
      url("/api/finance/bills/generate"),
      {
        headers,
        data: { month: 1, year: 2099, amount: 1, title: "E2E auth check" },
      },
    );
    expect(billResponse.status()).toBe(403);

    const newsResponse = await request.post(url("/api/news"), {
      headers,
      data: { title: "E2E unauthorized news check" },
    });
    expect([400, 403]).toContain(newsResponse.status());
    expect((await newsResponse.json()).message).toMatch(/forbidden/i);

    const verifyResponse = await request.patch(
      url(
        `/api/agency/citizens/${encodeURIComponent(env("E2E_CITIZEN_USER_ID")!)}/verify`,
      ),
      { headers, data: { isVerified: true } },
    );
    expect([400, 403]).toContain(verifyResponse.status());
    expect((await verifyResponse.json()).message).toMatch(/forbidden/i);
  });

  test("AUTH-10 P1 - reset link changes password once and rejects old password and token reuse", async ({
    page,
    request,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "Reset links are one-time use; run this scenario once in Chromium.",
    );
    requireMutationOptIn();
    requireEnv(
      "E2E_RESET_URL",
      "E2E_RESET_EMAIL",
      "E2E_RESET_OLD_PASSWORD",
      "E2E_RESET_NEW_PASSWORD",
    );

    const resetUrl = new URL(env("E2E_RESET_URL")!);
    const token = resetUrl.searchParams.get("token");
    expect(token).toBeTruthy();

    await page.goto(resetUrl.toString());
    await page
      .getByPlaceholder("Password", { exact: true })
      .fill(env("E2E_RESET_NEW_PASSWORD")!);
    await page
      .getByPlaceholder("Confirm password")
      .fill(env("E2E_RESET_NEW_PASSWORD")!);
    await page.getByRole("button", { name: "Reset Password" }).click();
    await expect(page).toHaveURL(/\/auth\/login\?reset=true/);

    await login(page, env("E2E_RESET_EMAIL")!, env("E2E_RESET_OLD_PASSWORD")!);
    await expect(
      page.getByText(/invalid credentials|login failed/i),
    ).toBeVisible();

    await login(page, env("E2E_RESET_EMAIL")!, env("E2E_RESET_NEW_PASSWORD")!);
    await expect(page).toHaveURL(/\/map(?:\?.*)?$/);

    const reusedTokenResponse = await request.post(
      url("/api/auth/reset-password"),
      {
        data: {
          token,
          password: env("E2E_RESET_NEW_PASSWORD"),
          confirmPassword: env("E2E_RESET_NEW_PASSWORD"),
        },
      },
    );
    expect(reusedTokenResponse.ok()).toBeFalsy();
  });

  test("AUTH-11 P2 - Google login starts the configured OAuth flow", async ({
    page,
  }) => {
    test.skip(
      env("E2E_GOOGLE_OAUTH_ENABLED") !== "true",
      "Terhalang: enable the Google OAuth integration and set E2E_GOOGLE_OAUTH_ENABLED=true.",
    );

    await page.goto(url("/auth/login"));
    await page.getByRole("link", { name: "Continue with Google" }).click();
    await expect(page).toHaveURL(/accounts\.google\.com/);
  });
});
