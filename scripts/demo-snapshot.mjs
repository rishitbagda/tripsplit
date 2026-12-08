import { readFileSync } from "node:fs";

function containsSessionToken(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    (Object.hasOwn(value, "session_token") || Object.values(value).some(containsSessionToken))
  );
}

export function readDemoSnapshot() {
  const snapshot = JSON.parse(readFileSync(process.env.DEMO_SNAPSHOT_PATH || "demo/demo-snapshot.json", "utf8"));
  if (containsSessionToken(snapshot)) throw new Error("Demo snapshot contains a session_token key");
  if (snapshot.state?.trip?.status !== "closed" || !snapshot.close_analysis) {
    throw new Error("Demo snapshot must contain a closed trip and its analysis");
  }
  return snapshot;
}
