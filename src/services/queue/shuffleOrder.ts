import type { RepeatMode } from '@/types/music';

/**
 * Fisher-Yates shuffle returning a new array.
 */
function fisherYatesShuffle(values: number[], rng: () => number = Math.random): number[] {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

/**
 * Builds an identity play order `[0, 1, ..., itemCount - 1]`.
 */
export function buildSequentialOrder(itemCount: number): number[] {
  if (itemCount <= 0) return [];
  return Array.from({ length: itemCount }, (_, i) => i);
}

/**
 * Port of YumaPlayer's `applyCurrentFirstShuffleOrder(itemCount, currentIndex)`.
 * Shuffles all indices and swaps `currentIndex` to position 0 so playback never jumps.
 */
export function applyCurrentFirstShuffleOrder(
  itemCount: number,
  currentIndex: number,
  rng: () => number = Math.random
): number[] {
  if (itemCount <= 0) return [];
  if (itemCount === 1) return [0];

  const safeCurrentIndex = Math.max(0, Math.min(currentIndex, itemCount - 1));
  const shuffled = fisherYatesShuffle(buildSequentialOrder(itemCount), rng);
  const currentPos = shuffled.indexOf(safeCurrentIndex);
  if (currentPos >= 0) {
    shuffled[currentPos] = shuffled[0];
  }
  shuffled[0] = safeCurrentIndex;
  return shuffled;
}

/**
 * Port of YumaPlayer's `buildPlayNextShuffleOrder(...)`.
 * Preserves already-played history before `currentIndex`, keeps `currentIndex`
 * in place, places the newly inserted tracks `[insertionIndex .. insertionIndex + insertionCount)`
 * IMMEDIATELY next, and shifts all existing indices >= `insertionIndex` by `insertionCount`.
 */
export function buildPlayNextShuffleOrder(
  playOrder: readonly number[],
  currentIndex: number,
  insertionIndex: number,
  insertionCount: number
): number[] {
  if (insertionCount <= 0) return playOrder.slice();
  if (playOrder.length === 0) {
    return buildSequentialOrder(insertionCount);
  }

  const adjust = (index: number): number =>
    index >= insertionIndex ? index + insertionCount : index;

  const currentPos = playOrder.indexOf(currentIndex);
  const inserted = Array.from({ length: insertionCount }, (_, offset) => insertionIndex + offset);

  if (currentPos < 0) {
    return [...inserted, ...playOrder.map(adjust)];
  }

  const previous = playOrder.slice(0, currentPos).map(adjust);
  const adjustedCurrent = adjust(currentIndex);
  const next = playOrder.slice(currentPos + 1).map(adjust);

  return [...previous, adjustedCurrent, ...inserted, ...next];
}

/**
 * Port of YumaPlayer's `buildAppendShuffleOrder(...)`.
 * Preserves the already-played prefix (up to and including `currentIndex`) and
 * Fisher-Yates merges newly appended tracks `[existingCount .. existingCount + addedCount)`
 * into the unplayed tail.
 */
export function buildAppendShuffleOrder(
  playOrder: readonly number[],
  existingCount: number,
  addedCount: number,
  currentIndex: number = -1,
  rng: () => number = Math.random
): number[] {
  if (addedCount <= 0) return playOrder.slice();
  if (existingCount <= 0 || playOrder.length === 0) {
    return fisherYatesShuffle(buildSequentialOrder(existingCount + addedCount), rng);
  }

  const currentPos = currentIndex >= 0 ? playOrder.indexOf(currentIndex) : -1;
  const preservedCount = currentPos >= 0 ? currentPos + 1 : 0;

  const preserved = playOrder.slice(0, preservedCount);
  const unplayed = playOrder.slice(preservedCount);
  const added = Array.from({ length: addedCount }, (_, i) => existingCount + i);

  const shuffledTail = fisherYatesShuffle([...unplayed, ...added], rng);
  return [...preserved, ...shuffledTail];
}

/**
 * Port of YumaPlayer's `buildPrependShuffleOrder(...)`.
 * Shifts existing indices by `prependedCount` and merges `[0 .. prependedCount)`
 * into the unplayed tail.
 */
export function buildPrependShuffleOrder(
  playOrder: readonly number[],
  prependedCount: number,
  currentIndex: number = -1,
  rng: () => number = Math.random
): number[] {
  if (prependedCount <= 0) return playOrder.slice();
  if (playOrder.length === 0) {
    return fisherYatesShuffle(buildSequentialOrder(prependedCount), rng);
  }

  const currentPos = currentIndex >= 0 ? playOrder.indexOf(currentIndex) : -1;
  const preservedCount = currentPos >= 0 ? currentPos + 1 : 0;

  const preserved = playOrder.slice(0, preservedCount).map((idx) => idx + prependedCount);
  const unplayed = playOrder.slice(preservedCount).map((idx) => idx + prependedCount);
  const prepended = Array.from({ length: prependedCount }, (_, i) => i);

  const shuffledTail = fisherYatesShuffle([...unplayed, ...prepended], rng);
  return [...preserved, ...shuffledTail];
}

/**
 * Port of YumaPlayer's `buildMovedShuffleOrder(playOrder, fromIndex, toIndex)`.
 * Moves the item inside `playOrder` from `fromIndex` to `toIndex`.
 */
export function buildMovedShuffleOrder(
  playOrder: readonly number[],
  fromIndex: number,
  toIndex: number
): number[] {
  if (fromIndex === toIndex || playOrder.length === 0) {
    return playOrder.slice();
  }

  const next = playOrder.slice();
  const fromPos = next.indexOf(fromIndex);
  const toPos = next.indexOf(toIndex);
  if (fromPos < 0 || toPos < 0) return next;

  const [moved] = next.splice(fromPos, 1);
  next.splice(toPos, 0, moved);
  return next;
}

/**
 * Adjusts `playOrder` after an item at `removedIndex` has been removed from the queue array.
 */
export function buildRemovedShuffleOrder(
  playOrder: readonly number[],
  removedIndex: number
): number[] {
  const next: number[] = [];
  for (const idx of playOrder) {
    if (idx === removedIndex) continue;
    next.push(idx > removedIndex ? idx - 1 : idx);
  }
  return next;
}

/**
 * Port of YumaPlayer's `songsLeftInPlayOrder(playOrder, currentIndex, limit)`.
 * Counts how many tracks remain including the current track, capped at `limit`.
 */
export function songsLeftInPlayOrder(
  playOrder: readonly number[],
  currentIndex: number,
  limit: number = Number.POSITIVE_INFINITY
): number {
  if (playOrder.length === 0 || currentIndex < 0) return 0;
  const pos = playOrder.indexOf(currentIndex);
  if (pos < 0) return 0;
  const remaining = playOrder.length - pos;
  return Math.min(remaining, Math.max(0, limit));
}

function stepOrderIndex(
  playOrder: readonly number[],
  currentItemIndex: number,
  repeatMode: RepeatMode,
  direction: 1 | -1
): number {
  if (playOrder.length === 0) return -1;
  const pos = playOrder.indexOf(currentItemIndex);
  if (pos < 0) {
    return direction === 1 ? playOrder[0] : playOrder[playOrder.length - 1];
  }
  const nextPos = pos + direction;
  if (nextPos >= 0 && nextPos < playOrder.length) {
    return playOrder[nextPos];
  }
  if (repeatMode === 'all') {
    return direction === 1 ? playOrder[0] : playOrder[playOrder.length - 1];
  }
  return -1;
}

export interface FindPlayableIndexParams {
  playOrder: readonly number[];
  startIndex: number;
  itemCount: number;
  repeatMode: RepeatMode;
  getItemIdAt: (index: number) => string | null | undefined;
  isDisliked: (id: string) => boolean;
  isSkippedAt?: (index: number) => boolean;
}

function findNonDislikedIndex(
  params: FindPlayableIndexParams,
  direction: 1 | -1
): number | null {
  const {
    playOrder,
    startIndex,
    itemCount,
    repeatMode,
    getItemIdAt,
    isDisliked,
    isSkippedAt,
  } = params;

  if (itemCount <= 0 || playOrder.length === 0) return null;

  // Treat REPEAT_MODE_ONE as OFF when manually skipping past a disliked track.
  const effectiveRepeat: RepeatMode = repeatMode === 'one' ? 'off' : repeatMode;

  let candidate =
    startIndex >= 0 && startIndex < itemCount
      ? stepOrderIndex(playOrder, startIndex, effectiveRepeat, direction)
      : direction === 1
        ? playOrder[0]
        : playOrder[playOrder.length - 1];

  const visited = new Set<number>();
  if (startIndex >= 0 && startIndex < itemCount) {
    visited.add(startIndex);
  }

  let steps = 0;
  while (
    candidate >= 0 &&
    candidate < itemCount &&
    steps < itemCount &&
    !visited.has(candidate)
  ) {
    visited.add(candidate);
    const id = getItemIdAt(candidate);
    const skipped = isSkippedAt ? isSkippedAt(candidate) : false;
    if (id != null && !isDisliked(id) && !skipped) {
      return candidate;
    }
    candidate = stepOrderIndex(playOrder, candidate, effectiveRepeat, direction);
    steps += 1;
  }

  return null;
}

/**
 * Port of YumaPlayer's `findNextNonDislikedIndex`.
 */
export function findNextNonDislikedIndex(params: FindPlayableIndexParams): number | null {
  return findNonDislikedIndex(params, 1);
}

/**
 * Port of YumaPlayer's `findPreviousNonDislikedIndex`.
 */
export function findPreviousNonDislikedIndex(params: FindPlayableIndexParams): number | null {
  return findNonDislikedIndex(params, -1);
}
