import { Router, type IRouter } from "express";
import healthRouter from "./health";
import campusesRouter from "./campuses";
import usersRouter from "./users";
import walksRouter from "./walks";
import coverageRouter from "./coverage";
import campaignsRouter from "./campaigns";
import adminRouter from "./admin";
import storiesRouter from "./stories";
import { deviceAuth } from "../middlewares/device-auth";

const router: IRouter = Router();

router.use(deviceAuth);
router.use(healthRouter);
router.use(campusesRouter);
router.use(usersRouter);
router.use(walksRouter);
router.use(coverageRouter);
router.use(campaignsRouter);
router.use(storiesRouter);
router.use(adminRouter);

export default router;
