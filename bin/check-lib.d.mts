// Types for check-lib.mjs (the pure logic behind `lucent check`), for the tests.
export interface Box { min: number[]; max: number[]; fill?: number }
export interface Unit {
  id: string | number;
  label: string;
  name?: string;
  named?: boolean;
  words?: string;
  box: Box;
  leaves?: Box[];
  slab?: boolean;
  emissive?: number;
  transparent?: number;
  sheet?: number;
  vegetation?: boolean;
  character?: boolean;
  clickable?: boolean;
  text?: boolean;
  skip?: 'all' | 'float' | null;
  placed?: string | null;
  placedOn?: string | number | null;
  arrangement?: string | number | null;
  containsCamera?: boolean;
  below?: { gap: number; id: string | number | null; center?: { gap: number | null; id: string | number | null } | null } | null;
}
export interface Snapshot {
  time: number;
  probe?: boolean;
  ground?: { enabled: boolean; y: number };
  camera?: { vp: number[]; position?: number[] };
  units: Unit[];
}
export interface Finding {
  kind: 'floating' | 'overhang' | 'sunk' | 'buried' | 'overlap' | 'offscreen' | 'small';
  severity: 'warning';
  time: number;
  id: string | number;
  label: string;
  message: string;
  fix: string;
  [k: string]: unknown;
}
export function sizeOf(b: Box): number[];
export function centerOf(b: Box): number[];
export function intersect(a: Box, b: Box): Box | null;
export function volume(b: Box, floor?: number): number;
export function gap(a: Box, b: Box): number;
export function footprintsOverlap(a: Box, b: Box, e?: number): boolean;
export function isSlab(b: Box): boolean;
export function words(name: string): string[];
export const AIRBORNE: string[];
export const IN_GROUND: string[];
export function touchTol(h: number): number;
export function movingUnits(snaps: Snapshot[]): Set<string | number>;
export function projectPoint(p: number[], vp: ArrayLike<number>): { x: number; y: number; w: number };
export function ndcToPixels(x: number, y: number, width: number, height: number): [number, number];
export function projectBox(b: Box, vp: ArrayLike<number>): { rect: number[] | null; onScreen: boolean; side: string | null };
export function screenShare(rect: number[] | null): number;
export function analyzeLayout(snaps: Snapshot[], opts?: { minSpan?: number }): Finding[];
export function overlapOf(a: Unit, b: Unit): { share: number; how: string } | null;
export function labelStem(label: string): string;
export function groupFindings(findings: Finding[], max?: number): string[];
export interface TscError { file: string | null; line: number; column: number; code: string; message: string; detail: string | null }
export function parseTscOutput(out: string): TscError[];
export function errorContext(src: string, line: number, column: number): string;
export function formatTypeError(e: TscError, sources?: Record<string, string>, rel?: (f: string) => string): string;
export interface PointerSpec { x: number; y: number; t: number; fraction: boolean }
export function parsePointerSpecs(spec: string, flag?: string): PointerSpec[];
export function specPixels(s: PointerSpec, width: number, height: number): [number, number];
export function parseClickAll(arg: string, def?: number): number | null;
export interface TrackSample { t: number; present: boolean; visible?: boolean; position?: number[]; scale?: number[]; color?: string; text?: string }
export function describeTrack(samples: TrackSample[], o?: { animated?: boolean }): string[];
export interface PageState { nodes: Record<string, { label: string; position?: number[]; scale?: number[]; visible?: boolean; text?: string }>; dom?: Record<string, string> }
export function describeStateChange(before: PageState, after: PageState, o?: { still?: Set<string> | null; exclude?: string | null; max?: number }): string[];
