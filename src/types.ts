export type InvoiceStatus = "Draft" | "Sent" | "Paid" | "Overdue" | "Archived";

export interface Client {
  id: string;
  name: string;
  email: string;
  contactName: string;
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
  directLink: string;
}

export interface SendInvoiceResult {
  invoiceId: string;
  invoiceNumber: string;
  paymentLink: string;
  directLink: string;
  clientPortal: boolean;
  emailedTo: string;
  currency: string;
  total: number;
}

export interface Payment {
  id: string;
  invoiceNumber: string;
  client: string;
  email: string;
  amount: number;
  currency: string;
  method: string;
  date: string;
}

export interface PaymentMethods {
  paypal: boolean;
  stripe: boolean;
}
