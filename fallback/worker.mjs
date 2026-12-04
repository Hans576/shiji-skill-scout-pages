const minute = 60_000;
const period = 30 * minute;
const triggerOffset = 3 * minute;
const pageUrl = "https://hans576.github.io/shiji-skill-scout-pages/data/radar.json";
const dispatchUrl = "https://api.github.com/repos/Hans576/shiji-skill-scout-pages/actions/workflows/publish.yml/dispatches";

async function readRadar(slot, fetchImpl) {
  const url = new URL(pageUrl);
  url.searchParams.set("fallbackSlot", slot);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: { "Cache-Control": "no-cache" },
        cf: { cacheTtl: 0 },
        signal: AbortSignal.timeout(4_000),
      });
      if (!response.ok) throw new Error(`Pages HTTP ${response.status}`);
      const radar = await response.json();
      if (!["ok", "partial", "stale"].includes(radar?.status)) {
        throw new Error("Pages has an invalid radar status");
      }
      if (radar.automaticSlot != null && !Number.isFinite(Date.parse(radar.automaticSlot))) {
        throw new Error("Pages has an invalid automatic slot");
      }
      return radar;
    } catch (error) {
      if (attempt === 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 1_000));
    }
  }
}

export async function checkSlot(scheduledTime, token, fetchImpl = fetch, now = Date.now) {
  if (!Number.isFinite(scheduledTime)) {
    throw new Error("Unexpected fallback schedule");
  }
  // Scheduled events can be represented in seconds in Cloudflare event records.
  const eventTime = scheduledTime < 1_000_000_000_000 ? scheduledTime * 1_000 : scheduledTime;
  // Cloudflare can deliver the cron event after its nominal minute.
  const scheduled = Math.floor((eventTime - triggerOffset) / period) * period + triggerOffset;
  const deadline = scheduled + 10 * minute;
  if (now() >= deadline) return { result: "expired" };
  const target = scheduled - 20 * minute;
  const slot = new Date(target).toISOString();
  let radarError;
  const radar = await readRadar(slot, fetchImpl).catch(error => {
    radarError = error.message;
    return null;
  });
  const published = Date.parse(radar?.automaticSlot);
  if (published > target || (published === target && radar.status !== "stale")) {
    return { result: "already-covered", slot };
  }
  if (now() >= deadline) return { result: "expired", slot };
  if (!token) throw new Error("GITHUB_DISPATCH_TOKEN is missing");

  // One write attempt. A timeout cannot tell us whether GitHub queued the run.
  const response = await fetchImpl(dispatchUrl, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "shiji-radar-fallback",
    },
    body: JSON.stringify({ ref: "main", inputs: { external_slot: slot } }),
    signal: AbortSignal.timeout(6_000),
    redirect: "manual",
  });
  if (!response.ok) throw new Error(`GitHub dispatch HTTP ${response.status}`);
  return { result: "dispatched", slot, ...(radarError ? { radarError } : {}) };
}

export default {
  async scheduled(controller, env) {
    console.log(JSON.stringify(await checkSlot(controller.scheduledTime, env.GITHUB_DISPATCH_TOKEN)));
  },
};
