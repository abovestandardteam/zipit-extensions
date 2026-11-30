import { zipitPost } from "../services/zipit_api";

export async function reportTradeError(tradeId: string, error: string) {
  try {
    await zipitPost(`/extension/trades/${encodeURIComponent(tradeId)}/report-error`, { error });
  } catch (e) {
    console.error("Failed to report trade error", e);
  }
}
