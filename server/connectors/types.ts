import type {
  ConnectorConfig,
  Source,
  SourceEvent,
  WorkItem,
} from '../../shared/types.js';

export interface ConnectorSyncOutput {
  source: Source;
  status: 'ok' | 'degraded' | 'unconfigured';
  detail: string;
  cursor: string | null;
  items: WorkItem[];
  events: SourceEvent[];
  defaultDoneClusters?: string[];
}

export interface ConnectorContext {
  config: ConnectorConfig;
  now: Date;
  lastCursor: string | null;
  pinnedJiraKeys?: string[];
}
