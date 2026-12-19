import { z } from "zod";
import { CATEGORIES } from "@/lib/types";

export const variantInput = z.object({
  id: z.string().uuid().optional(),
  size: z.string().trim().min(1, "Size is required").max(30),
  colour: z.string().trim().max(40).default(""),
  stock: z.coerce.number().int().min(0).max(9999),
});

export const productInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "Name is required").max(120),
  description: z.string().trim().max(2000).default(""),
  price_pence: z.number().int().positive("Price must be more than £0"),
  category: z.enum(CATEGORIES),
  images: z.array(z.string().url()).max(10),
  active: z.boolean(),
  variants: z.array(variantInput).min(1, "Add at least one size"),
  send: z.enum(["now", "combined", "none"]).default("combined"),
});

export type ProductInput = z.infer<typeof productInput>;
