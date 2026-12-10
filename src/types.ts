export type Fund = { id: string; name: string; description: string | null; active: boolean };
export type Account = { id: string; name: string; institution: string | null; last_four: string | null; active: boolean };
export type Contributor = { id: string; name: string; email: string | null; active: boolean };
export type Movement = {
  id: string; kind: 'INCOME'|'EXPENSE'|'TRANSFER'|'OPENING'; description: string;
  amount: number; movement_date: string; recipient: string | null; contributor_id: string | null;
  contributor_name: string | null; status: 'POSTED'|'VOID'; created_at: string;
  movement_allocations?: { id: string; fund_id: string; account_id: string; signed_amount: number }[];
  funds?: { name: string } | null;
};
export type Reconciliation = {
  id: string; account_id: string; cutoff_date: string; expected_balance: number;
  reported_balance: number; difference: number; notes: string | null; created_at: string;
  accounts?: { name: string } | null;
};
