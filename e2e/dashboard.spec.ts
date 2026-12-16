import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type {
  AdminDashboardMetrics,
  AdminDashboardProject,
} from "../src/lib/admin-dashboard/admin-dashboard-types";
import type { AdminUser } from "../src/lib/admin-users/admin-users-types";
import { adminTest, commentsApi, projectComments } from "./admin-fixtures";
import {
  auth,
  env,
  readData,
  requireEnv,
  requireMutationOptIn,
  url,
} from "./support";

const dashboard = "/admin/dashboard";
const metricsApi = "/api/agency/dashboard";
const projectsApi = "/api/projects";
const priorityApi = `${projectsApi}/priority`;
const statuses = {
  USULAN: "Planning",
  DISETUJUI: "Planning",
  BERJALAN: "Under Construction",
  SELESAI: "Completed",
} as const;

const samples = [
  ["POSITIF", "Bagus dan bermanfaat"],
  ["NEGATIF", "Jalannya rusak dan berbahaya"],
  ["NETRAL", "Proyek ini berada di blok C"],
] as const;

function priorityRows(page: Page) {
  return page
    .getByRole("table")
    .getByRole("row")
    .filter({
      has: page.getByRole("cell", { name: "Priority project", exact: false }),
    });
}

function priorityProjects(request: APIRequestContext, token: string) {
  return request
    .get(url(priorityApi), { headers: auth(token) })
    .then(readData<AdminDashboardProject[]>);
}

function sentimentPanel(page: Page) {
  return page
    .getByRole("heading", { name: "Project Sentiment Distribution" })
    .locator("../..");
}

function metric(page: Page, name: string) {
  return page.getByText(name, { exact: true }).locator("..");
}

adminTest(
  "ADM-04 P2 - cards, status distribution and priority order agree with dashboard sources",
  async ({ browserSession, request }, testInfo) => {
    const { token, newPage } = await browserSession("admin");
    const headers = auth(token);
    const [metrics, projects, priority, usersResponse, moderatedComments] =
      await Promise.all([
        request
          .get(url(metricsApi), { headers })
          .then(readData<AdminDashboardMetrics>),
        request
          .get(url(projectsApi), { headers })
          .then(readData<AdminDashboardProject[]>),
        priorityProjects(request, token),
        request.get(url("/api/admin/users"), { headers }),
        request
          .get(url(`${commentsApi}/admin`), { headers })
          .then(readData<{ project: { id: string } | null }[]>),
      ]);
    expect(usersResponse.status()).toBe(200);
    const { users } = (await usersResponse.json()) as { users: AdminUser[] };
    expect(metrics.totalWargaAktif).toBe(
      users.filter((user) => user.citizenProfile?.isVerified).length,
    );
    expect(metrics.totalProyek).toBe(projects.length);
    const page = await newPage();
    await page.goto(url(dashboard));
    await expect(
      page.getByRole("heading", { name: "Admin Dashboard" }),
    ).toBeVisible();

    // The current “Total Comments” card is sourced from participation (votes).
    const participation =
      metrics.totalPartisipasi ||
      priority.reduce((sum, row) => sum + (row.totalVotes ?? 0), 0);
    const projectIds = new Set(projects.map(({ id }) => id));
    const commentCount = moderatedComments.filter(
      ({ project }) => project && projectIds.has(project.id),
    ).length;
    testInfo.annotations.push({
      type: "Data scope",
      description: `Total Comments shows ${participation} votes. The same project list has ${commentCount} visible comments.`,
    });
    for (const [name, value] of [
      ["Total Projects", projects.length],
      ["Total Residents", metrics.totalWargaAktif],
      ["Total Comments", participation],
    ] as const) {
      await expect(
        metric(page, name).getByText(String(value), { exact: true }),
      ).toBeVisible();
    }

    const chart = page
      .getByRole("heading", { name: "Project Status", exact: true })
      .locator("../..");
    const counts = new Map<string, number>();
    for (const project of projects) {
      const label =
        statuses[project.status as keyof typeof statuses] ?? "Planning";
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    if (counts.size === 0) {
      await expect(
        chart.getByText("No project data available", { exact: true }),
      ).toBeVisible();
    }
    for (const [label, count] of counts) {
      const entry = chart.getByText(label, { exact: true }).locator("../..");
      await expect(
        entry.getByText(String(count), { exact: true }),
      ).toBeVisible();
      await expect(
        entry.getByText(`${Math.round((count * 100) / projects.length)}%`, {
          exact: true,
        }),
      ).toBeVisible();
    }

    const rows = priorityRows(page);
    for (const mode of ["viral", "sentiment"] as const) {
      await page
        .getByRole("combobox")
        .filter({ has: page.getByRole("option", { name: "Most Viral" }) })
        .selectOption(mode);
      const expected = [...priority]
        .sort((a, b) =>
          mode === "viral"
            ? (b.totalVotes ?? 0) - (a.totalVotes ?? 0)
            : (b.sentimentAnalytics?.distribution?.positive ?? 0) -
                (a.sentimentAnalytics?.distribution?.positive ?? 0) ||
              (b.sentimentAnalytics?.averageScore ?? 0) -
                (a.sentimentAnalytics?.averageScore ?? 0),
        )
        .slice(0, 10);
      await expect(rows).toHaveCount(expected.length);
      for (const [index, project] of expected.entries()) {
        await expect(
          rows.nth(index).getByText(project.title, { exact: true }),
        ).toBeVisible();
      }
    }
    if (priority.length === 0) {
      await expect(
        sentimentPanel(page).getByText("No sentiment data available", {
          exact: true,
        }),
      ).toBeVisible();
    }
  },
);

adminTest(
  "ADM-05 P2 - sentiment persists with AI responses and local fallback",
  async ({ browserSession, browserName, request, createProjectComment }) => {
    requireMutationOptIn();
    adminTest.skip(
      browserName !== "chromium",
      "The sentiment project is a shared fixture.",
    );
    requireEnv("E2E_SENTIMENT_PROJECT_ID", "E2E_AI_SANDBOX_URL");
    const simulator = new URL("/health", env("E2E_AI_SANDBOX_URL"));
    if (simulator.protocol !== "http:" || simulator.hostname !== "127.0.0.1") {
      throw new Error("Use the local sentiment simulator for ADM-05.");
    }
    const health = await request.get(simulator.toString());
    expect(health.status()).toBe(200);
    expect(await health.json()).toEqual({ service: "livon-e2e-sentiment" });
    const projectId = env("E2E_SENTIMENT_PROJECT_ID")!;
    const admin = await browserSession("admin");
    const before = (await priorityProjects(request, admin.token)).find(
      ({ id }) => id === projectId,
    );
    expect(Boolean(before), "Use an active project in the priority feed").toBe(
      true,
    );
    const created: string[] = [];
    for (const [mode, minimum, maximum] of [
      ["ai", 0.437, 0.437],
      ["unavailable", 0.5, 0.95],
    ] as const) {
      for (const [label, phrase] of samples) {
        const comment = await createProjectComment(
          projectId,
          `e2e-${mode} ${phrase} ${randomUUID()}`,
        );
        expect(comment.sentimentLabel).toBe(label);
        expect(comment.sentimentScore).toBeGreaterThanOrEqual(minimum);
        expect(comment.sentimentScore).toBeLessThanOrEqual(maximum);
        created.push(comment.id);
      }
    }
    const comments = await projectComments(request, projectId);
    expect(comments.filter(({ id }) => created.includes(id))).toHaveLength(6);
    const distribution = before?.sentimentAnalytics?.distribution;
    const expected = {
      positive: (distribution?.positive ?? 0) + 2,
      negative: (distribution?.negative ?? 0) + 2,
      neutral: (distribution?.neutral ?? 0) + 2,
    };
    await expect
      .poll(
        async () =>
          (await priorityProjects(request, admin.token)).find(
            ({ id }) => id === projectId,
          )?.sentimentAnalytics?.distribution,
      )
      .toEqual(expected);
    const after = (await priorityProjects(request, admin.token)).find(
      ({ id }) => id === projectId,
    )!;
    const page = await admin.newPage();
    // Isolate the project in the chart while keeping its real aggregation result.
    await page.route(url(priorityApi), (route) =>
      route.fulfill({
        json: {
          success: true,
          message: "Fixture project priority",
          data: [after],
        },
      }),
    );
    await page.goto(url(dashboard));
    await expect(
      priorityRows(page).getByText(after.title, { exact: true }),
    ).toBeVisible();
    const chart = sentimentPanel(page);
    await expect(
      chart.getByText(
        after.title.length > 12
          ? after.title.slice(0, 12) + "..."
          : after.title,
        { exact: true },
      ),
    ).toBeVisible();
    for (const label of ["Positive", "Neutral", "Negative"]) {
      await expect(chart.getByText(label, { exact: true })).toBeVisible();
    }
    await chart.locator(".recharts-bar-rectangle").first().hover();
    for (const [label, count] of Object.entries(expected)) {
      const value = chart
        .locator(".recharts-tooltip-item")
        .filter({
          hasText: new RegExp(label, "i"),
        })
        .locator(".recharts-tooltip-item-value");
      await expect(value).toHaveText(String(count));
    }
  },
);
