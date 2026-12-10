export type Dataset = 'daily' | 'monthly';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'completed_with_errors' | 'failed';
export type ScopeType = 'year' | 'range' | 'month' | 'date';

export interface Progress {
  done: number;
  total: number;
}

export interface JobResult {
  requests: number;
  fetched: number;
  upserted: number;
  skipped_existing: number;
  empty_months: number;
  skipped_future: number;
  error_count: number;
  errors: string[];
}

export interface BaseIngestRequest {
  dataset: Dataset;
  force: boolean;
  dry_run: boolean;
}

export interface YearIngestRequest extends BaseIngestRequest {
  scope: 'year';
  year: number;
}

export interface RangeIngestRequest extends BaseIngestRequest {
  scope: 'range';
  from_year: number;
  to_year: number;
}

export interface MonthIngestRequest extends BaseIngestRequest {
  scope: 'month';
  month: string; // "YYYY-MON"
}

export interface DateIngestRequest extends BaseIngestRequest {
  scope: 'date';
  date: string; // "DD-MON-YYYY"
}

export type IngestRequest = YearIngestRequest | RangeIngestRequest | MonthIngestRequest | DateIngestRequest;

export interface Job {
  id: string;
  params: IngestRequest;
  status: JobStatus;
  created_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  progress: Progress;
  result: JobResult | null;
  error: string | null;
}

export interface MetaDataset {
  first: string | null;
  last: string | null;
  rows: number;
}

export interface Meta {
  daily: MetaDataset;
  monthly: MetaDataset;
}
