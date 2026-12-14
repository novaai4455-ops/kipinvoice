export type InvoiceStatus = "Draft" | "Sent" | "Paid" | "Overdue" | "Archived";

export interface Client {
  id: string;
  name: string;
  email: string;
  phone: string;
  enableLogin: boolean;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  clientName: string;
  clientEmail: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  total: number;
  amountPaid: number;
  status: InvoiceStatus;
  paymentLink: string;
}

export interface SendInvoiceResult {
  invoiceId: string;
  invoiceNumber: string;
  paymentLink: string;
  emailedTo: string;
  currency: string;
  total: number;
}
