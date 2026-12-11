import { z } from "zod";

/** The two workspace roles. `user.role` is CHECK-constrained to these (migration 0004). */
export const ROLES = ["user", "admin"] as const;
export type Role = (typeof ROLES)[number];
export const roleSchema = z.enum(ROLES);
