import { Router, type IRouter } from "express";
import healthRouter from "./health";
import wraithRouter from "./wraith";

const router: IRouter = Router();

router.use(healthRouter);
router.use(wraithRouter);

export default router;
