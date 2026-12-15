import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClientKnownRequestError } from "@prisma/client/runtime/client";
import { loadSource } from "./helpers/payment-test-loader.mjs";

const apiResponse = loadSource("src/lib/api-response.ts", {
  "next/server": { NextResponse: Response },
});
const enums = loadSource("src/generated/prisma/enums.ts");
const urlSafety = loadSource("src/lib/url-safety.ts");

function loadPost(route, prisma, dependencies, globals) {
  return loadSource(
    "src/app/api/" + route + "/route.ts",
    {
      "@/lib/prisma": { __esModule: true, default: prisma },
      "@/lib/api-response": apiResponse,
      "@/generated/prisma/enums": enums,
      "@/lib/url-safety": urlSafety,
      ...dependencies,
    },
    globals,
  ).POST;
}

function postRequest(path, payload) {
  return new Request("http://localhost/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

const resident = {
  email: "qa-resident@example.test",
  password: "synthetic-fixture-password",
  role: enums.Role.WARGA,
  fullName: "QA Resident",
  phone: "081234567890",
  nik: "9200000000000001",
  kkNumber: "9100000000000001",
};

function registrationHandler(t, { existingUser = null, duplicateField }) {
  const createUser = t.mock.fn(async () => {
    throw new PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "test",
      meta: { modelName: "CitizenProfile", target: [duplicateField] },
    });
  });
  const createVerificationToken = t.mock.fn();
  const broadcastNotification = t.mock.fn();
  const sendMail = t.mock.fn();
  const register = loadPost(
    "auth/register",
    {
      user: { findUnique: async () => existingUser, create: createUser },
      verificationToken: { create: createVerificationToken },
    },
    {
      "@/generated/prisma/client": {
        Prisma: { PrismaClientKnownRequestError },
      },
      "@/lib/rate-limit": {
        RATE_LIMITS: { register: {} },
        getClientIp: () => "127.0.0.1",
        rateLimit: async () => null,
      },
      "@/lib/notifications": { broadcastNotification },
      bcryptjs: { hash: async () => "test-hash" },
      nodemailer: { createTransport: () => ({ sendMail }) },
    },
    { console: { error: t.mock.fn() } },
  );
  return {
    register: () => register(postRequest("auth/register", resident)),
    createUser,
    createVerificationToken,
    broadcastNotification,
    sendMail,
  };
}

test("AUTH-05 duplicate email stops registration before a database write", async (t) => {
  const { register, createUser } = registrationHandler(t, {
    existingUser: { id: "existing-resident" },
  });
  const response = await register();

  assert.equal(response.status, 400);
  assert.equal(createUser.mock.callCount(), 0);
});

for (const [label, field] of [
  ["NIK", "nik"],
  ["KK", "kkNumber"],
]) {
  test(
    "AUTH-05 duplicate " +
      label +
      " returns a client error and sends no verification",
    async (t) => {
      const registration = registrationHandler(t, { duplicateField: field });
      const response = await registration.register();

      assert.equal(registration.createUser.mock.callCount(), 1);
      assert.equal(registration.createVerificationToken.mock.callCount(), 0);
      assert.equal(registration.broadcastNotification.mock.callCount(), 0);
      assert.equal(registration.sendMail.mock.callCount(), 0);
      assert.ok(
        response.status === 400 || response.status === 409,
        "Expected 400 or 409 for duplicate " +
          label +
          ", received " +
          response.status,
      );
    },
  );
}

const validProject = {
  title: "QA park renovation",
  description: "A synthetic project for validation tests.",
  budgetTarget: 100000,
};

function projectHandler(t) {
  const create = t.mock.fn(async ({ data }) => ({ id: "project-1", ...data }));
  const publish = loadPost(
    "projects",
    { project: { create } },
    {
      "@/lib/auth": {
        getAuthUser: async () => ({
          userId: "developer-1",
          role: enums.Role.DEVELOPER,
        }),
      },
      "@/lib/project-address": loadSource("src/lib/project-address.ts"),
      "@/lib/cache": { invalidate: async () => {} },
      "@/lib/notifications": { broadcastNotification: async () => {} },
    },
  );
  return {
    create,
    publish: (payload) => publish(postRequest("projects", payload)),
  };
}

test("PRJ-02 a valid project without an optional date reaches persistence", async (t) => {
  const { create, publish } = projectHandler(t);
  const response = await publish(validProject);

  assert.equal(response.status, 201);
  assert.equal(create.mock.callCount(), 1);
});

test("PRJ-02 an invalid start date is rejected before project creation", async (t) => {
  const { create, publish } = projectHandler(t);
  const response = await publish({ ...validProject, startDate: "not-a-date" });

  assert.deepEqual(
    { status: response.status, writes: create.mock.callCount() },
    { status: 400, writes: 0 },
  );
});

test("SYS-05 retrying a publication after losing its response creates one article", async (t) => {
  const create = t.mock.fn(async ({ data }) => ({
    id: "news-" + create.mock.callCount(),
    ...data,
  }));
  const publish = loadPost(
    "news",
    { news: { create } },
    {
      "@/lib/auth": {
        getAuthUser: async () => ({
          userId: "agency-1",
          role: enums.Role.AGENCY,
        }),
      },
      "@/lib/cache": { invalidate: async () => {} },
      "@/lib/notifications": { broadcastNotification: async () => {} },
    },
  );
  const article = {
    title: "QA announcement",
    content: "A single publication.",
  };
  const first = await publish(postRequest("news", article));
  assert.equal(first.status, 201);
  assert.equal(create.mock.callCount(), 1);

  const retry = await publish(postRequest("news", article));

  assert.ok(retry.status < 500, "Retry should produce a usable response");
  assert.equal(create.mock.callCount(), 1, "Retry wrote a second article");
});
