import { createServer } from "node:http";

const target = new URL(process.env.E2E_AI_SANDBOX_URL);
if (
  target.protocol !== "http:" ||
  target.hostname !== "127.0.0.1" ||
  !target.port
) {
  throw new Error("Set E2E_AI_SANDBOX_URL to http://127.0.0.1:<port>.");
}

createServer(async (request, response) => {
  const send = (status, json) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(json));
  };
  if (request.method === "GET" && request.url === "/health") {
    return send(200, { service: "livon-e2e-sentiment" });
  }
  if (request.method !== "POST" || request.url !== "/api/predict") {
    return send(404, { success: false });
  }
  if (request.headers.authorization !== "Bearer livon-e2e-ai-key") {
    return send(403, { success: false });
  }
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { text } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (text.startsWith("e2e-unavailable ")) {
      return send(503, { success: false, message: "Simulated AI outage" });
    }
    const sentiment = text.includes("Bagus dan bermanfaat")
      ? "POSITIF"
      : text.includes("rusak dan berbahaya")
        ? "NEGATIF"
        : "NETRAL";
    return send(200, {
      success: true,
      data: { sentiment, confidence_score: 0.437 },
    });
  } catch {
    return send(400, { success: false });
  }
}).listen(Number(target.port), target.hostname);
