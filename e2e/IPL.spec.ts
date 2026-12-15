import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type {
  AssignIplResult,
  IplOverview,
} from "../src/lib/admin-billing/admin-billing-types";
import type { PaymentRecord } from "../src/lib/payment/finance-types";
import { requireAccount, test } from "./session-fixture";
import {
  adminBilling,
  bills,
  finance,
  financeClient,
  gatewayNotice,
  historyEntry,
  hub,
  hubPath,
  incomeSnapshot,
  iplCheckout,
  mockSnapPopup,
  notify,
  orderCheckout,
  orderHistory,
  paymentOutcomes,
  paymentPath,
  readData,
  requireFinanceWrites,
  rupiah,
  startCheckout,
  transition,
  verifySandbox,
  type FinanceClient,
} from "./finance-support";
import { env, requireEnv, url } from "./support";

const issueApi = `${adminBilling}/ipl/bills`;
const overviewApi = `${adminBilling}/ipl`;
const item = { label: "E2E Community Dues", amount: 41_000 };

async function getOwnBill(client: FinanceClient, id: string) {
  const { selectedBill } = await hub(client, { billId: id });
  if (!selectedBill)
    throw new Error(`Expected bill ${id} to belong to the test resident`);
  return selectedBill;
}

function issueInput(offset: number, userIds: string[]) {
  const start = env("E2E_IPL_TEST_START_PERIOD");
  if (!start || !/^\d{4}-(0[1-9]|1[0-2])$/.test(start)) {
    throw new Error("E2E_IPL_TEST_START_PERIOD must be YYYY-MM");
  }
  const [initialYear, initialMonth] = start.split("-").map(Number);
  const period = new Date(Date.UTC(initialYear, initialMonth - 1 + offset, 1));
  const year = period.getUTCFullYear();
  const month = period.getUTCMonth() + 1;
  if (year < 2020 || year > 2100)
    throw new Error("IPL fixture period is outside the supported years");
  return {
    year,
    month,
    userIds,
    title: `E2E IPL ${year}-${String(month).padStart(2, "0")}`,
    dueDate: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    items: [item],
  };
}

function requireIssue(browserName: string) {
  requireFinanceWrites(browserName);
  requireEnv("E2E_IPL_TEST_START_PERIOD");
}

function residentPair() {
  expect(requireAccount("resident").email).not.toBe(
    requireAccount("residentB").email,
  );
}

async function residentId(client: FinanceClient) {
  const { id } = await client.get<{ id: string }>("/api/users/profile");
  expect(id).toEqual(expect.any(String));
  return id;
}

const iplTest = test.extend<{
  ipl: () => Promise<{
    admin: FinanceClient;
    forResident: (account?: "resident" | "residentB") => Promise<FinanceClient>;
    issue: (
      offset: number,
      accounts: ("resident" | "residentB")[],
    ) => Promise<string[]>;
  }>;
}>({
  ipl: async ({ request, session }, provide) => {
    await provide(async () => {
      const admin = financeClient(request, (await session("admin")).token);
      const forResident = async (
        account: "resident" | "residentB" = "resident",
      ) => financeClient(request, (await session(account)).token);

      return {
        admin,
        forResident,
        async issue(offset, accounts) {
          const clients = await Promise.all(accounts.map(forResident));
          const userIds = await Promise.all(clients.map(residentId));
          const input = issueInput(offset, userIds);
          const period = { year: input.year, month: input.month };
          for (const client of clients)
            expect((await bills(client, period)).bills).toHaveLength(0);
          const result = await readData<AssignIplResult>(
            await admin.post(issueApi, input),
          );
          expect(result).toEqual({ created: clients.length, skipped: 0 });
          return Promise.all(
            clients.map(async (client, index) => {
              const result = await bills(client, period);
              expect(result.bills).toHaveLength(1);
              const [bill] = result.bills;
              expect(bill).toMatchObject({
                ...period,
                userId: userIds[index],
                title: input.title,
                dueDate: input.dueDate,
                amount: item.amount,
                status: "BELUM_BAYAR",
                items: input.items,
              });
              return bill.id;
            }),
          );
        },
      };
    });
  },
});

function paymentInput(billId: string) {
  return { kind: "ipl", billId, requestId: randomUUID() };
}

async function createIplPayment(client: FinanceClient, billId: string) {
  return readData<PaymentRecord>(
    await client.post(paymentPath, paymentInput(billId)),
  );
}

async function showOrder(
  page: Page,
  order: PaymentRecord,
  label: string | RegExp,
) {
  await page.goto(url(orderCheckout(order)));
  await expect(page.getByRole("heading", { name: label })).toBeVisible();
}

iplTest.describe("IPL and payments", () => {
  iplTest(
    "IPL-01 P1 - issues correct dues to two verified households",
    async ({ ipl, browserName }) => {
      requireIssue(browserName);
      residentPair();
      const { issue } = await ipl();
      const ids = await issue(0, ["resident", "residentB"]);
      expect(new Set(ids).size).toBe(2);
    },
  );

  iplTest(
    "IPL-02 P1 - repeated and concurrent issuance leaves one bill per household",
    async ({ ipl, browserName }) => {
      requireIssue(browserName);
      const { admin, forResident } = await ipl();
      const resident = await forResident();
      const input = issueInput(1, [await residentId(resident)]);
      const period = { year: input.year, month: input.month };
      expect((await bills(resident, period)).bills).toHaveLength(0);
      const results = await Promise.all(
        [1, 2].map(async () =>
          readData<AssignIplResult>(await admin.post(issueApi, input)),
        ),
      );
      expect(results.map(({ created }) => created).sort()).toEqual([0, 1]);
      expect(results.map(({ skipped }) => skipped).sort()).toEqual([0, 1]);
      expect(
        await readData<AssignIplResult>(await admin.post(issueApi, input)),
      ).toEqual({ created: 0, skipped: 1 });
      expect((await bills(resident, period)).bills).toHaveLength(1);
    },
  );

  iplTest(
    "IPL-03 P1 - rejects invalid issuance without inserting any bills",
    async ({ ipl, browserName }) => {
      requireIssue(browserName);
      const { admin, forResident } = await ipl();
      const resident = await forResident();
      const input = issueInput(2, [await residentId(resident)]);
      const before = (await bills(resident)).pagination.total;
      for (const invalid of [
        { month: 0 },
        { month: 13 },
        { year: "bad year" },
        { year: 2101 },
        { dueDate: "not-a-date" },
        { items: [item, { label: "Invalid line", amount: 0 }] },
        { items: [{ ...item, amount: -1 }] },
      ]) {
        const response = await admin.post(issueApi, { ...input, ...invalid });
        expect(response.status()).toBe(400);
        expect(await response.json()).toMatchObject({
          success: false,
          message: expect.stringMatching(/invalid|tidak valid/i),
        });
      }
      expect((await bills(resident)).pagination.total).toBe(before);
    },
  );

  iplTest(
    "IPL-04 P2 - household without a bill sees the empty state",
    async ({ browserSession, request }) => {
      const { token, newPage } = await browserSession("residentEmpty");
      expect(
        (await bills(financeClient(request, token))).pagination.total,
      ).toBe(0);
      const page = await newPage();
      await page.goto(url(`${hubPath}#ipl`));
      await expect(
        page.getByText("No Community Dues Yet", { exact: true }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: "Pay now" })).toHaveCount(0);
    },
  );

  iplTest(
    "IPL-05 P1 - active bill review uses the stored amount, period, and due date",
    async ({ browserSession, request }) => {
      requireEnv("E2E_IPL_ACTIVE_BILL_ID");
      const { token, newPage } = await browserSession("resident");
      const bill = await getOwnBill(
        financeClient(request, token),
        env("E2E_IPL_ACTIVE_BILL_ID")!,
      );
      expect(bill.status).toBe("BELUM_BAYAR");
      expect(new Date(bill.dueDate!).getTime()).toBeGreaterThan(Date.now());
      const page = await newPage();
      await page.goto(url(iplCheckout(bill.id)));
      await expect(
        page.getByText(rupiah(bill.amount), { exact: true }).first(),
      ).toBeVisible();
      await expect(
        page.getByText("Continue to payment", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText(`${bill.month}/${bill.year}`, { exact: false }).first(),
      ).toBeVisible();
      const due = new Date(bill.dueDate!).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
      await expect(page.getByText(due, { exact: false }).first()).toBeVisible();
    },
  );

  iplTest(
    "IPL-06 P1 - settlement pays the bill and survives reload and a fresh login",
    async ({ ipl, browserSession, request, browserName }) => {
      requireIssue(browserName);
      await verifySandbox(request);
      const { issue, forResident } = await ipl();
      const [billId] = await issue(3, ["resident"]);
      const resident = await forResident();
      const before = await incomeSnapshot(resident, "IPL");
      const browser = await browserSession("resident");
      const page = await browser.newPage();
      await mockSnapPopup(page);
      await page.goto(url(iplCheckout(billId)));
      const order = await startCheckout(page);
      expect(order).toMatchObject({
        billId,
        amount: item.amount,
        status: "PENDING",
      });
      await transition(request, order, "settlement");
      await page.reload();
      await expect(
        page.getByRole("heading", { name: "Payment successful" }),
      ).toBeVisible();
      expect(await getOwnBill(resident, billId)).toMatchObject({
        status: "LUNAS",
        paidAt: expect.any(String),
      });
      expect(await incomeSnapshot(resident, "IPL")).toEqual({
        balance: before.balance + order.amount,
        count: before.count + 1,
      });
      const credentials = requireAccount("resident");
      const login = await request.post(url("/api/auth/login"), {
        data: credentials,
      });
      const { token } = await readData<{ token: string }>(login);
      const freshSession = financeClient(request, token);
      expect((await orderHistory(freshSession, "IPL")).orders).toContainEqual(
        expect.objectContaining({ id: order.id, status: "PAID" }),
      );
      expect((await getOwnBill(freshSession, billId)).status).toBe("LUNAS");
    },
  );

  for (const [index, outcome] of paymentOutcomes.entries()) {
    iplTest(
      `IPL-07 P1 - ${outcome.status} does not pay the bill`,
      async ({ ipl, browserSession, request, browserName }) => {
        requireIssue(browserName);
        await verifySandbox(request);
        const { issue, forResident } = await ipl();
        const [billId] = await issue(4 + index, ["resident"]);
        const resident = await forResident();
        const before = await incomeSnapshot(resident, "IPL");
        const order = await createIplPayment(resident, billId);
        await transition(request, order, outcome.gatewayStatus);
        expect(
          await readData<PaymentRecord>(await resident.payment(order.id)),
        ).toMatchObject({ status: outcome.status, paidAt: null });
        const browser = await browserSession("resident");
        await showOrder(await browser.newPage(), order, outcome.label);
        expect((await getOwnBill(resident, billId)).status).toBe("BELUM_BAYAR");
        expect(await incomeSnapshot(resident, "IPL")).toEqual(before);
      },
    );
  }

  iplTest(
    "IPL-08 P1 - overdue bill leads to customer support",
    async ({ browserSession, request }) => {
      requireEnv("E2E_IPL_OVERDUE_BILL_ID");
      const { token, newPage } = await browserSession("residentB");
      const bill = await getOwnBill(
        financeClient(request, token),
        env("E2E_IPL_OVERDUE_BILL_ID")!,
      );
      expect(bill.status).toBe("BELUM_BAYAR");
      expect(new Date(bill.dueDate!).getTime()).toBeLessThan(Date.now());
      const page = await newPage();
      await page.goto(url(`${hubPath}#ipl`));
      await page
        .getByRole("link", { name: "Contact support", exact: true })
        .click();
      await expect(page).toHaveURL(/#ipl-cs$/);
      const contact = page.getByRole("region", {
        name: "Contact Customer Support",
      });
      await expect(
        contact
          .locator('a[href^="tel:"], a[href^="https://wa.me/"]')
          .first()
          .or(contact.getByText(/please visit the housing developer/i)),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Pay now", exact: true }),
      ).toHaveCount(0);
    },
  );

  iplTest(
    "IPL-09 P1 - resumes the same pending payment from history",
    async ({ ipl, browserSession, request, browserName }) => {
      requireIssue(browserName);
      await verifySandbox(request);
      const { issue, forResident } = await ipl();
      const [billId] = await issue(8, ["resident"]);
      const resident = await forResident();
      const order = await createIplPayment(resident, billId);
      const historyBefore = (await orderHistory(resident, "IPL"))
        .orderPagination.total;
      const billsBefore = (await bills(resident)).pagination.total;
      const browser = await browserSession("resident");
      const page = await browser.newPage();
      await mockSnapPopup(page);
      await page.goto(url(`${hubPath}#ipl`));
      await historyEntry(page, order)
        .getByRole("link", { name: "Continue", exact: true })
        .click();
      await expect(page).toHaveURL(url(orderCheckout(order)));
      await expect(
        page.getByRole("heading", { name: paymentOutcomes[0].label }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Continue payment", exact: true })
        .click();
      expect((await orderHistory(resident, "IPL")).orderPagination.total).toBe(
        historyBefore,
      );
      expect((await getOwnBill(resident, billId)).status).toBe("BELUM_BAYAR");
      expect((await bills(resident)).pagination.total).toBe(billsBefore);
    },
  );

  iplTest(
    "IPL-10 P1 - rapid payment attempts and repeated settlement credit exactly once",
    async ({ ipl, browserSession, request, browserName }) => {
      requireIssue(browserName);
      await verifySandbox(request);
      const { issue, forResident } = await ipl();
      const [billId] = await issue(9, ["resident"]);
      const resident = await forResident();
      const before = await incomeSnapshot(resident, "IPL");
      const browser = await browserSession("resident");
      const page = await browser.newPage();
      await mockSnapPopup(page);
      await page.goto(url(iplCheckout(billId)));
      const startButton = page.getByRole("button", {
        name: "Continue to payment",
        exact: true,
      });
      const fromUi = page.waitForResponse(
        (response) =>
          response.url() === url(paymentPath) &&
          response.request().method() === "POST",
      );
      await startButton.dblclick();
      const order = await readData<PaymentRecord>(await fromUi);
      const retries = await Promise.all([
        createIplPayment(resident, billId),
        createIplPayment(resident, billId),
      ]);
      expect(retries.map(({ id }) => id)).toEqual([order.id, order.id]);
      const notice = await gatewayNotice(request, order, "settlement");
      const callbacks = await Promise.all([
        notify(request, notice),
        notify(request, notice),
      ]);
      expect(callbacks.map((response) => response.status())).toEqual([
        200, 200,
      ]);
      expect((await getOwnBill(resident, billId)).status).toBe("LUNAS");
      expect(
        (await orderHistory(resident, "IPL")).orders.filter(
          (entry) => entry.billId === billId,
        ),
      ).toHaveLength(1);
      expect(await incomeSnapshot(resident, "IPL")).toEqual({
        balance: before.balance + order.amount,
        count: before.count + 1,
      });
    },
  );

  iplTest(
    "IPL-11 P1 - another resident cannot view a household bill or payment",
    async ({ ipl, browserSession, request, browserName }) => {
      requireIssue(browserName);
      residentPair();
      await verifySandbox(request);
      const { issue, forResident } = await ipl();
      const [billId] = await issue(10, ["residentB"]);
      const [resident, owner] = await Promise.all([
        forResident(),
        forResident("residentB"),
      ]);
      const order = await createIplPayment(owner, billId);
      expect((await hub(resident, { billId })).selectedBill).toBeNull();
      const denied = await resident.payment(order.id);
      expect(denied.status()).toBe(404);
      expect(await denied.json()).not.toHaveProperty("data");
      expect(
        (await resident.post(paymentPath, paymentInput(billId))).status(),
      ).toBe(404);
      const browser = await browserSession("resident");
      const page = await browser.newPage();
      await page.goto(url(iplCheckout(billId)));
      await expect(page.getByText(/bill or amount not found/i)).toBeVisible();
      await page.goto(url(orderCheckout(order)));
      await expect(
        page.getByText(/transaksi tidak ditemukan|transaction not found/i),
      ).toBeVisible();
      await expect(page.getByText(order.id, { exact: true })).toHaveCount(0);
    },
  );

  iplTest(
    "IPL-12 P1 - approval pays and rejection records follow-up",
    async ({ ipl, browserName }) => {
      requireIssue(browserName);
      requireEnv("E2E_IPL_MANUAL_PROOF_URL");
      const { issue, forResident, admin } = await ipl();
      const resident = await forResident();
      const [approveId] = await issue(11, ["resident"]);
      const [rejectId] = await issue(12, ["resident"]);
      const before = await incomeSnapshot(resident, "IPL");
      for (const id of [approveId, rejectId]) {
        await readData(
          await resident.post(`${finance}/bills/${id}/pay`, {
            paymentProofUrl: env("E2E_IPL_MANUAL_PROOF_URL"),
          }),
        );
        expect((await getOwnBill(resident, id)).status).toBe(
          "MENUNGGU_VERIFIKASI",
        );
      }
      const reason = "E2E: Please submit a legible receipt.";
      await readData(await admin.patch(`${finance}/bills/${approveId}/verify`));
      await readData(
        await admin.patch(`${finance}/bills/${rejectId}/reject`, { reason }),
      );
      expect((await getOwnBill(resident, approveId)).status).toBe("LUNAS");
      expect(await getOwnBill(resident, rejectId)).toMatchObject({
        status: "BELUM_BAYAR",
        notes: expect.stringContaining(reason),
      });
      expect(await incomeSnapshot(resident, "IPL")).toEqual({
        balance: before.balance + item.amount,
        count: before.count + 1,
      });
    },
  );

  iplTest(
    "IPL-13 P2 - dashboard, chart, and filters agree with the selected period",
    async ({ browserSession, request }) => {
      requireEnv("E2E_IPL_DASHBOARD_PERIOD");
      const period = env("E2E_IPL_DASHBOARD_PERIOD")!;
      const { token, newPage } = await browserSession("admin");
      const admin = financeClient(request, token);
      const overview = await admin.get<IplOverview>(overviewApi, { period });
      expect(overview.period).toBe(period);
      const [year, month] = period.split("-").map(Number);
      const list = await bills(admin, { year, month, limit: 100 });
      expect(list.bills.length).toBeGreaterThan(0);
      expect(list.pagination.total).toBe(list.bills.length);
      const paid = list.bills.filter(({ status }) => status === "LUNAS");
      const sum = (rows: typeof list.bills) =>
        rows.reduce((total, row) => total + Number(row.amount), 0);
      expect(overview.metrics).toMatchObject({
        billedCount: list.bills.length,
        billedAmount: sum(list.bills),
        paidCount: paid.length,
        paidAmount: sum(paid),
        unpaidCount: list.bills.length - paid.length,
        unpaidAmount: sum(list.bills) - sum(paid),
      });
      expect(
        overview.trend.find((point) => point.period === period),
      ).toMatchObject(overview.breakdown);
      const category = overview.residents[0].category;
      const selected = await admin.get<IplOverview>(overviewApi, {
        period,
        category,
      });
      expect(selected.residentPagination.total).toBe(
        overview.breakdown[category],
      );
      expect(selected.residents.every((row) => row.category === category)).toBe(
        true,
      );
      const page = await newPage();
      await page.goto(url("/admin/billing#ipl"));
      await page.locator('input[type="month"]').fill(period);
      for (const [label, amount] of [
        ["Total billed", overview.metrics.billedAmount],
        ["Paid", overview.metrics.paidAmount],
        ["Unpaid", overview.metrics.unpaidAmount],
      ] as const) {
        const metric = page
          .getByText(label, { exact: true })
          .first()
          .locator("..");
        await expect(
          metric.getByText(rupiah(amount), { exact: true }),
        ).toBeVisible();
      }
      await expect(
        page.getByRole("img", { name: /community dues payment chart/i }),
      ).toBeVisible();
      const label = {
        TEPAT_WAKTU: /on time|tepat waktu/i,
        TERLAMBAT: /late|telat bayar/i,
        MENUNGGU: /pending|awaiting|menunggu verifikasi/i,
        NUNGGAK: /overdue|past deadline|lewat deadline/i,
        BELUM_JATUH_TEMPO: /not yet due|not due yet|belum jatuh tempo/i,
      }[category];
      const filter = page
        .getByRole("group", { name: "Filter by status" })
        .getByRole("button", { name: label });
      await filter.click();
      await expect(filter).toHaveAttribute("aria-pressed", "true");
      await expect(
        page
          .getByText(selected.residents[0].name, { exact: true })
          .filter({ visible: true })
          .first(),
      ).toBeVisible();
    },
  );
});
