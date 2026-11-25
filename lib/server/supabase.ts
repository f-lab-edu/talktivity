import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AuthUser } from "@/lib/core/auth";
import type { PaidReport } from "@/lib/core/billing/paid-report";

type ProfileWrite = AuthUser & { readonly updated_at: string };
type ReportRow = {
  readonly id: string;
  readonly user_id: string;
  readonly content: PaidReport;
  readonly created_at: string;
};
type LedgerRow = {
  readonly id: number;
  readonly user_id: string;
  readonly delta: number;
  readonly reason: "purchase" | "coupon" | "report" | "refund";
  readonly ref: string;
  readonly created_at: string;
};
type ProductRow = {
  readonly id: string;
  readonly price_id: string;
  readonly name: string;
  readonly amount: number | null;
  readonly credits: number;
  readonly active: boolean;
  readonly sort: number;
  readonly created_at: string;
};
type OrderRow = {
  readonly id: string;
  readonly user_id: string;
  readonly product_id: string;
  readonly amount: number;
  readonly credits: number;
  readonly phone: string | null;
  readonly posthog_id: string | null;
  readonly mul_no: string | null;
  readonly status: "requested" | "paid" | "canceled" | "refunded";
  readonly created_at: string;
  readonly updated_at: string;
};
type Database = {
  public: {
    Views: Record<string, never>;
    Tables: {
      products: {
        Row: ProductRow;
        Insert: Pick<ProductRow, "price_id" | "name" | "credits"> & Partial<ProductRow>;
        Update: Partial<ProductRow>;
        Relationships: [];
      };
      orders: {
        Row: OrderRow;
        Insert: Pick<OrderRow, "user_id" | "product_id" | "amount" | "credits"> & Partial<OrderRow>;
        Update: Partial<OrderRow>;
        Relationships: [];
      };
      profiles: {
        Row: ProfileWrite & { readonly created_at: string };
        Insert: ProfileWrite;
        Update: Partial<ProfileWrite>;
        Relationships: [];
      };
      reports: {
        Row: ReportRow;
        Insert: Omit<ReportRow, "id" | "created_at">;
        Update: Partial<ReportRow>;
        Relationships: [];
      };
      credit_ledger: {
        Row: LedgerRow;
        Insert: Omit<LedgerRow, "id" | "created_at">;
        Update: Partial<LedgerRow>;
        Relationships: [];
      };
    };
    Functions: {
      complete_order: {
        Args: { p_order: string; p_mul_no: string; p_amount: number };
        Returns: boolean;
      };
      settle_order: {
        Args: {
          p_order: string;
          p_mul_no: string;
          p_amount: number;
          p_status: "canceled" | "refunded";
        };
        Returns: boolean;
      };
      credit_balance: { Args: { p_user: string }; Returns: number };
      grant_credits: {
        Args: { p_user: string; p_delta: number; p_reason: string; p_ref: string };
        Returns: boolean;
      };
      redeem_coupon: { Args: { p_user: string; p_code: string }; Returns: number };
      save_report: { Args: { p_user: string; p_content: PaidReport }; Returns: string };
      revoke_purchase: {
        Args: { p_user: string; p_transaction: string; p_ref: string };
        Returns: boolean;
      };
    };
  };
};

class SupabaseConfigurationError extends Error {
  constructor() {
    super("Supabase server configuration is missing.");
    this.name = "SupabaseConfigurationError";
  }
}
let client: SupabaseClient<Database> | undefined;

export function supabaseAdmin(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new SupabaseConfigurationError();
  client ??= createClient<Database>(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}
