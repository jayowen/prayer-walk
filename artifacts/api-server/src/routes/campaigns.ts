import { Router, type IRouter } from "express";
import { eq, inArray, sql } from "drizzle-orm";
import { fromError } from "zod-validation-error";
import { GetActiveCampaignQueryParams } from "@workspace/api-zod";
import { db, campaignsTable, coveredCellsTable } from "@workspace/db";
import { publicReadLimiter } from "../middlewares/rate-limit";
import { cached, setPublicCache } from "../lib/cache";
import { checkPublicCampusId } from "../lib/validation";

const router: IRouter = Router();

const NO_CAMPAIGN = {
  hasCampaign: false,
  id: null,
  name: null,
  goalPct: null,
  campusId: null,
  progressPct: 0,
  coveredCount: 0,
  targetCount: 0,
  zoneH3Cells: [] as string[],
};

router.get("/campaigns/active", publicReadLimiter, async (req, res) => {
  const parsed = GetActiveCampaignQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  try {
    const checked = await checkPublicCampusId(parsed.data.campusId);
    if ("error" in checked) {
      res.status(400).json({ message: checked.error });
      return;
    }
    const { campusId } = checked;
    const body = await cached(`campaign:${campusId ?? ""}`, () =>
      loadActiveCampaign(campusId),
    );
    setPublicCache(res);
    res.json(body);
  } catch (err) {
    req.log.error({ err }, "getActiveCampaign failed");
    res.status(500).json({ message: "Internal error" });
  }
});

async function loadActiveCampaign(campusId: string | undefined) {
  const active = await db
    .select()
    .from(campaignsTable)
    .where(eq(campaignsTable.active, true));
  // Campus-specific campaign wins over an org-wide (null campus) one.
  const campaign =
    (campusId ? active.find((c) => c.campusId === campusId) : undefined) ??
    active.find((c) => c.campusId === null);
  if (!campaign) return NO_CAMPAIGN;
  const zone = campaign.zoneH3Cells;
  let coveredCount = 0;
  for (let i = 0; i < zone.length; i += 1000) {
    const chunk = zone.slice(i, i + 1000);
    const [row] = await db
      .select({
        n: sql<number>`count(distinct ${coveredCellsTable.h3Index})::int`,
      })
      .from(coveredCellsTable)
      .where(inArray(coveredCellsTable.h3Index, chunk));
    coveredCount += row?.n ?? 0;
  }
  const targetCount = zone.length;
  return {
    hasCampaign: true,
    id: campaign.id,
    name: campaign.name,
    goalPct: campaign.goalPct,
    campusId: campaign.campusId,
    progressPct:
      targetCount > 0
        ? Math.min(100, Math.round((coveredCount / targetCount) * 1000) / 10)
        : 0,
    coveredCount,
    targetCount,
    zoneH3Cells: zone,
  };
}

export default router;
