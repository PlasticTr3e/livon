import { expect, type APIRequestContext } from "@playwright/test";
import { test, requireAccount } from "./session-fixture";
import {
  auth,
  env,
  requireEnv,
  requireMutationOptIn,
  responseData,
  url,
} from "./support";

async function projectDetail(request: APIRequestContext, id: string) {
  return request.get(url(`/api/projects/${encodeURIComponent(id)}`));
}

function newProject() {
  const qa = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  return {
    title: `QA Project ${qa}`,
    description: `QA project scenario ${qa} description`,
    budgetTarget: 1_250_000,
    categoryId: Number(env("E2E_PROJECT_CATEGORY_ID")),
    latitude: Number(env("E2E_PROJECT_LATITUDE") ?? "-6.9412"),
    longitude: Number(env("E2E_PROJECT_LONGITUDE") ?? "107.7768"),
    address: `QA Location ${qa}`,
    imageUrls: [env("E2E_PROJECT_IMAGE_URL")],
    documentUrls: [env("E2E_PROJECT_DOCUMENT_URL")],
    estimatedDurationDays: 90,
    startDate: "2026-12-01T00:00:00.000Z",
  };
}

test.describe("Projects and map", () => {
  test("PRJ-01 P1 - project is available in admin list, map, and resident detail", async ({
    request,
    browserSession,
  }) => {
    requireMutationOptIn();
    requireEnv(
      "E2E_PROJECT_CATEGORY_ID",
      "E2E_PROJECT_IMAGE_URL",
      "E2E_PROJECT_DOCUMENT_URL",
    );
    const residentSession = await browserSession("resident");
    const { token, newPage } = await browserSession("projectAdmin");
    const page = await newPage();
    const payload = newProject();
    const created = await request.post(url("/api/projects"), {
      headers: auth(token),
      data: payload,
    });
    expect(created.status()).toBe(201);
    const project = responseData<{ id: string; title: string }>(
      await created.json(),
    );

    try {
      const listing = await request.get(url("/api/projects"));
      expect(
        responseData<Array<{ id: string }>>(await listing.json()),
      ).toContainEqual(expect.objectContaining({ id: project.id }));
      const detailResponse = await projectDetail(request, project.id);
      const detail = responseData<{
        title: string;
        description: string;
        budgetTarget: number;
        startDate?: string;
        latitude: number;
        longitude: number;
      }>(await detailResponse.json());
      expect(detail).toMatchObject({
        title: payload.title,
        description: payload.description,
        budgetTarget: payload.budgetTarget,
        latitude: payload.latitude,
        longitude: payload.longitude,
      });
      expect(detail.startDate).toBeTruthy();

      await page.goto(url("/admin/projects"));
      await expect(
        page.getByRole("row").filter({ hasText: payload.title }),
      ).toBeVisible();

      const resident = await residentSession.newPage();
      await resident.goto(url("/map"));
      await resident.getByPlaceholder("Search here...").fill(payload.title);
      await resident.getByText(payload.title, { exact: true }).click();
      await resident.getByRole("button", { name: "View Details" }).click();
      await expect(
        resident.getByRole("heading", { name: payload.title }),
      ).toBeVisible();
      await expect(
        resident.getByText(payload.description, { exact: true }),
      ).toBeVisible();
    } finally {
      await request.delete(url(`/api/projects/${project.id}`), {
        headers: auth(token),
      });
    }
  });

  test("PRJ-02 P1 - empty, negative budget, invalid date, and unknown category are rejected", async ({
    request,
    session,
  }) => {
    requireMutationOptIn();
    requireEnv(
      "E2E_PROJECT_CATEGORY_ID",
      "E2E_PROJECT_IMAGE_URL",
      "E2E_PROJECT_DOCUMENT_URL",
    );
    const { token } = await session("projectAdmin");
    const valid = newProject();
    const cases = [
      {},
      { ...valid, budgetTarget: -1 },
      { ...newProject(), startDate: "not-a-date" },
      { ...newProject(), categoryId: 2_147_483_647 },
    ];

    for (const data of cases) {
      const response = await request.post(url("/api/projects"), {
        headers: auth(token),
        data,
      });
      const body = await response.json();
      if (response.ok() && body.data?.id) {
        await request.delete(url(`/api/projects/${body.data.id}`), {
          headers: auth(token),
        });
      }
      expect(response.ok()).toBe(false);
      expect(body.success).toBe(false);
    }
  });

  test("PRJ-03 P1 - new category appears in the API and project form", async ({
    request,
    browserSession,
  }) => {
    requireMutationOptIn();
    const { token, newPage } = await browserSession("projectAdmin");
    const page = await newPage();
    const name = `QA Category ${Date.now()}`;
    const created = await request.post(url("/api/projects/categories"), {
      headers: auth(token),
      data: { name },
    });
    expect(created.status()).toBe(201);

    const categories = await request.get(url("/api/projects/categories"));
    expect(
      responseData<Array<{ name: string }>>(await categories.json()),
    ).toContainEqual(expect.objectContaining({ name }));
    await page.goto(url("/admin/projects/create"));
    await expect(
      page.locator("select").getByRole("option", { name, exact: true }),
    ).toBeAttached();
  });

  test("PRJ-04 P1 - project edits persist after refresh", async ({
    request,
    browserName,
    browserSession,
  }) => {
    test.skip(browserName !== "chromium", "Uses a shared editable fixture.");
    requireMutationOptIn();
    requireEnv("E2E_PROJECT_EDIT_ID");
    const { token, newPage } = await browserSession("projectAdmin");
    const page = await newPage();
    const id = env("E2E_PROJECT_EDIT_ID")!;
    const update = {
      description: `QA updated description ${Date.now()}`,
      budgetTarget: 5_678_900,
      status: "BERJALAN",
    };
    const result = await request.patch(url(`/api/projects/${id}`), {
      headers: auth(token),
      data: update,
    });
    expect(result.ok()).toBeTruthy();

    await page.goto(url(`/project/${id}`));
    await expect(
      page.getByText(update.description, { exact: true }),
    ).toBeVisible();
    await page.reload();
    const detail = responseData<{
      description: string;
      budgetTarget: number;
      status: string;
    }>(await (await projectDetail(request, id)).json());
    expect(detail).toMatchObject(update);
  });

  test("PRJ-05 P1 - deleted project disappears and its old detail is unavailable", async ({
    request,
    browserName,
    browserSession,
  }) => {
    test.skip(browserName !== "chromium", "Deletes its dedicated fixture.");
    requireMutationOptIn();
    requireEnv("E2E_PROJECT_DELETE_ID", "E2E_PROJECT_DELETE_TITLE");
    const user = await browserSession("projectAdmin");
    const page = await user.newPage();
    const id = env("E2E_PROJECT_DELETE_ID")!;
    const row = page
      .getByRole("row")
      .filter({ hasText: env("E2E_PROJECT_DELETE_TITLE")! });
    await page.goto(url("/admin/projects"));
    await expect(row).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await row.getByRole("button").last().click();
    await expect(row).toHaveCount(0);
    expect((await projectDetail(request, id)).status()).toBe(404);
    expect((await projectDetail(request, id)).status()).toBe(404);
    await page.goto(url(`/project/${id}`));
    await expect(page.getByText("Proyek tidak ditemukan")).toBeVisible();
  });

  test("PRJ-06 P2 - search, status filters, empty state, and reset work", async ({
    browserSession,
  }) => {
    requireEnv(
      "E2E_PROJECT_PLANNING_TITLE",
      "E2E_PROJECT_ACTIVE_TITLE",
      "E2E_PROJECT_COMPLETED_TITLE",
    );
    const user = await browserSession("projectAdmin");
    const page = await user.newPage();
    await page.goto(url("/admin/projects"));
    const search = page.getByPlaceholder("Search projects...");
    const row = (key: string) =>
      page.getByRole("row").filter({ hasText: env(key)! });
    const planning = row("E2E_PROJECT_PLANNING_TITLE");
    const active = row("E2E_PROJECT_ACTIVE_TITLE");
    const completed = row("E2E_PROJECT_COMPLETED_TITLE");
    await expect(planning).toBeVisible();
    await expect(active).toBeVisible();
    await expect(completed).toBeVisible();

    await search.fill(env("E2E_PROJECT_PLANNING_TITLE")!);
    await expect(active).toHaveCount(0);
    const filter = page.locator("select").last();
    await search.clear();
    for (const [status, shown, hidden] of [
      ["USULAN", planning, [active, completed]],
      ["BERJALAN", active, [planning, completed]],
      ["SELESAI", completed, [planning, active]],
    ] as const) {
      await filter.selectOption(status);
      await expect(shown).toBeVisible();
      for (const item of hidden) await expect(item).toHaveCount(0);
    }
    await search.fill(`missing-qa-${Date.now()}`);
    await expect(page.getByText("No projects found.")).toBeVisible();
    await search.clear();
    await filter.selectOption("All");
    await expect(planning).toBeVisible();
    await expect(active).toBeVisible();
    await expect(completed).toBeVisible();
  });

  test("PRJ-07 P2 - map marker opens the matching project detail and location", async ({
    request,
    browserSession,
  }) => {
    requireEnv(
      "E2E_PROJECT_MAP_ID",
      "E2E_PROJECT_MAP_TITLE",
      "E2E_PROJECT_MAP_LATITUDE",
      "E2E_PROJECT_MAP_LONGITUDE",
    );
    const user = await browserSession("resident");
    const page = await user.newPage();
    const id = env("E2E_PROJECT_MAP_ID")!;
    const title = env("E2E_PROJECT_MAP_TITLE")!;
    const detail = responseData<{
      title: string;
      address: string;
      latitude: number;
      longitude: number;
    }>(await (await projectDetail(request, id)).json());
    expect(detail.title).toBe(title);
    expect(Number(detail.latitude)).toBe(
      Number(env("E2E_PROJECT_MAP_LATITUDE")),
    );
    expect(Number(detail.longitude)).toBe(
      Number(env("E2E_PROJECT_MAP_LONGITUDE")),
    );

    await page.goto(url("/map"));
    await page.getByPlaceholder("Search here...").fill(title);
    const marker = page.locator(".leaflet-marker-icon");
    await expect(marker).toHaveCount(1);
    await marker.click({ force: true });
    await expect(page.getByText(title, { exact: true }).last()).toBeVisible();
    await expect(
      page.getByText(detail.address, { exact: true }).last(),
    ).toBeVisible();
    await page.getByRole("button", { name: "View Details" }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  });

  test("PRJ-08 P2 - gallery cap and supported document upload are enforced", async ({
    request,
    browserName,
    browserSession,
  }) => {
    test.skip(browserName !== "chromium", "Uploads media to a shared fixture.");
    requireMutationOptIn();
    requireEnv("E2E_PROJECT_MEDIA_ID");
    const { token, newPage } = await browserSession("projectAdmin");
    const page = await newPage();
    const id = env("E2E_PROJECT_MEDIA_ID")!;
    const initial = responseData<{
      imageUrls: string[];
      documentUrl: string[];
    }>(await (await projectDetail(request, id)).json());
    expect(initial.imageUrls).toHaveLength(0);

    try {
      await page.goto(url(`/admin/projects/${id}?mode=edit`));
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lckAAAAASUVORK5CYII=",
        "base64",
      );
      const photos = page.locator("#photo-upload");
      await photos.setInputFiles(
        [1, 2, 3].map((n) => ({
          name: `qa-${n}.png`,
          mimeType: "image/png",
          buffer: png,
        })),
      );
      await expect(page.getByText("3 / 3 Photos")).toBeVisible();
      await photos.setInputFiles({
        name: "extra.png",
        mimeType: "image/png",
        buffer: png,
      });
      await expect(page.getByText("Maximum 3 photos allowed.")).toBeVisible();

      const documents = page.locator("#doc-upload");
      const badUpload = page.waitForResponse(
        (r) => r.url().includes("/api/upload") && r.status() === 400,
      );
      await documents.setInputFiles({
        name: "unsupported.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("invalid"),
      });
      await badUpload;
      await expect(page.getByText("Unsupported file type.")).toBeVisible();

      const goodUpload = page.waitForResponse(
        (r) => r.url().includes("/api/upload") && r.status() === 200,
      );
      await documents.setInputFiles({
        name: "support.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF"),
      });
      const uploaded = responseData<{ url: string }>(
        await (await goodUpload).json(),
      );
      await page.getByRole("button", { name: "Save Changes" }).click();
      const detail = responseData<{
        imageUrls: string[];
        documentUrl: string[];
      }>(await (await projectDetail(request, id)).json());
      expect(detail.imageUrls).toHaveLength(3);
      expect(detail.documentUrl).toContain(uploaded.url);
      expect((await request.get(uploaded.url)).ok()).toBeTruthy();
    } finally {
      const restored = await request.patch(url(`/api/projects/${id}`), {
        headers: auth(token),
        data: {
          imageUrls: initial.imageUrls,
          documentUrl: initial.documentUrl,
        },
      });
      expect(restored.ok()).toBeTruthy();
    }
  });

  test("PRJ-09 P1 - resident comment is visible to B and repeated votes do not duplicate", async ({
    request,
    session,
  }) => {
    requireMutationOptIn();
    requireEnv("E2E_PROJECT_FEEDBACK_ID");
    const residentB = requireAccount("residentB");
    test.skip(
      residentB.email === requireAccount("resident").email,
      "PRJ-09 requires two distinct resident accounts.",
    );
    const { token: a } = await session("resident");
    const { token: b } = await session("residentB");
    const projectId = env("E2E_PROJECT_FEEDBACK_ID")!;
    const text = `QA feedback ${Date.now()}`;
    expect(
      (
        await request.post(url("/api/comments"), {
          headers: auth(a),
          data: { projectId, text },
        })
      ).status(),
    ).toBe(201);

    const vote = async (type: "UPVOTE" | "DOWNVOTE") =>
      request.post(url("/api/votes"), {
        headers: auth(a),
        data: { projectId, type },
      });
    expect((await (await vote("UPVOTE")).json()).action).toBe("CREATED");
    expect((await (await vote("DOWNVOTE")).json()).action).toBe("UPDATED");

    const comments = responseData<Array<{ text: string }>>(
      await (
        await request.get(url(`/api/comments?projectId=${projectId}`), {
          headers: auth(b),
        })
      ).json(),
    );
    expect(comments.some((comment) => comment.text === text)).toBe(true);
    const detail = responseData<{ _count: { votes: number } }>(
      await (await projectDetail(request, projectId)).json(),
    );
    expect(detail._count.votes).toBe(1);
    expect((await (await vote("DOWNVOTE")).json()).action).toBe("DELETED");
  });
});
