/** One frequency channel of the capture's channel plan (offsets are relative to the tuned centre). */
export interface Channel {
  id: string;
  center_offset_hz: number;
  bandwidth_hz: number;
}

export interface Capture {
  capture_id: string;
  sample_rate_hz: number;
  center_freq_hz: number | null;
  i: Float64Array;
  q: Float64Array;
  channels: Channel[];
  source: string;
  /** SHA-256 of the file(s) the samples came from (null for in-memory captures). */
  sha256: string | null;
}

/** Ground truth for one capture. Kept in a separate file and never passed to analysis or Cordis. */
export interface CaptureLabels {
  capture_id: string;
  snr_slice_db: number;
  channels: Record<string, ChannelLabel>;
}

export interface ChannelLabel {
  occupied: boolean;
  snr_db: number | null;
  signal_type: string | null;
  bandwidth_hz: number | null;
  bursty: boolean;
}
