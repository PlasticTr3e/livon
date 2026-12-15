import { randomUUID } from "node:crypto";
import {
  expect,
  type APIResponse,
  type Page,
  type Response,
} from "@playwright/test";
import type {
  CommunityCommentDto,
  CommunityPostDto,
} from "../src/services/community/community-types";
import { requireAccount, test } from "./session-fixture";
import { auth, env, readData, requireMutationOptIn, url } from "./support";

const postsApi = "/api/community/posts";
const feedPath = "/komunitas";
const postApi = (id: string) => `${postsApi}/${id}`;
const commentApi = (id: string) => `/api/community/comments/${id}`;
const detailUrl = (id: string) => url(`${feedPath}?post=${id}`);
const textFor = (label: string) => `E2E ${label} ${randomUUID()}`;

function requireResidents() {
  expect(
    requireAccount("residentB").email === requireAccount("resident").email,
  ).toBe(false);
}

const communityTest = test.extend<{
  trackPost: (response: APIResponse | Response) => Promise<CommunityPostDto>;
  createPost: (data: {
    content?: string;
    threadItems?: { text: string }[];
  }) => Promise<CommunityPostDto>;
}>({
  trackPost: async ({ request, session }, provide) => {
    const created = new Set<string>();
    try {
      await provide(async (response) => {
        const post = await readData<CommunityPostDto>(response, 201);
        created.add(post.id);
        return post;
      });
    } finally {
      if (created.size) {
        const headers = auth((await session("resident")).token);
        for (const id of created) {
          const response = await request.delete(url(postApi(id)), { headers });
          expect(
            [200, 404],
            "Remove the post created by this scenario",
          ).toContain(response.status());
        }
      }
    }
  },
  createPost: async ({ request, session, trackPost }, provide) => {
    await provide(async (data) =>
      trackPost(
        await request.post(url(postsApi), {
          headers: auth((await session("resident")).token),
          data,
        }),
      ),
    );
  },
});

async function composer(page: Page, content?: string) {
  await page.goto(url(feedPath));
  await page.getByRole("button", { name: "Create post", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New post" });
  const text = dialog.getByRole("textbox", { name: "Post content" });
  if (content !== undefined) await text.fill(content);
  return {
    dialog,
    text,
    send: dialog.getByRole("button", { name: "Send", exact: true }),
  };
}

function posted(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.url() === url(postsApi) &&
      response.request().method() === "POST",
  );
}

async function openDiscussion(page: Page, id: string) {
  await page.goto(detailUrl(id));
  await expect(
    page.getByRole("textbox", { name: "Write a comment" }),
  ).toBeVisible();
}

communityTest(
  "COM-01 P1 - a multiline post persists for another resident",
  async ({ browserSession, trackPost }) => {
    requireMutationOptIn();
    requireResidents();
    const [author, viewer] = await Promise.all([
      browserSession("resident"),
      browserSession("residentB"),
    ]);
    const page = await author.newPage();
    const content = `${textFor("neighborhood update")}\nSecond line of the update.`;
    const { send } = await composer(page, content);
    const response = posted(page);
    await send.click();
    const post = await trackPost(await response);
    expect(post.content).toBe(content);
    expect(post.author.role).toBe("resident");
    expect(Number.isNaN(Date.parse(post.createdAt))).toBe(false);

    const otherPage = await viewer.newPage();
    await openDiscussion(otherPage, post.id);
    await otherPage.reload();
    const displayed = otherPage.getByText(post.content, { exact: true });
    await expect(displayed).toBeVisible();
    expect(await displayed.textContent()).toBe(content);
    await expect(
      otherPage.getByText(post.author.name, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      otherPage.getByText(/^(Just now|\d+ minutes? ago)$/i).first(),
    ).toBeVisible();
  },
);

communityTest(
  "COM-02 P1 - uploaded photo loads in the feed and refreshed detail",
  async ({ browserSession, request, trackPost }) => {
    requireMutationOptIn();
    communityTest.skip(
      env("E2E_COMMUNITY_UPLOAD") !== "true",
      "Set E2E_COMMUNITY_UPLOAD=true with a disposable test bucket.",
    );
    const browser = await browserSession("resident");
    const page = await browser.newPage();
    const content = textFor("photo");
    const { dialog, send } = await composer(page, content);
    const photo = await request.get(url("/cctv/traffic-preview.jpg"));
    expect(photo.ok()).toBe(true);
    const original = await photo.body();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "community-test.jpg",
      mimeType: "image/jpeg",
      buffer: original,
    });
    await expect(
      dialog.getByRole("img", { name: "Attachment preview" }),
    ).toBeVisible();
    const response = posted(page);
    await send.click();
    const post = await trackPost(await response);
    expect(post.images).toHaveLength(1);
    const media = await request.get(url(post.images[0]));
    expect(media.status()).toBe(200);
    expect(media.headers()["content-type"]).toMatch(/^image\//);
    expect((await media.body()).equals(original)).toBe(true);
    const expectPhoto = async () => {
      const image = page
        .getByText(content, { exact: true })
        .locator("..")
        .locator("..")
        .getByRole("button", { name: "View photo 1 of 1", exact: true })
        .getByRole("img");
      const expectedSource = new URL(url(post.images[0])).pathname;
      await expect
        .poll(() =>
          image.evaluate((element: HTMLImageElement, source) => {
            if (!element.naturalWidth) return false;
            const address = new URL(element.currentSrc);
            return (
              (address.searchParams.get("url") ?? address.pathname) === source
            );
          }, expectedSource),
        )
        .toBe(true);
    };
    const open = page.getByRole("button", { name: content, exact: true });
    await expect(open).toBeVisible();
    await expectPhoto();
    await open.click();
    await expect(page).toHaveURL(detailUrl(post.id));
    await page.reload();
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    await expectPhoto();
  },
);

communityTest(
  "COM-03 P2 - rejects blank and oversized content and unsupported media",
  async ({ browserSession, request, createPost }) => {
    requireMutationOptIn();
    const { token, newPage } = await browserSession("resident");
    const page = await newPage();
    const { text, send } = await composer(page);
    await expect(send).toBeDisabled();
    await text.fill("   ");
    await expect(send).toBeDisabled();
    const headers = auth(token);
    for (const data of [
      { content: "" },
      { content: "   " },
      { threadItems: [{ text: "a".repeat(5001) }] },
    ]) {
      const response = await request.post(url(postsApi), { headers, data });
      expect(response.status()).toBe(400);
      expect(await response.json()).toMatchObject({
        success: false,
        message: "Validation failed",
        errors: expect.any(Object),
      });
    }
    const valid = await createPost({
      threadItems: [{ text: "a".repeat(5000) }],
    });
    expect(valid.content).toHaveLength(5000);
    const invalid = await request.post(url("/api/upload"), {
      headers,
      multipart: {
        file: {
          name: "invalid.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("Not an image."),
        },
      },
    });
    expect(invalid.status()).toBe(400);
    expect(await invalid.json()).toMatchObject({
      success: false,
      message: expect.stringMatching(/unsupported file type/i),
    });
  },
);

communityTest(
  "COM-04 P1 - two residents have independent reaction state after refresh",
  async ({ request, browserSession, createPost }) => {
    requireMutationOptIn();
    requireResidents();
    const first = await browserSession("resident");
    const second = await browserSession("residentB");
    const post = await createPost({ content: textFor("reactions") });
    const a = await first.newPage();
    const b = await second.newPage();
    await openDiscussion(a, post.id);
    await openDiscussion(b, post.id);
    for (const [page, liked, count] of [
      [a, true, 1],
      [b, true, 2],
      [a, false, 1],
    ] as const) {
      const saved = page.waitForResponse(
        (response) =>
          response.url() === url(`${postApi(post.id)}/like`) &&
          response.request().method() === "POST",
      );
      await page
        .getByRole("button", {
          name: liked ? "Like post" : "Unlike post",
          exact: true,
        })
        .click();
      expect(await readData(await saved)).toMatchObject({
        isLiked: liked,
        likesCount: count,
      });
      await expect(
        page.getByRole("button", {
          name: liked ? "Unlike post" : "Like post",
          exact: true,
        }),
      ).toBeVisible();
    }
    for (const [page, token, isLiked] of [
      [a, first.token, false],
      [b, second.token, true],
    ] as const) {
      await page.reload();
      const detail = await readData<CommunityPostDto>(
        await request.get(url(postApi(post.id)), { headers: auth(token) }),
      );
      expect(detail).toMatchObject({ likesCount: 1, isLiked });
      await expect(
        page.getByRole("button", {
          name: isLiked ? "Unlike post" : "Like post",
          exact: true,
        }),
      ).toContainText("1");
    }
  },
);

communityTest(
  "COM-05 P1 - a reply remains attached to the correct resident comment",
  async ({ browserSession, request, createPost }) => {
    requireMutationOptIn();
    requireResidents();
    const a = await browserSession("resident");
    const b = await browserSession("residentB");
    const post = await createPost({ content: textFor("discussion") });
    const commentPath = `${postApi(post.id)}/comments`;
    const parent = await readData<CommunityCommentDto>(
      await request.post(url(commentPath), {
        headers: auth(a.token),
        data: { content: textFor("parent comment") },
      }),
      201,
    );
    const page = await b.newPage();
    await openDiscussion(page, post.id);
    await page
      .getByRole("button", { name: `Reply ${parent.author.name}`, exact: true })
      .click();
    const content = textFor("nested reply");
    await page.getByRole("textbox", { name: "Write a reply" }).fill(content);
    const saved = page.waitForResponse(
      (response) =>
        response.url() === url(commentPath) &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Send", exact: true }).click();
    const reply = await readData<CommunityCommentDto>(await saved, 201);
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(parent.content, { exact: true })).toBeVisible();
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    const detail = await readData<CommunityPostDto>(
      await request.get(url(postApi(post.id)), { headers: auth(b.token) }),
    );
    expect(detail.comments).toContainEqual(
      expect.objectContaining({
        id: parent.id,
        author: parent.author,
        replies: [
          expect.objectContaining({
            id: reply.id,
            content,
            author: reply.author,
          }),
        ],
      }),
    );
  },
);

communityTest(
  "COM-06 P1 - another resident cannot edit or delete the author's content",
  async ({ request, session, createPost }) => {
    requireMutationOptIn();
    requireResidents();
    const author = auth((await session("resident")).token);
    const other = auth((await session("residentB")).token);
    const post = await createPost({ content: textFor("post ownership") });
    const comment = await readData<CommunityCommentDto>(
      await request.post(url(`${postApi(post.id)}/comments`), {
        headers: author,
        data: { content: textFor("comment ownership") },
      }),
      201,
    );
    for (const path of [postApi(post.id), commentApi(comment.id)]) {
      expect(
        (
          await request.patch(url(path), {
            headers: other,
            data: { content: "Changed" },
          })
        ).status(),
      ).toBe(405);
      const denied = await request.delete(url(path), { headers: other });
      expect(denied.status()).toBe(400);
      expect(await denied.json()).toMatchObject({
        success: false,
        message: expect.stringMatching(/forbidden/i),
      });
    }
    const unchanged = await readData<CommunityPostDto>(
      await request.get(url(postApi(post.id)), { headers: author }),
    );
    expect(unchanged.content).toBe(post.content);
    expect(unchanged.comments).toContainEqual(
      expect.objectContaining({ id: comment.id, content: comment.content }),
    );
    expect(
      (
        await request.delete(url(commentApi(comment.id)), { headers: author })
      ).status(),
    ).toBe(200);
    expect(
      (
        await request.delete(url(postApi(post.id)), { headers: author })
      ).status(),
    ).toBe(200);
    expect(
      (await request.get(url(postApi(post.id)), { headers: author })).status(),
    ).toBe(404);
  },
);

communityTest(
  "COM-07 P2 - searches content and authors, then clears the empty state",
  async ({ browserSession, createPost }) => {
    requireMutationOptIn();
    const post = await createPost({ content: textFor("search keyword") });
    const session = await browserSession("resident");
    const page = await session.newPage();
    await page.goto(url(feedPath));
    const search = page.getByRole("searchbox", {
      name: "Search posts or people",
    });
    const match = page.getByRole("button", { name: post.content, exact: true });
    for (const query of [post.content, post.author.name]) {
      const response = page.waitForResponse((candidate) => {
        const address = new URL(candidate.url());
        return (
          address.pathname === postsApi &&
          address.searchParams.get("search") === query
        );
      });
      await search.fill(query);
      const data = await readData<{ posts: CommunityPostDto[] }>(
        await response,
      );
      expect(data.posts.some(({ id }) => id === post.id)).toBe(true);
      await expect(match).toBeVisible();
    }
    await search.fill(randomUUID());
    await expect(
      page.getByText("No posts match your search.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(search).toHaveValue("");
    await expect(match).toBeVisible();
  },
);

communityTest(
  "COM-08 P1 - markup stays text and retry creates one post after a network failure",
  async ({ browserSession, request, trackPost }) => {
    requireMutationOptIn();
    const { token, newPage } = await browserSession("resident");
    const page = await newPage();
    const marker = textFor("retry");
    const text = `<script type="text/plain">${marker}</script>`;
    const { dialog, send } = await composer(page, text);
    await page.route(url(postsApi), (route) =>
      route.request().method() === "POST"
        ? route.abort("internetdisconnected")
        : route.continue(),
    );
    await send.click();
    await expect(
      page.getByText(/unable to connect.*try again/i).first(),
    ).toBeVisible();
    await expect(
      dialog.getByRole("textbox", { name: "Post content" }),
    ).toHaveValue(text);
    await page.unroute(url(postsApi));
    const response = posted(page);
    await send.click();
    const post = await trackPost(await response);
    await openDiscussion(page, post.id);
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    await expect(
      page.locator("script").filter({ hasText: marker }),
    ).toHaveCount(0);
    const results = await readData<{ posts: CommunityPostDto[] }>(
      await request.get(url(postsApi), {
        headers: auth(token),
        params: { search: marker },
      }),
    );
    expect(results.posts.map(({ id }) => id)).toEqual([post.id]);
  },
);
