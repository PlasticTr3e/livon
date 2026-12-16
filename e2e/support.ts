import { expect, test, type APIResponse, type Page } from "@playwright/test";

export const baseUrl = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";
export const url = (path: string) => new URL(path, baseUrl).toString();
export const env = (name: string) => process.env[name];
export const englishLocalStorage = {
  origin: new URL(baseUrl).origin,
  localStorage: [{ name: "livon-language", value: "en" }],
};
export const guestStorageState = {
  cookies: [],
  origins: [englishLocalStorage],
};

export function requireEnv(...names: string[]) {
  const missing = names.filter((name) => !env(name));
  test.skip(missing.length > 0, `Set: ${missing.join(", ")}`);
}

export function requireMutationOptIn() {
  test.skip(
    env("E2E_ALLOW_MUTATIONS") !== "true",
    "Set E2E_ALLOW_MUTATIONS=true to run tests that change data.",
  );
}

export function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

export function responseData<T>(body: { data: T }) {
  return body.data;
}

export async function readData<T>(
  response: Pick<APIResponse, "status" | "url" | "json">,
  status = 200,
) {
  expect(response.status(), `${response.url()} status`).toBe(status);
  const body = await response.json();
  expect(body.success).toBe(true);
  return responseData<T>(body);
}

export async function login(page: Page, email: string, password: string) {
  await page.goto(url("/auth/login"));
  await page.getByPlaceholder("Email address").fill(email);
  await page.getByPlaceholder("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log In", exact: true }).click();
}
