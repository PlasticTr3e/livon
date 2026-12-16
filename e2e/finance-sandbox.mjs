// Local Midtrans substitute. Run directly as a server and preload in the test app.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sandboxKey = "livon-e2e-fixture-server";
const fixtureAuth = `Basic ${Buffer.from(sandboxKey + ":").toString("base64")}`;
const gatewayHosts = new Set([
  "app.sandbox.midtrans.com",
  "api.sandbox.midtrans.com",
]);
const states = new Set(["pending", "settlement", "deny", "cancel", "expire"]);

function simulatorOrigin() {
  const target = new URL(process.env.E2E_FINANCE_SANDBOX_URL);
  if (
    target.protocol !== "http:" ||
    target.hostname !== "127.0.0.1" ||
    !target.port
  ) {
    throw new Error("Set E2E_FINANCE_SANDBOX_URL to http://127.0.0.1:<port>.");
  }
  return target;
}

async function jsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function simulatorServer() {
  const orders = new Map();
  return createServer(async (request, response) => {
    function send(status, data) {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(data));
    }

    try {
      const path = new URL(request.url, "http://127.0.0.1").pathname;
      if (request.method === "GET" && path === "/health") {
        return send(200, { service: "livon-e2e-finance" });
      }
      if (request.method === "POST" && path === "/scenario") {
        const { id, status, amount, unknown = false } = await jsonBody(request);
        const existing = orders.get(id);
        if ((!existing && !unknown) || (existing && unknown)) {
          return send(404, { error: "Unexpected simulator order state" });
        }
        if (
          typeof id !== "string" ||
          !/^LIVON-[a-f0-9-]{36}$/.test(id) ||
          !states.has(status) ||
          !Number.isSafeInteger(amount) ||
          amount < 1
        ) {
          return send(400, { error: "Invalid simulated outcome" });
        }
        const gross = amount.toFixed(2);
        if (existing) {
          orders.set(id, {
            ...existing,
            gross_amount: gross,
            transaction_status: status,
          });
        }
        const statusCode =
          status === "settlement"
            ? "200"
            : status === "pending"
              ? "201"
              : "202";
        const signature = createHash("sha512")
          .update(id + statusCode + gross + sandboxKey)
          .digest("hex");
        return send(200, {
          order_id: id,
          status_code: statusCode,
          gross_amount: gross,
          signature_key: signature,
        });
      }
      if (request.headers.authorization !== fixtureAuth) {
        return send(403, { error: "Expected the fixture merchant key" });
      }
      if (request.method === "POST" && path === "/snap/v1/transactions") {
        const { order_id: id, gross_amount: amount } = (await jsonBody(request))
          .transaction_details;
        if (orders.has(id))
          return send(409, { error: "Duplicate gateway order" });
        orders.set(id, {
          order_id: id,
          gross_amount: Number(amount).toFixed(2),
          transaction_status: "pending",
          currency: "IDR",
          payment_type: "bank_transfer",
          transaction_id: `fixture-${id}`,
        });
        return send(201, { token: `fixture-${id}` });
      }
      const match = /^\/v2\/([^/]+)\/status$/.exec(path);
      if (request.method === "GET" && match) {
        const status = orders.get(decodeURIComponent(match[1]));
        return send(status ? 200 : 404, status ?? { status_code: "404" });
      }
      return send(404, { error: "Unknown simulator route" });
    } catch {
      return send(400, { error: "Invalid simulator request" });
    }
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const target = simulatorOrigin();
  simulatorServer().listen(Number(target.port), target.hostname, () => {
    process.stdout.write(
      `Livon finance simulator listening on ${target.origin}\n`,
    );
  });
} else {
  const target = simulatorOrigin();
  if (
    process.env.MIDTRANS_IS_PRODUCTION !== "false" ||
    process.env.MIDTRANS_SERVER_KEY !== sandboxKey ||
    process.env.MIDTRANS_CLIENT_KEY !== "livon-e2e-fixture-client"
  ) {
    throw new Error("Start the test app with the simulator merchant keys.");
  }
  const fetch = globalThis.fetch;
  globalThis.fetch = (input, options) => {
    const address =
      typeof input === "string" || input instanceof URL
        ? new URL(input, target)
        : null;
    if (address && gatewayHosts.has(address.hostname)) {
      return fetch(new URL(address.pathname + address.search, target), options);
    }
    return fetch(input, options);
  };
}
