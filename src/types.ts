export type Fund = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
};

export type Account = {
  id: string;
  name: string;
  institution: string | null;
  last_four: string | null;
  active: boolean;
};

export type Contributor = {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
};

export type Movement = {
  id: string;
  kind: 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'OPENING';
  description: string;
  amount: number;
  movement_date: string;
  recipient: string | null;
  contributor_id: string | null;
  contributor_name: string | null;
  contributors?: { name: string } | null;

  // Se conserva por compatibilidad con movimientos históricos.
  payment_method?: 'CASH' | 'SINPE' | null;

  status: 'POSTED' | 'VOID';
  created_at: string;
  void_reason?: string | null;

  movement_allocations?: {
    id: string;
    fund_id: string;
    account_id: string;
    signed_amount: number;
    funds?: { name: string } | null;
    accounts?: {
      name: string;
      institution?: string | null;
    } | null;
  }[];

  movement_attachments?: {
    id: string;
    storage_path: string;
    file_name: string;
    mime_type: string | null;
    size_bytes: number | null;
  }[];
};