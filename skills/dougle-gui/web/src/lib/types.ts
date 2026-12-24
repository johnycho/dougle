// The server's JSON shapes as far as the page reads them.
export interface Destination { id: string; name: string; type: string; target: string; self?: boolean }
export interface SendRecord {
  kind: 'slack_send' | 'slack_send_uncertain' | string;
  destination?: Partial<Destination>;
  at?: number;
  delivery_id?: string;
  error?: string;
  permalink?: string;
  resend?: boolean;
  sources?: boolean;
}
export interface Run {
  id: string;
  kind: string;
  phase: string;
  title: string;
  status: string;
  created: number;
  finished?: number | null;
  last_activity?: number | null;
  root?: string;
  parent?: string | null;
  session?: string | null;
  source?: string | null;
  result?: string | null;
  reply_notice?: string;
  review_required?: boolean;
  reply_repairs?: number;
  reply_reason?: string;
  pending_approvals?: number;
  pending_questions?: number;
  denials?: { tool: string; detail: string }[];
  sends?: SendRecord[];
  // With ?q=, for a run found by words its title lacks: a line of its result or a step around them.
  snippet?: string;
}
export interface Binding {
  id: string;
  repository: string;
  project: string;
  package?: string;
  merged?: string;
  published?: string;
  pending?: boolean;
  holds_knowledge?: boolean;
  operation_kind?: string;
  operation_at?: string;
}
export interface DestinationsState { image_upload?: boolean; default?: string | null; destinations?: Destination[] }

// The first run of a run's job; a server from before jobs had roots answers without one.
export const rootOf = (r: Pick<Run, 'id' | 'root'>) => r.root || r.id;
