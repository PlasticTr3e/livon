import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { DonationAdminOverview } from "../src/lib/admin-billing/admin-billing-types";
import type { TransactionListItem } from "../src/lib/finance/finance-types";
import type { PaymentRecord } from "../src/lib/payment/finance-types";
import { requireAccount, test } from "./session-fixture";
import {
  adminBilling,
  createDonation,
  donationInput,
  finance,
  financeClient,
  gatewayNotice,
  historyEntry,
  hub,
  incomeSnapshot,
  mockSnapPopup,
  notify,
  orderHistory,
  paymentOutcomes,
  paymentPath,
  readData,
  requireFinanceWrites,
  rupiah,
  startCheckout,
  summary,
  transactions,
  transition,
  verifySandbox,
  walletPath,
} from "./finance-support";
import { env, requireEnv, url } from "./support";

const donationFormPath = "/crowdfunding/donasi";
const adminPath = "/admin/billing#donasi";
const withdrawalApi = `${finance}/transactions`;
const adminDonationApi = `${adminBilling}/donations`;
const presets = [25_000, 50_000, 100_000, 250_000];
const min = 10_000;
const max = 50_000_000;

function withdrawal(amount: number) {
  return {
    title: `E2E Withdrawal ${randomUUID()}`,
    amount,
    fundType: "DONASI",
    category: "E2E Community Care",
    description: "E2E contribution for the test household.",
  };
}

async function reviewDonation(page: Page, amount: number, preset: boolean) {
  await page.goto(url(donationFormPath));
  if (preset) {
    await page
      .getByRole("radio", { name: rupiah(amount), exact: true })
      .check();
  } else {
    await page
      .getByLabel("Other amount (IDR)", { exact: true })
      .fill(String(amount));
  }
  await page
    .getByRole("button", { name: "Review donation", exact: true })
    .click();
  await expect(page).toHaveURL(url(`/payment/donasi?jumlah=${amount}`));
  await expect(
    page.getByRole("heading", { name: "Confirm donation" }),
  ).toBeVisible();
  await expect(
    page.getByText(rupiah(amount), { exact: true }).first(),
  ).toBeVisible();
}

test.describe("Donations and fund transactions", () => {
  test("DON-01 P1 - all presets and a custom amount carry through to checkout", async ({
    browserSession,
  }) => {
    const browser = await browserSession("resident");
    const page = await browser.newPage();
    for (const amount of presets) {
      await test.step(`Review preset ${amount}`, () =>
        reviewDonation(page, amount, true));
    }
    await reviewDonation(page, 37_500, false);
  });

  test("DON-02 P1 - server rejects missing or invalid donation amounts", async ({
    session,
    request,
  }) => {
    const resident = financeClient(request, (await session("resident")).token);
    const before = await incomeSnapshot(resident, "DONASI");
    const ordersBefore = (await orderHistory(resident, "DONASI"))
      .orderPagination.total;
    for (const value of [
      undefined,
      "",
      0,
      -1,
      "abc",
      min + 0.5,
      min - 1,
      max + 1,
    ]) {
      const result = await resident.post(paymentPath, {
        ...donationInput(min),
        amount: value,
      });
      expect(result.status()).toBe(400);
      expect(await result.json()).toMatchObject({
        success: false,
        message: expect.stringMatching(/invalid|tidak valid/i),
      });
    }
    expect((await orderHistory(resident, "DONASI")).orderPagination.total).toBe(
      ordersBefore,
    );
    expect(await incomeSnapshot(resident, "DONASI")).toEqual(before);
  });

  test("DON-02 P1 - exact minimum and maximum are accepted without credit while pending", async ({
    session,
    request,
    browserName,
  }) => {
    requireFinanceWrites(browserName);
    await verifySandbox(request);
    const resident = financeClient(request, (await session("resident")).token);
    const before = await incomeSnapshot(resident, "DONASI");
    for (const amount of [min, max]) {
      expect(await createDonation(resident, amount)).toMatchObject({
        amount,
        status: "PENDING",
      });
    }
    expect(await incomeSnapshot(resident, "DONASI")).toEqual(before);
  });

  test("DON-03 P1 - paid donation increases the balance and history exactly once", async ({
    browserSession,
    request,
    browserName,
  }) => {
    requireFinanceWrites(browserName);
    await verifySandbox(request);
    const { token, newPage } = await browserSession("resident");
    const resident = financeClient(request, token);
    const before = await incomeSnapshot(resident, "DONASI");
    const orderCount = (await orderHistory(resident, "DONASI")).orderPagination
      .total;
    const page = await newPage();
    await mockSnapPopup(page);
    await reviewDonation(page, 37_500, false);
    const order = await startCheckout(page);
    expect(order).toMatchObject({
      kind: "donation",
      amount: 37_500,
      status: "PENDING",
    });
    await transition(request, order, "settlement");
    await page.goto(url(walletPath));
    await expect(historyEntry(page, order)).toBeVisible();
    await page.reload();
    await expect(historyEntry(page, order)).toContainText(
      /successful|berhasil/i,
    );
    await expect(historyEntry(page, order)).toContainText(rupiah(order.amount));
    const history = await orderHistory(resident, "DONASI");
    expect(history.orderPagination.total).toBe(orderCount + 1);
    expect(history.orders.filter(({ id }) => id === order.id)).toEqual([
      expect.objectContaining({ amount: order.amount, status: "PAID" }),
    ]);
    expect(await incomeSnapshot(resident, "DONASI")).toEqual({
      balance: before.balance + order.amount,
      count: before.count + 1,
    });
  });

  for (const outcome of paymentOutcomes) {
    test(`DON-04 P1 - ${outcome.status} is visible privately without increasing funds`, async ({
      browserSession,
      request,
      browserName,
    }) => {
      requireFinanceWrites(browserName);
      await verifySandbox(request);
      const { token, newPage } = await browserSession("resident");
      const resident = financeClient(request, token);
      const before = await incomeSnapshot(resident, "DONASI");
      const order = await createDonation(resident, min);
      await transition(request, order, outcome.gatewayStatus);
      const page = await newPage();
      await page.goto(url(walletPath));
      await expect(historyEntry(page, order)).toContainText(outcome.label);
      expect(
        await readData<PaymentRecord>(await resident.payment(order.id)),
      ).toMatchObject({ status: outcome.status, paidAt: null });
      expect(await incomeSnapshot(resident, "DONASI")).toEqual(before);
    });
  }

  test("DON-05 P1 - invalid callbacks cannot credit funds and repeated valid callbacks credit once", async ({
    session,
    request,
    browserName,
  }) => {
    requireFinanceWrites(browserName);
    await verifySandbox(request);
    const resident = financeClient(request, (await session("resident")).token);
    const before = await incomeSnapshot(resident, "DONASI");
    const order = await createDonation(resident, min);

    const wrongAmount = await gatewayNotice(request, order, "settlement", {
      amount: order.amount + 1,
    });
    const badSignature = { ...wrongAmount, signature_key: "0".repeat(128) };
    expect((await notify(request, badSignature)).status()).toBe(403);
    const missingOrder = { id: `LIVON-${randomUUID()}`, amount: order.amount };
    const unknown = await gatewayNotice(request, missingOrder, "pending", {
      unknown: true,
    });
    expect((await notify(request, unknown)).status()).toBe(404);
    expect((await notify(request, wrongAmount)).status()).toBe(409);
    expect(await incomeSnapshot(resident, "DONASI")).toEqual(before);

    const valid = await gatewayNotice(request, order, "settlement");
    const callbacks = await Promise.all([
      notify(request, valid),
      notify(request, valid),
    ]);
    expect(callbacks.map((response) => response.status())).toEqual([200, 200]);
    expect(
      await readData<PaymentRecord>(await resident.payment(order.id)),
    ).toMatchObject({ status: "PAID", amount: order.amount });
    expect(await incomeSnapshot(resident, "DONASI")).toEqual({
      balance: before.balance + order.amount,
      count: before.count + 1,
    });
  });

  test("DON-06 P2 - anonymous donation hides identity and renders the message as text", async ({
    browserSession,
    request,
    browserName,
  }) => {
    requireFinanceWrites(browserName);
    expect(requireAccount("resident").email).not.toBe(
      requireAccount("residentB").email,
    );
    await verifySandbox(request);
    const donor = await browserSession("resident");
    const observer = await browserSession("residentB");
    const resident = financeClient(request, donor.token);
    const other = financeClient(request, observer.token);
    const message = `<b>E2E ${randomUUID()}</b>`;
    const donorPage = await donor.newPage();
    await mockSnapPopup(donorPage);
    await donorPage.goto(url(donationFormPath));
    await donorPage.getByRole("checkbox", { name: /anonymous/i }).check();
    await donorPage
      .getByLabel(/message for the community|pesan untuk komunitas/i)
      .fill(message);
    await donorPage
      .getByRole("button", { name: "Review donation", exact: true })
      .click();
    const order = await startCheckout(donorPage);
    await transition(request, order, "settlement");

    const entry = (await hub(other)).donationIncomes.find(
      (income) => income.message === message,
    );
    expect(entry).toMatchObject({
      donorName: "Anonim",
      anonymous: true,
      amount: order.amount,
    });
    expect(entry).not.toHaveProperty("realName");
    expect((await other.payment(order.id)).status()).toBe(404);
    const observerPage = await observer.newPage();
    await observerPage.goto(url(walletPath));
    await expect(
      observerPage.getByText(message).filter({ visible: true }),
    ).toBeVisible();
    await expect(
      observerPage.locator("b").filter({ hasText: message.slice(3, -4) }),
    ).toHaveCount(0);
    await donorPage.goto(url(walletPath));
    await expect(historyEntry(donorPage, order)).toContainText(
      /successful|berhasil/i,
    );
    expect(
      await readData<PaymentRecord>(await resident.payment(order.id)),
    ).toMatchObject({ status: "PAID" });
  });

  test("DON-07 P1 - admin withdrawal debits the fund and appears in the resident ledger", async ({
    browserSession,
    request,
    browserName,
  }) => {
    requireFinanceWrites(browserName);
    const admin = await browserSession("admin");
    const resident = await browserSession("resident");
    const client = financeClient(request, admin.token);
    const before = (await summary(client)).donationBalance;
    expect(
      before,
      "Seed a positive donation balance in the test database",
    ).toBeGreaterThan(1);
    const expense = withdrawal(1);
    const page = await admin.newPage();
    await page.goto(url(adminPath));
    const form = page
      .locator("form")
      .filter({ has: page.locator('input[name="amount"]') });
    await expect(
      page.getByRole("heading", { name: "Withdraw Funds", exact: true }),
    ).toBeVisible();
    for (const [name, value] of Object.entries({
      title: expense.title,
      amount: String(expense.amount),
      category: expense.category,
      description: expense.description,
    })) {
      await form.locator(`[name="${name}"]`).fill(value);
    }
    const date = form.locator('input[name="date"]');
    const transactionDay = await date.inputValue();
    expect(transactionDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const saved = page.waitForResponse(
      (response) =>
        response.url() === url(withdrawalApi) &&
        response.request().method() === "POST",
    );
    await form.locator('button[type="submit"]').click();
    const created = await readData<TransactionListItem>(await saved, 201);
    expect(created).toMatchObject(expense);
    expect(created.transactionDate).toContain(transactionDay);
    expect((await summary(client)).donationBalance).toBe(
      before - expense.amount,
    );
    const ledger = await transactions(client, {
      fundType: "DONASI",
      type: "PENGELUARAN",
      search: expense.title,
    });
    expect(ledger.transactions.map(({ id }) => id)).toEqual([created.id]);
    const residentPage = await resident.newPage();
    await residentPage.goto(url(walletPath));
    await residentPage
      .getByRole("button", { name: /outgoing funds|uang keluar/i })
      .click();
    const residentClient = financeClient(request, resident.token);
    let expensePage = await hub(residentClient, { expenseFund: "DONASI" });
    const next = residentPage
      .getByRole("navigation", { name: /outgoing funds|uang keluar/i })
      .getByRole("button", { name: "Next", exact: true });
    for (
      let pageNumber = 2;
      pageNumber <= expensePage.expensePagination.totalPages &&
      !expensePage.expenses.some(({ id }) => id === created.id);
      pageNumber++
    ) {
      const response = residentPage.waitForResponse((candidate) => {
        const address = new URL(candidate.url());
        return (
          address.pathname === `${finance}/hub` &&
          address.searchParams.get("expenseFund") === "DONASI" &&
          address.searchParams.get("expensePage") === String(pageNumber)
        );
      });
      await next.click();
      expensePage = await readData<typeof expensePage>(await response);
    }
    await expect(
      residentPage
        .getByText(expense.title, { exact: true })
        .filter({ visible: true }),
    ).toBeVisible();
  });

  test("DON-08 P1 - overdraw and concurrent withdrawals cannot make the balance negative", async ({
    session,
    request,
    browserName,
  }) => {
    requireFinanceWrites(browserName);
    const admin = financeClient(request, (await session("admin")).token);
    const before = (await summary(admin)).donationBalance;
    expect(
      before,
      "Seed at least Rp 2 of donation balance",
    ).toBeGreaterThanOrEqual(2);
    const overdraft = withdrawal(before + 1);
    expect((await admin.post(withdrawalApi, overdraft)).status()).toBe(409);
    expect((await summary(admin)).donationBalance).toBe(before);
    const amount = Math.floor(before / 2) + 1;
    const expenses = [withdrawal(amount), withdrawal(amount)];
    const responses = await Promise.all(
      expenses.map((expense) => admin.post(withdrawalApi, expense)),
    );
    expect(responses.map((response) => response.status()).sort()).toEqual([
      201, 409,
    ]);
    expect((await summary(admin)).donationBalance).toBe(before - amount);
    for (const [index, expense] of expenses.entries()) {
      const ledger = await transactions(admin, {
        fundType: "DONASI",
        type: "PENGELUARAN",
        search: expense.title,
      });
      expect(ledger.pagination.total).toBe(
        responses[index].status() === 201 ? 1 : 0,
      );
    }
  });

  test("DON-09 P1 - resident cannot use admin fund mutation endpoints", async ({
    session,
    request,
    browserName,
  }) => {
    requireFinanceWrites(browserName);
    const resident = financeClient(request, (await session("resident")).token);
    const before = await summary(resident);
    const expense = withdrawal(1);
    const countBefore = (await transactions(resident, { fundType: "DONASI" }))
      .pagination.total;
    for (const result of [
      await resident.post(withdrawalApi, expense),
      await resident.post(`${finance}/donations`, {
        amount: min,
        description: expense.title,
      }),
    ]) {
      expect(result.status()).toBe(403);
      expect(await result.json()).toMatchObject({ success: false });
    }
    expect((await summary(resident)).donationBalance).toBe(
      before.donationBalance,
    );
    expect(
      (await transactions(resident, { fundType: "DONASI" })).pagination.total,
    ).toBe(countBefore);
  });

  test("DON-10 P2 - incoming and outgoing rows follow month, day, and pagination", async ({
    browserSession,
    request,
  }) => {
    requireEnv("E2E_DONATION_DAY");
    const day = env("E2E_DONATION_DAY")!;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
      throw new Error("E2E_DONATION_DAY must be YYYY-MM-DD");
    const period = day.slice(0, 7);
    const { token, newPage } = await browserSession("admin");
    const admin = financeClient(request, token);
    const all = await summary(admin);
    const page = await newPage();
    await page.goto(url(adminPath));
    await page.locator('input[type="month"]').fill(period);

    for (const ledger of ["IN", "OUT"] as const) {
      const name =
        ledger === "IN"
          ? /incoming funds|uang masuk/i
          : /outgoing funds|uang keluar/i;
      await page.getByRole("button", { name }).click();
      const monthly = await admin.get<DonationAdminOverview>(adminDonationApi, {
        period,
        ledger,
      });
      const daily = await admin.get<DonationAdminOverview>(adminDonationApi, {
        period,
        day,
        ledger,
      });
      const monthCount =
        ledger === "IN"
          ? monthly.totals.periodInCount
          : monthly.totals.periodOutCount;
      const monthAmount =
        ledger === "IN" ? monthly.totals.periodIn : monthly.totals.periodOut;
      expect(monthly.pagination.total).toBe(monthCount);
      expect(
        monthCount,
        "Seed both incoming and outgoing finance transactions in the test month",
      ).toBeGreaterThan(0);
      expect(daily.pagination.total).toBeLessThanOrEqual(monthCount);
      expect(daily.totals.balance).toBe(all.donationBalance);
      const rows = ledger === "IN" ? daily.inRows : daily.outRows;
      expect(
        rows.reduce((sum, row) => sum + row.amount, 0),
      ).toBeLessThanOrEqual(monthAmount);
      await page.getByRole("button", { name: /per day|per hari/i }).click();
      await page.getByLabel(/select date|pilih tanggal/i).fill(day);
      expect(
        rows.length,
        "Seed both transaction directions on E2E_DONATION_DAY",
      ).toBeGreaterThan(0);
      const first =
        ledger === "IN" ? daily.inRows[0].donorName : daily.outRows[0].title;
      await expect(
        page.getByText(first).filter({ visible: true }).first(),
      ).toBeVisible();
      if (daily.pagination.totalPages > 1) {
        const following = await admin.get<DonationAdminOverview>(
          adminDonationApi,
          { period, day, ledger, page: 2 },
        );
        const nextRows = ledger === "IN" ? following.inRows : following.outRows;
        const ids = new Set(rows.map((row) => row.id));
        expect(nextRows.length).toBeGreaterThan(0);
        expect(nextRows.every((row) => !ids.has(row.id))).toBe(true);
        const pagination = page.getByRole("navigation", { name });
        const nextPage = page.waitForResponse((response) => {
          const address = new URL(response.url());
          return (
            address.pathname === adminDonationApi &&
            address.searchParams.get("page") === "2" &&
            address.searchParams.get("day") === day &&
            address.searchParams.get("ledger") === ledger
          );
        });
        await pagination
          .getByRole("button", { name: "Next", exact: true })
          .click();
        const shown = await readData<DonationAdminOverview>(await nextPage);
        expect(shown.pagination.page).toBe(2);
        const second =
          ledger === "IN"
            ? following.inRows[0].donorName
            : following.outRows[0].title;
        await expect(
          page.getByText(second).filter({ visible: true }).first(),
        ).toBeVisible();
      }
      await page.getByRole("button", { name: /whole month|sebulan/i }).click();
    }
  });
});
