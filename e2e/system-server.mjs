import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

function localUrl(value, name) {
  const address = new URL(value);
  if (
    address.protocol !== "http:" ||
    address.hostname !== "127.0.0.1" ||
    !address.port ||
    address.pathname !== "/"
  ) {
    throw new Error(`${name} must be http://127.0.0.1:<port>`);
  }
  return address;
}

const appUrl = localUrl(process.env.E2E_BASE_URL, "E2E_BASE_URL");

if (process.argv[2] === "app") {
  process.once("disconnect", () => process.exit(0));
  const { default: next } = await import("next");
  const port = Number(appUrl.port);
  const dev = process.env.E2E_SYS_DEV === "true";
  const app = next({
    dev,
    webpack: dev,
    hostname: appUrl.hostname,
    port,
  });
  await app.prepare();
  createServer(app.getRequestHandler()).listen(port, appUrl.hostname);
} else {
  if (process.env.E2E_SYS_DISPOSABLE_DB !== "true") {
    throw new Error(
      "Set E2E_SYS_DISPOSABLE_DB=true for the dedicated test app.",
    );
  }
  const controlUrl = localUrl(
    process.env.E2E_SYS_RESTART_URL,
    "E2E_SYS_RESTART_URL",
  );
  const token = process.env.E2E_SYS_RESTART_TOKEN;
  if (!token || controlUrl.port === appUrl.port) {
    throw new Error("Set a restart token and choose a separate control port.");
  }

  let child;
  let generation = 0;
  let restarting = false;

  async function stopApp() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }

  async function startApp() {
    child = fork(fileURLToPath(import.meta.url), ["app"], {
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    const deadline = Date.now() + 80_000;
    while (
      Date.now() < deadline &&
      child.exitCode === null &&
      child.signalCode === null
    ) {
      try {
        const response = await fetch(new URL("/auth/login", appUrl), {
          signal: AbortSignal.timeout(3000),
        });
        if (response.ok) {
          await response.body?.cancel();
          generation++;
          return;
        }
      } catch {
        // The application may still be starting or compiling.
      }
      await delay(400);
    }
    await stopApp();
    throw new Error("The isolated application did not become ready.");
  }

  const status = () => ({ appUrl: appUrl.origin, generation });
  const supervisor = createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${token}`)
      return send(401, { error: "Unauthorized" });
    if (req.method === "GET" && req.url === "/status")
      return send(restarting ? 503 : 200, status());
    if (req.method !== "POST" || req.url !== "/restart")
      return send(404, { error: "Unknown route" });
    if (restarting) return send(409, { error: "Restart already in progress" });
    restarting = true;
    try {
      await stopApp();
      await startApp();
      return send(200, status());
    } catch (error) {
      return send(503, { error: error.message });
    } finally {
      restarting = false;
    }
  });

  await startApp();
  supervisor.listen(Number(controlUrl.port), controlUrl.hostname);
  async function shutdown() {
    supervisor.close();
    await stopApp();
  }
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}
