import { z } from "zod";
import { isValidPaypalAccount } from "./utils/paypal";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD");

export const lineItemSchema = z.object({
  description: z.string().trim().min(1, "Description is required").max(500),
  quantity: z.number({ invalid_type_error: "Quantity must be a number" }).positive("Quantity must be greater than 0").max(1_000_000),
  unitPrice: z.number({ invalid_type_error: "Unit price must be a number" }).positive("Unit price must be greater than 0").max(1_000_000_000),
  taxRate: z.number().min(0, "Tax cannot be negative").max(100, "Tax cannot exceed 100%").default(0),
});

export const clientInputSchema = z.object({
  id: z.string().trim().optional(),
  name: z.string().trim().min(1, "Client name is required").max(200),
  email: z.string().trim().email("Enter a valid email address").max(254),
  phone: z.string().trim().max(40).optional().default(""),
});

export const sendInvoiceSchema = z
  .object({
    client: clientInputSchema,
    invoiceNumber: z.string().trim().max(50).optional(),
    issueDate: isoDate,
    dueDate: isoDate,
    currency: z.string().trim().length(3, "Use a 3-letter currency code").transform((s) => s.toUpperCase()),
    notes: z.string().trim().max(2000).optional().default(""),
    lineItems: z.array(lineItemSchema).min(1, "Add at least one line item").max(100),
    paymentMethods: z.object({ paypal: z.boolean(), stripe: z.boolean() }).optional(),
    clientPortal: z.boolean().optional().default(false),
    paypalAccount: z
      .string()
      .trim()
      .max(254)
      .optional()
      .transform((v) => (v ? v : undefined))
      .refine((v) => v === undefined || isValidPaypalAccount(v), "Enter a valid PayPal email address or PayPal.Me username"),
  })
  .refine((v) => v.dueDate >= v.issueDate, { path: ["dueDate"], message: "Due date cannot be before the issue date" });

export const createClientSchema = z.object({
  name: z.string().trim().min(1, "Client name is required").max(200),
  contactName: z.string().trim().max(200).optional().default(""),
  email: z.string().trim().email("Enter a valid email address").max(254),
  phone: z.string().trim().max(40).optional().default(""),
  enableLogin: z.boolean().optional().default(false),
});

export const listPaymentsQuerySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const clearDataSchema = z.object({ confirm: z.literal("CLEAR") });

export const changeStateSchema = z.object({
  state: z.enum(["archive", "delete", "restore"]),
});

export const listInvoicesQuerySchema = z.object({
  invoiceNumber: z.string().trim().max(50).optional(),
  clientName: z.string().trim().max(200).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export type SendInvoiceInput = z.infer<typeof sendInvoiceSchema>;
export type CreateClientInput = z.infer<typeof createClientSchema>;
export type ChangeStateInput = z.infer<typeof changeStateSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;
