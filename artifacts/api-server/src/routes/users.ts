import { Router, type IRouter } from "express";
import { eq, or, sql } from "drizzle-orm";
import { fromError } from "zod-validation-error";
import { UpdateCurrentUserBody } from "@workspace/api-zod";
import {
  db,
  usersTable,
  walksTable,
  walkCellsTable,
  storiesTable,
  storyBlocksTable,
  storyReportsTable,
  type User,
  UNASSIGNED_CAMPUS_ID,
} from "@workspace/db";
import {
  MINIMUM_PROFILE_AGE,
  checkBirthDate,
  isOldEnoughToHost,
} from "@workspace/profile-policy";
import { requireDevice } from "../middlewares/device-auth";
import { authReadLimiter } from "../middlewares/rate-limit";
import {
  ageCheckToday,
  campusExists,
  checkContactFields,
} from "../lib/validation";

const router: IRouter = Router();

function toProfile(
  u: Pick<
    User,
    | "id"
    | "name"
    | "campusId"
    | "email"
    | "phoneNumber"
    | "zipCode"
    | "birthDate"
  >,
) {
  return {
    id: u.id,
    name: u.name,
    campusId: u.campusId,
    email: u.email,
    phoneNumber: u.phoneNumber,
    zipCode: u.zipCode,
    ageConfirmed: u.birthDate !== null,
    canHostWalks: isOldEnoughToHost(u.birthDate, ageCheckToday()),
  };
}

// Fields that identify a person. Setting any of them to a non-empty value
// needs a birth date that meets MINIMUM_PROFILE_AGE, once per profile.
const PERSONAL_FIELDS = ["name", "email", "phoneNumber", "zipCode"] as const;


/** What GET /users/me returns for a device that has never saved anything. */
function emptyProfile(deviceId: string) {
  return toProfile({
    id: deviceId,
    name: null,
    campusId: null,
    email: null,
    phoneNumber: null,
    zipCode: null,
    birthDate: null,
  });
}

// GET is read-only: any self-chosen bearer token used to create a users row
// here, so a script could fill the table without saving anything. Rows are
// now created only by PATCH /users/me and POST /walks.
router.get("/users/me", authReadLimiter, requireDevice, async (req, res) => {
  try {
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, req.deviceId!));
    res.json(user ? toProfile(user) : emptyProfile(req.deviceId!));
  } catch (err) {
    req.log.error({ err }, "getCurrentUser failed");
    res.status(500).json({ message: "Internal error" });
  }
});

router.patch("/users/me", authReadLimiter, requireDevice, async (req, res) => {
  const parsed = UpdateCurrentUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: fromError(parsed.error).toString() });
    return;
  }
  const contactError = checkContactFields(parsed.data);
  if (contactError) {
    res.status(400).json({ message: contactError });
    return;
  }
  const { birthDate, ...fields } = parsed.data;
  let ageConfirmedNow = false;
  if (birthDate !== undefined) {
    const check = checkBirthDate(birthDate, ageCheckToday());
    if (!check.ok && check.reason === "invalid") {
      res.status(400).json({ message: "birthDate is not a valid date" });
      return;
    }
    if (!check.ok) {
      res.status(403).json({
        message: `You must be at least ${MINIMUM_PROFILE_AGE} to create a profile`,
      });
      return;
    }
    ageConfirmedNow = true;
  }
  const setsPersonalField = PERSONAL_FIELDS.some(
    (k) => typeof fields[k] === "string" && fields[k]!.trim() !== "",
  );
  try {
    if (setsPersonalField && !ageConfirmedNow) {
      const [existing] = await db
        .select({ birthDate: usersTable.birthDate })
        .from(usersTable)
        .where(eq(usersTable.id, req.deviceId!));
      if (!existing?.birthDate) {
        res.status(400).json({
          message:
            "birthDate is required to add a name, email, phone number or ZIP code",
        });
        return;
      }
    }
    const changes: typeof fields & { birthDate?: string } = { ...fields };
    if (ageConfirmedNow) changes.birthDate = birthDate;
    if (changes.campusId === "") changes.campusId = null;
    const { campusId } = changes;
    if (campusId && !(await campusExists(campusId))) {
      res.status(400).json({ message: "Unknown campusId" });
      return;
    }
    if (Object.keys(changes).length === 0) {
      const [user] = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.id, req.deviceId!));
      res.json(user ? toProfile(user) : emptyProfile(req.deviceId!));
      return;
    }
    // First PATCH creates the row.
    const [updated] = await db
      .insert(usersTable)
      .values({ id: req.deviceId!, ...changes })
      .onConflictDoUpdate({
        target: usersTable.id,
        // The first accepted birth date sticks, so it can't later be
        // changed to pass the hosting age.
        set: changes.birthDate
          ? {
              ...changes,
              birthDate: sql`coalesce(${usersTable.birthDate}, ${changes.birthDate})`,
            }
          : changes,
      })
      .returning();
    res.json(toProfile(updated));
  } catch (err) {
    req.log.error({ err }, "updateCurrentUser failed");
    res.status(500).json({ message: "Internal error" });
  }
});

// Permanently deletes the account: the user record, every walk (routes,
// reflections), per-walk cell rows, and their stories. The user's contribution to the
// community coverage map is removed too: each covered cell's walk count drops
// by the number of this user's walks that crossed it, and cells that reach
// zero disappear, so a street only this person walked leaves no trace. Only
// walk_cells rows marked is_public were ever added to covered_cells, so only
// those are subtracted.
router.delete("/users/me", authReadLimiter, requireDevice, async (req, res) => {
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        update covered_cells cc
           set walk_count = cc.walk_count - d.n
          from (
            select wc.h3_index,
                   coalesce(w.campus_id, ${UNASSIGNED_CAMPUS_ID}) as campus_id,
                   count(*)::int as n
              from walk_cells wc
              join walks w on w.id = wc.walk_id
             where wc.user_id = ${req.deviceId!}
               and wc.is_public
             group by 1, 2
          ) d
         where cc.h3_index = d.h3_index and cc.campus_id = d.campus_id`);
      await tx.execute(sql`delete from covered_cells where walk_count <= 0`);
      // Stories: their own (reports on them cascade), reports they made, and
      // blocks they made or that name them.
      await tx.delete(storiesTable).where(eq(storiesTable.userId, req.deviceId!));
      await tx
        .delete(storyReportsTable)
        .where(eq(storyReportsTable.reporterId, req.deviceId!));
      await tx
        .delete(storyBlocksTable)
        .where(
          or(
            eq(storyBlocksTable.blockerId, req.deviceId!),
            eq(storyBlocksTable.blockedUserId, req.deviceId!),
          ),
        );
      await tx
        .delete(walkCellsTable)
        .where(eq(walkCellsTable.userId, req.deviceId!));
      await tx.delete(walksTable).where(eq(walksTable.userId, req.deviceId!));
      await tx.delete(usersTable).where(eq(usersTable.id, req.deviceId!));
    });
    res.status(204).end();
  } catch (err) {
    req.log.error({ err }, "deleteCurrentUser failed");
    res.status(500).json({ message: "Internal error" });
  }
});

export default router;
