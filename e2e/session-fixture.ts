import {
  request,
  test as base,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { englishLocalStorage, env, url } from "./support";

const accountPrefixes = {
  resident: ["E2E_RESIDENT"],
  admin: ["E2E_ADMIN", "E2E_DEVELOPER"],
  newsAdmin: ["E2E_NEWS_ADMIN", "E2E_ADMIN", "E2E_DEVELOPER"],
  projectAdmin: ["E2E_PROJECT_ADMIN", "E2E_DEVELOPER"],
  residentB: ["E2E_RESIDENT_B"],
  residentEmpty: ["E2E_RESIDENT_EMPTY"],
} as const;

const accountRoles = {
  resident: ["WARGA"],
  admin: ["AGENCY", "DEVELOPER"],
  newsAdmin: ["AGENCY", "DEVELOPER"],
  projectAdmin: ["DEVELOPER"],
  residentB: ["WARGA"],
  residentEmpty: ["WARGA"],
} satisfies Record<Account, string[]>;

type Account = keyof typeof accountPrefixes;
type Credentials = { email: string; password: string };
type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;
type StoredSession = {
  token: string;
  role: string;
  storageState: StorageState;
};
type BrowserSession = { token: string; newPage: () => Promise<Page> };

export function requireAccount(account: Account): Credentials {
  const prefixes = accountPrefixes[account];
  for (const prefix of prefixes) {
    const email = env(`${prefix}_EMAIL`);
    const password = env(`${prefix}_PASSWORD`);
    if (email && password) return { email, password };
  }

  base.skip(
    true,
    `Configure one account for ${account}: ${prefixes
      .map((prefix) => `${prefix}_EMAIL and ${prefix}_PASSWORD`)
      .join(" or ")}.`,
  );
  throw new Error(`Missing credentials for ${account}.`);
}

async function createSession(credentials: Credentials) {
  const api = await request.newContext();
  try {
    const response = await api.post(url("/api/auth/login"), {
      data: credentials,
    });
    if (!response.ok()) {
      throw new Error(`E2E login failed (HTTP ${response.status()}).`);
    }
    const { data } = (await response.json()) as {
      data?: { token?: string; user?: { role?: string } };
    };
    const token = data?.token;
    const role = data?.user?.role;
    if (!token || !role) {
      throw new Error("E2E login did not return a token and role.");
    }

    const storageState = await api.storageState();
    storageState.origins.push({
      origin: englishLocalStorage.origin,
      localStorage: [
        ...englishLocalStorage.localStorage,
        { name: "livon-token", value: token },
      ],
    });
    return { token, role, storageState };
  } finally {
    await api.dispose();
  }
}

export const test = base.extend<
  {
    session: (account: Account) => Promise<StoredSession>;
    browserSession: (account: Account) => Promise<BrowserSession>;
  },
  { sessionCache: Map<string, Promise<StoredSession>> }
>({
  sessionCache: [
    async ({}, provide) => {
      await provide(new Map());
    },
    { scope: "worker" },
  ],
  session: async ({ sessionCache }, provide) => {
    await provide(async (account) => {
      const credentials = requireAccount(account);
      const key = JSON.stringify([credentials.email, credentials.password]);
      let pending = sessionCache.get(key);
      if (!pending) {
        pending = createSession(credentials);
        sessionCache.set(key, pending);
      }

      const session = await pending;
      if (!accountRoles[account].includes(session.role)) {
        throw new Error(
          `Account ${account} has unexpected role ${session.role}.`,
        );
      }
      return session;
    });
  },
  browserSession: async ({ browser, session }, provide) => {
    const contexts: BrowserContext[] = [];
    try {
      await provide(async (account) => {
        const { token, storageState } = await session(account);
        return {
          token,
          async newPage() {
            const context = await browser.newContext({ storageState });
            contexts.push(context);
            return context.newPage();
          },
        };
      });
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  },
});
