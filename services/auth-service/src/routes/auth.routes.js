import { Router } from "express";
import { register, login, refresh, logout, getMe } from "../controllers/auth.controller.js";

const router = Router();

router.post("/register", register);
router.post("/login", login);
router.post("/refresh", refresh);
router.post("/logout", logout);
router.get("/me", getMe);

export default router;
