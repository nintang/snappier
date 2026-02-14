import { z } from "zod";

export type StagehandEvent =
  | { type: "goto"; url: string }
  | { type: "act"; instruction: string }
  | { type: "extract"; instruction: string; schema: z.ZodObject<z.ZodRawShape> };
