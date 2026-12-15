import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import type {
  KpiCardsSummary,
  PaginatedBillsResult,
  PaginatedTransactionsResult,
  ResidentBillItem,
  TransactionListItem,
} from "../src/lib/finance/finance-types";
import type { PaymentRecord } from "../src/lib/payment/finance-types";
import {
  auth,
  env,
  readData,
  requireEnv,
  requireMutationOptIn,
  url,
} from "./support";

export { readData } from "./support";

export const finance = "/api/finance";
export const adminBilling = "/api/admin/billing";
export const hubPath = "/crowdfunding";
export const paymentPath = `${finance}/payments`;
export const walletPath = `${hubPath}#donasi`;
export const rupiah = (amount: number) =>
  `Rp ${amount.toLocaleString("en-GB")}`;

type Params = Record<string, string | number>;
type Fund = "IPL" | "DONASI";

export function financeClient(request: APIRequestContext, token: string) {
  const headers = auth(token);
  return {
    async get<T>(path: string, params?: Params) {
      return readData<T>(await request.get(url(path), { headers, params }));
    },
    post(path: string, data: object) {
      return request.post(url(path), { headers, data });
    },
    patch(path: string, data: object = {}) {
      return request.patch(url(path), { headers, data });
    },
    payment(id: string) {
      return request.get(url(orderApi(id)), { headers });
    },
  };
}

export type FinanceClient = ReturnType<typeof financeClient>;

export const summary = (client: FinanceClient) =>
  client.get<KpiCardsSummary>(`${finance}/summary`);
export const bills = (client: FinanceClient, params?: Params) =>
  client.get<PaginatedBillsResult>(`${finance}/bills`, params);
export const transactions = (client: FinanceClient, params: Params) =>
  client.get<PaginatedTransactionsResult>(`${finance}/transactions`, params);
export async function incomeSnapshot(client: FinanceClient, fundType: Fund) {
  const [totals, income] = await Promise.all([
    summary(client),
    transactions(client, { fundType, type: "PEMASUKAN", limit: 1 }),
  ]);
  return {
    balance: fundType === "IPL" ? totals.iplBalance : totals.donationBalance,
    count: income.pagination.total,
  };
}
export const orderApi = (id: string) =>
  `${paymentPath}/${encodeURIComponent(id)}`;

export type Hub = {
  selectedBill: ResidentBillItem | null;
  orders: PaymentRecord[];
  orderPagination: { total: number };
  expenses: TransactionListItem[];
  expensePagination: { totalPages: number };
  donationIncomes: {
    id: string;
    donorName: string;
    anonymous: boolean;
    amount: number;
    message: string | null;
  }[];
};

export const hub = (client: FinanceClient, params?: Params) =>
  client.get<Hub>(`${finance}/hub`, params);
export const orderHistory = (client: FinanceClient, orderFund: Fund) =>
  hub(client, { orderFund });

export const iplCheckout = (billId: string) =>
  `/payment/ipl?bill=${encodeURIComponent(billId)}`;
export const orderCheckout = (order: Pick<PaymentRecord, "id" | "kind">) =>
  `/payment/${order.kind === "ipl" ? "ipl" : "donasi"}?order=${encodeURIComponent(order.id)}`;

export function historyEntry(page: Page, order: PaymentRecord) {
  const title =
    order.kind === "ipl" ? "Community Dues Payment History" : "My Donations";
  const history = page.getByRole("region", { name: title });
  const link = page.locator(`a[href="${orderCheckout(order)}"]`);
  return history.getByRole("listitem").filter({ has: link });
}

export function requireFinanceWrites(browserName: string) {
  requireMutationOptIn();
  test.skip(
    browserName !== "chromium",
    "Shared finance fixtures run once in Chromium.",
  );
  test.skip(
    env("E2E_FINANCE_TEST_DB") !== "true",
    "Set E2E_FINANCE_TEST_DB=true for the dedicated finance test database.",
  );
  if (!["127.0.0.1", "localhost"].includes(new URL(url("/")).hostname)) {
    throw new Error(
      "Finance mutations require a local app connected to the test database.",
    );
  }
}

export async function verifySandbox(request: APIRequestContext) {
  requireEnv("E2E_FINANCE_SANDBOX_URL");
  const response = await request.get(sandboxUrl("/health"));
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ service: "livon-e2e-finance" });
  const app = await request.get(url("/payment/donasi?jumlah=25000"));
  expect(app.status()).toBe(200);
  const html = await app.text();
  expect(
    html.includes("livon-e2e-fixture-client"),
    "App must use the fixture merchant keys",
  ).toBe(true);
}

function sandboxUrl(path: string) {
  const target = new URL(path, env("E2E_FINANCE_SANDBOX_URL"));
  if (target.protocol !== "http:" || target.hostname !== "127.0.0.1") {
    throw new Error(
      "E2E_FINANCE_SANDBOX_URL must be the loopback finance simulator.",
    );
  }
  return target.toString();
}

export const paymentOutcomes = [
  {
    gatewayStatus: "pending",
    status: "PENDING",
    label: /awaiting payment|menunggu pembayaran/i,
  },
  { gatewayStatus: "deny", status: "FAILED", label: /failed|gagal/i },
  {
    gatewayStatus: "cancel",
    status: "CANCELLED",
    label: /canceled|dibatalkan/i,
  },
  { gatewayStatus: "expire", status: "EXPIRED", label: /expired|kedaluwarsa/i },
] as const;

type GatewayStatus =
  | (typeof paymentOutcomes)[number]["gatewayStatus"]
  | "settlement";
type Notice = {
  order_id: string;
  status_code: string;
  gross_amount: string;
  signature_key: string;
};

export async function gatewayNotice(
  request: APIRequestContext,
  order: Pick<PaymentRecord, "id" | "amount">,
  status: GatewayStatus,
  options: { amount?: number; unknown?: boolean } = {},
) {
  const response = await request.post(sandboxUrl("/scenario"), {
    data: { id: order.id, status, amount: order.amount, ...options },
  });
  expect(
    response.status(),
    "Order must have been created by the loopback simulator",
  ).toBe(200);
  return (await response.json()) as Notice;
}

export function notify(request: APIRequestContext, notice: Notice) {
  return request.post(url(`${paymentPath}/webhook`), { data: notice });
}

export async function transition(
  request: APIRequestContext,
  order: PaymentRecord,
  status: GatewayStatus,
) {
  expect(
    (
      await notify(request, await gatewayNotice(request, order, status))
    ).status(),
  ).toBe(200);
}

export function donationInput(
  amount: number,
  options: { anonymous?: boolean; message?: string } = {},
) {
  return { kind: "donation", requestId: randomUUID(), amount, ...options };
}

export async function createDonation(
  client: FinanceClient,
  amount: number,
  options?: { anonymous?: boolean; message?: string },
) {
  return readData<PaymentRecord>(
    await client.post(paymentPath, donationInput(amount, options)),
  );
}

export async function startCheckout(page: Page) {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url() === url(paymentPath) &&
      candidate.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Continue to payment", exact: true })
    .click();
  const order = await readData<PaymentRecord>(await response);
  await expect(page).toHaveURL(url(orderCheckout(order)));
  return order;
}

export async function mockSnapPopup(page: Page) {
  await page.route("https://app.sandbox.midtrans.com/snap/snap.js", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.snap = { pay() {} };",
    }),
  );
}
