export type SeparationEngine = "torch" | "mps" | "mlx";
export type SeparationQuality = "standard" | "high";
export type SeparationStatus = "pending" | "running" | "succeeded" | "failed" | "unverified";
export type AudioFormat = "wav" | "mp3" | "flac" | "m4a";

export type JobStatus = "queued" | "running" | "done" | "error";

export interface JobResponse {
  id: string;
  status: JobStatus;
  progress: number;
  midi?: boolean;
  music_analysis?: boolean;
  message: string;
  created_at: string;
  updated_at: string;
  original_filename: string;
  warnings: string[];
  error?: string | null;
  separation_quality?: SeparationQuality;
  separation_status?: SeparationStatus;
  separation_error?: string | null;
  actual_separation_engine?: SeparationEngine | null;
  separation_cache_hit?: boolean;
}

export interface Beat {
  time: number;
  index: number;
}

export interface Candidate {
  label: string;
  score: number;
}

export interface MusicSegment {
  start: number;
  end: number;
  confidence: number;
}

export interface Chord extends MusicSegment {
  edited?: boolean;
  candidates?: Candidate[];
  uncertain?: boolean;
  margin?: number;
  label: string;
}

export interface StemAsset {
  name: StemName;
  color: string;
  audio_url: string | null;
  midi_url: string | null;
  quantized_midi_url?: string | null;
  midi_status?: "ready" | "empty" | "failed" | "disabled";
  midi_reason?: string | null;
  note_count?: number;
  waveform: number[];
}

export type StemName = "vocals" | "drums" | "bass" | "guitar" | "piano" | "other";

export interface OtherInstruments {
  status: "ready" | "insufficient_audio" | "uncertain" | "unavailable" | "failed";
  candidates: { instrument: "strings" | "synth" | "winds" | "organ"; confidence: number }[];
}

export interface Analysis {
  other_instruments?: OtherInstruments | null;
  job_id: string;
  original_filename: string;
  duration: number;
  bpm: number;
  meter?: number;
  uncertain?: string[];
  confidence?: { bpm: number; key: number };
  tempo_segments?: (MusicSegment & { bpm: number })[];
  key_segments?: (MusicSegment & { label: string })[];
  modulation?: boolean;
  candidates?: {
    bpm?: {
      beat_mean?: number;
      grid_fit?: number;
      onset?: number;
      ambiguous?: boolean;
      primary?: "mix" | "drums";
      sources?: { mix?: number; drums?: number };
      ranked?: { bpm: number; score: number }[];
    };
    keys?: (Candidate & { KK: number; Temperley: number })[];
    tuning?: number;
    key?: { KK?: string; Temperley?: string };
  };
  midi_requested?: boolean;
  midi_version?: number;
  results_export?: boolean;
  all_midi_url?: string | null;
  quantized_all_midi_url?: string | null;
  key: string;
  mode: string;
  beats: Beat[];
  chords: Chord[];
  stems: StemAsset[];
  music_analysis?: boolean;
  warnings: string[];
  generated_at: string;
  separation_status?: SeparationStatus;
  separation_error?: string | null;
  actual_separation_engine?: SeparationEngine | null;
  separation_cache_hit?: boolean;
  stem_audio?: { frames: number; sample_rate: number; channels: number; bit_depth: number } | null;
}

export interface TrackState {
  muted: boolean;
  solo: boolean;
  volume: number;
  pan: number;
}
