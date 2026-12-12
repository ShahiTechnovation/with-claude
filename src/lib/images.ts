import type { ImageMetadata } from 'astro';

/**
 * Image registry.
 *
 * Data files reference images by a path relative to `src/assets` (a plain
 * string), so the data layer stays free of build-tool imports and can be
 * unit-tested. This module resolves those strings to real `ImageMetadata`
 * that `<Image>` can optimise.
 */
const modules = import.meta.glob<{ default: ImageMetadata }>(
  '/src/assets/**/*.{jpg,jpeg,png,webp,avif}',
  { eager: true },
);

const registry = new Map<string, ImageMetadata>(
  Object.entries(modules).map(([path, mod]) => [path.replace('/src/assets/', ''), mod.default]),
);

/**
 * Resolve a data-layer image key. Returns undefined for a missing asset, and
 * the caller leaves that picture out: there is no resolver that throws, because
 * one photo the database lists and the bundle lacks must not fail a build.
 */
export function asset(key: string | undefined): ImageMetadata | undefined {
  if (!key) return undefined;
  return registry.get(key);
}

/**
 * The box a gallery picture is drawn in: its own ratio, clamped to [4/3, 2].
 *
 * The gallery used fixed 3:2 and 2:1 boxes, so a 4:3 group photo lost a third
 * of its height to `object-fit: cover`. A picture between the clamps now shows
 * the frame it was shot in; portraits and panoramas keep the deliberate crop
 * at the edges.
 */
export function galleryAspect(width: number, height: number): number {
  return Math.min(2, Math.max(4 / 3, width / height));
}

/**
 * The inline style for one gallery picture.
 *
 * `object-position` is written only for an upright photo, where the 4:3 floor
 * still crops into the headroom; a landscape picture keeps the browser's
 * centre. The ratio is always written, so no fixed CSS box can override it.
 */
export function galleryStyle(
  width: number,
  height: number,
  src: string,
  framing: Readonly<Record<string, string>>,
): string {
  const ratio = galleryAspect(width, height);
  const position = height > width ? `object-position: ${framing[src] ?? '50% 30%'}` : '';
  return `aspect-ratio: ${ratio};${position ? ` ${position}` : ''}`;
}
