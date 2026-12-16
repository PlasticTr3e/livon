import { expect, type APIRequestContext } from "@playwright/test";
import { test } from "./session-fixture";
import { auth, readData, url } from "./support";

export const commentsApi = "/api/comments";

export type ProjectComment = {
  id: string;
  text: string;
  sentimentLabel: "POSITIF" | "NEGATIF" | "NETRAL";
  sentimentScore: number;
};

export function projectComments(request: APIRequestContext, projectId: string) {
  return request
    .get(url(commentsApi), { params: { projectId } })
    .then(readData<ProjectComment[]>);
}

export const adminTest = test.extend<{
  createProjectComment: (
    projectId: string,
    text: string,
  ) => Promise<ProjectComment>;
}>({
  createProjectComment: async ({ request, session }, provide) => {
    const ids: string[] = [];
    try {
      await provide(async (projectId, text) => {
        const result = await request.post(url(commentsApi), {
          headers: auth((await session("resident")).token),
          data: { projectId, text },
        });
        const comment = await readData<ProjectComment>(result, 201);
        ids.push(comment.id);
        return comment;
      });
    } finally {
      if (ids.length > 0) {
        const headers = auth((await session("admin")).token);
        for (const id of ids) {
          const result = await request.delete(url(`${commentsApi}/${id}`), {
            headers,
          });
          expect(
            [200, 404],
            "Clean up the project comment created by this scenario",
          ).toContain(result.status());
        }
      }
    }
  },
});
