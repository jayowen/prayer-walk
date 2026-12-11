import { Router, type IRouter } from "express";
import { asc, ne } from "drizzle-orm";
import { db, campusesTable, UNASSIGNED_CAMPUS_ID } from "@workspace/db";

const router: IRouter = Router();

router.get("/campuses", async (req, res) => {
  try {
    const campuses = await db
      .select({ id: campusesTable.id, name: campusesTable.name })
      .from(campusesTable)
      .where(ne(campusesTable.id, UNASSIGNED_CAMPUS_ID))
      .orderBy(asc(campusesTable.name));
    res.json(campuses);
  } catch (err) {
    req.log.error({ err }, "listCampuses failed");
    res.status(500).json({ message: "Internal error" });
  }
});

export default router;
