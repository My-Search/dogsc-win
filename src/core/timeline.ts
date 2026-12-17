/**
 * Timeline editing: segments, ripple delete, split, retime, freeze frames and
 * the derived output clock.
 *
 * The persisted contract stores only `sourceStart` / `sourceDuration` /
 * `playbackRate` per segment; output positions are always derived by
 * accumulation so a trim can never leave two contradictory timeline positions.
 */

import {
  type InsertedMedia,
  type ProjectTimeline,
  type RecorderProject,
  type RecordingSegment,
  type SourceSequence,
  segmentOutputDuration,
} from './project';
import { clamp, newID } from './primitives';

export interface SegmentPlacement {
  segment: RecordingSegment;
  index: number;
  outputStart: number;
  outputEnd: number;
}

/** Ordered segments with their derived output window. */
export function segmentPlacements(sequence: SourceSequence): SegmentPlacement[] {
  if (sequence.kind === 'fullRecording') return [];
  let cursor = 0;
  return sequence.segments.map((segment, index) => {
    const duration = segmentOutputDuration(segment);
    const placement: SegmentPlacement = {
      segment,
      index,
      outputStart: cursor,
      outputEnd: cursor + duration,
    };
    cursor += duration;
    return placement;
  });
}

export function editedSegments(sequence: SourceSequence): RecordingSegment[] {
  return sequence.kind === 'edited' ? sequence.segments : [];
}

export function totalOutputDuration(sequence: SourceSequence, fullDuration: number): number {
  if (sequence.kind === 'fullRecording') return Math.max(fullDuration, 0);
  return sequence.segments.reduce((sum, segment) => sum + segmentOutputDuration(segment), 0);
}

/** Maps an output time to the segment that owns it. */
export function segmentAtOutputTime(
  sequence: SourceSequence,
  time: number,
): SegmentPlacement | null {
  const placements = segmentPlacements(sequence);
  for (const placement of placements) {
    if (time >= placement.outputStart && time < placement.outputEnd) return placement;
  }
  const last = placements[placements.length - 1];
  if (last && Math.abs(time - last.outputEnd) < 1e-6) return last;
  return null;
}

/** Maps an output time to the source time inside the owning segment. */
export function sourceTimeAtOutput(
  sequence: SourceSequence,
  time: number,
  fullDuration: number,
): number {
  if (sequence.kind === 'fullRecording') return clamp(time, 0, Math.max(fullDuration, 0));
  const placement = segmentAtOutputTime(sequence, time);
  if (!placement) return 0;
  const local = clamp(time - placement.outputStart, 0, segmentOutputDuration(placement.segment));
  return placement.segment.sourceStart + local * placement.segment.playbackRate;
}

/** Splits the segment containing `outputTime` into two at that point. */
export function splitSegment(
  sequence: SourceSequence,
  outputTime: number,
  fullDuration: number,
): SourceSequence {
  if (sequence.kind === 'fullRecording') {
    const segments = materializeFullRecording(fullDuration);
    return splitSegment({ kind: 'edited', segments }, outputTime, fullDuration);
  }
  const placement = segmentAtOutputTime(sequence, outputTime);
  if (!placement) return sequence;
  const local = outputTime - placement.outputStart;
  const outputDuration = segmentOutputDuration(placement.segment);
  // Refuse degenerate splits: both halves must keep at least one frame.
  if (local < 1 / 240 || outputDuration - local < 1 / 240) return sequence;

  const sourceSplit = placement.segment.sourceStart + local * placement.segment.playbackRate;
  const left: RecordingSegment = {
    ...placement.segment,
    id: newID(),
    sourceDuration: sourceSplit - placement.segment.sourceStart,
  };
  const right: RecordingSegment = {
    ...placement.segment,
    id: newID(),
    sourceStart: sourceSplit,
    sourceDuration: placement.segment.sourceStart + placement.segment.sourceDuration - sourceSplit,
  };
  const segments = [...sequence.segments];
  segments.splice(placement.index, 1, left, right);
  return { kind: 'edited', segments };
}

/** Ripple-deletes the segment containing `outputTime`. */
export function deleteSegmentAt(
  sequence: SourceSequence,
  outputTime: number,
  fullDuration: number,
): SourceSequence {
  if (sequence.kind === 'fullRecording') {
    const segments = materializeFullRecording(fullDuration);
    return deleteSegmentAt({ kind: 'edited', segments }, outputTime, fullDuration);
  }
  const placement = segmentAtOutputTime(sequence, outputTime);
  if (!placement) return sequence;
  const segments = sequence.segments.filter((_, index) => index !== placement.index);
  return { kind: 'edited', segments };
}

/** Trims one edge of the segment containing `outputTime`. */
export function trimSegment(
  sequence: SourceSequence,
  outputTime: number,
  edge: 'start' | 'end',
  deltaOutput: number,
  fullDuration: number,
): SourceSequence {
  if (sequence.kind === 'fullRecording') {
    const segments = materializeFullRecording(fullDuration);
    return trimSegment({ kind: 'edited', segments }, outputTime, edge, deltaOutput, fullDuration);
  }
  const placement = segmentAtOutputTime(sequence, outputTime);
  if (!placement) return sequence;
  const segments = [...sequence.segments];
  const segment = { ...placement.segment };
  const deltaSource = deltaOutput * segment.playbackRate;
  const minimum = 1 / 240 * segment.playbackRate;

  if (edge === 'start') {
    const nextStart = clamp(segment.sourceStart + deltaSource, 0, segment.sourceStart + segment.sourceDuration - minimum);
    const consumed = nextStart - segment.sourceStart;
    segment.sourceStart = nextStart;
    segment.sourceDuration -= consumed;
  } else {
    const nextDuration = clamp(
      segment.sourceDuration + deltaSource,
      minimum,
      Number.isFinite(segment.media?.fileDuration ?? Infinity)
        ? (segment.media?.fileDuration ?? Infinity) - segment.sourceStart
        : Infinity,
    );
    segment.sourceDuration = nextDuration;
  }
  segments[placement.index] = segment;
  return { kind: 'edited', segments };
}

/** Sets the playback rate of the segment containing `outputTime`. */
export function retimeSegment(
  sequence: SourceSequence,
  outputTime: number,
  rate: number,
  fullDuration: number,
): SourceSequence {
  if (sequence.kind === 'fullRecording') {
    const segments = materializeFullRecording(fullDuration);
    return retimeSegment({ kind: 'edited', segments }, outputTime, rate, fullDuration);
  }
  const placement = segmentAtOutputTime(sequence, outputTime);
  if (!placement) return sequence;
  const segments = [...sequence.segments];
  segments[placement.index] = {
    ...placement.segment,
    playbackRate: clamp(rate, 1, 100),
  };
  return { kind: 'edited', segments };
}

/** Converts a `.fullRecording` project into an explicit single segment. */
export function materializeFullRecording(fullDuration: number): RecordingSegment[] {
  return [
    {
      id: newID(),
      sourceStart: 0,
      sourceDuration: Math.max(fullDuration, 0),
      playbackRate: 1,
      media: null,
      sourceID: null,
      sceneStyle: null,
      crop: null,
    },
  ];
}

/** Collapses an edited sequence back to `.fullRecording` when it is untouched. */
export function normalizeSequence(sequence: SourceSequence, fullDuration: number): SourceSequence {
  if (sequence.kind === 'fullRecording') return sequence;
  if (sequence.segments.length === 0) return { kind: 'fullRecording' };
  if (sequence.segments.length === 1) {
    const only = sequence.segments[0];
    if (
      only.media === null &&
      Math.abs(only.sourceStart) < 1e-6 &&
      Math.abs(only.playbackRate - 1) < 1e-6 &&
      Math.abs(only.sourceDuration - fullDuration) < 1e-3
    ) {
      return { kind: 'fullRecording' };
    }
  }
  return sequence;
}

/** Inserts an external video as a new segment after `outputTime`. */
export function insertMediaSegment(
  sequence: SourceSequence,
  outputTime: number,
  media: InsertedMedia,
  fullDuration: number,
): SourceSequence {
  const base =
    sequence.kind === 'fullRecording'
      ? { kind: 'edited' as const, segments: materializeFullRecording(fullDuration) }
      : sequence;
  const placement = segmentAtOutputTime(base, outputTime);
  const insertIndex = placement ? placement.index + 1 : base.segments.length;
  const segment: RecordingSegment = {
    id: newID(),
    sourceStart: 0,
    sourceDuration: media.fileDuration,
    playbackRate: 1,
    media,
    sourceID: null,
    sceneStyle: null,
    crop: null,
  };
  const segments = [...base.segments];
  segments.splice(insertIndex, 0, segment);
  return { kind: 'edited', segments };
}

/** Removes every segment that plays `mediaPath`. */
export function removeMediaSegments(sequence: SourceSequence, mediaPath: string): SourceSequence {
  if (sequence.kind === 'fullRecording') return sequence;
  const segments = sequence.segments.filter((segment) => segment.media?.path !== mediaPath);
  return { kind: 'edited', segments };
}

/** Freeze frame: repeats the frame at `outputTime` for `duration` seconds. */
export function insertFreezeFrame(
  sequence: SourceSequence,
  outputTime: number,
  duration: number,
  fullDuration: number,
): SourceSequence {
  const base =
    sequence.kind === 'fullRecording'
      ? { kind: 'edited' as const, segments: materializeFullRecording(fullDuration) }
      : sequence;
  const placement = segmentAtOutputTime(base, outputTime);
  if (!placement) return base;
  const sourceTime = placement.segment.sourceStart + (outputTime - placement.outputStart) * placement.segment.playbackRate;
  const freeze: RecordingSegment = {
    id: newID(),
    sourceStart: sourceTime,
    sourceDuration: Math.max(duration, 1 / 60),
    playbackRate: 1,
    media: null,
    sourceID: placement.segment.sourceID,
    sceneStyle: placement.segment.sceneStyle,
    crop: placement.segment.crop,
    isFreezeFrame: true,
  };
  const segments = [...base.segments];
  segments.splice(placement.index + 1, 0, freeze);
  return { kind: 'edited', segments };
}

/** Reorders a segment to a new index (drag on the timeline). */
export function moveSegment(sequence: SourceSequence, from: number, to: number): SourceSequence {
  if (sequence.kind === 'fullRecording') return sequence;
  const segments = [...sequence.segments];
  if (from < 0 || from >= segments.length) return sequence;
  const [moved] = segments.splice(from, 1);
  segments.splice(clamp(to, 0, segments.length), 0, moved);
  return { kind: 'edited', segments };
}

/** Applies a per-segment crop override. */
export function setSegmentCrop(
  sequence: SourceSequence,
  segmentID: string,
  crop: RecordingSegment['crop'],
): SourceSequence {
  if (sequence.kind === 'fullRecording') return sequence;
  return {
    kind: 'edited',
    segments: sequence.segments.map((segment) =>
      segment.id === segmentID ? { ...segment, crop } : segment,
    ),
  };
}

/** Total duration of the project's output timeline. */
export function projectDuration(project: RecorderProject, sourceDuration: number): number {
  return totalOutputDuration(project.timeline.sourceSequence, sourceDuration);
}

/** Convenience: the timeline with a normalized sequence. */
export function withSequence(timeline: ProjectTimeline, sequence: SourceSequence): ProjectTimeline {
  return { ...timeline, sourceSequence: sequence };
}
