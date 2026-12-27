/**
 * EVENT LABELS THAT FOLLOW THE VISITOR'S CLOCK.
 *
 * The public pages are built ahead of time, so "Upcoming, in 3 days" is true
 * when the build runs and stale by the next morning. The nightly rebuild
 * refreshes it. In between, this reads the event's own times off the page and
 * asks the functions the build asked (`lifecycleOf`, `relativeDay`), so the
 * label, the day count and the Register button are right whenever the page is
 * opened:
 *
 *   during the event   "Happening now"
 *   after it           "Past", and no Register button
 *   before it          "today", "tomorrow", "in N days"
 *
 * It only ever takes Register away; it never adds one the build left out.
 * Which list an event sits in (upcoming or past) changes at the nightly
 * rebuild, not here.
 *
 * The markup: a `[data-event-clock]` element carrying `data-date`,
 * `data-start`, and `data-end` and `data-override` when the event has them.
 * Inside it, any of:
 *
 *   [data-clock-label]     the lifecycle's name; a `.pip` also takes its tone
 *   [data-clock-when]      the relative day; removed once the event is over, and
 *                          on the day itself, when the label already says so
 *   [data-clock-chip]      the home feature's chip: the relative day while the
 *                          event is ahead, the lifecycle's name otherwise
 *   [data-clock-register]  removed once the event is over, or while its door is marked closed
 */
import type { CommunityEvent } from '@/data/types';
import { relativeDay } from '@/lib/datetime';
import {
  isTakingRegistrations,
  labelSaysToday,
  lifecycleLabel,
  lifecycleOf,
  lifecycleTone,
} from '@/lib/status';

for (const root of document.querySelectorAll<HTMLElement>('[data-event-clock]')) {
  const { date, start, end, override } = root.dataset;
  if (!date || !start) continue;

  // The four fields the status functions read, and nothing else of the event.
  const event = {
    date,
    startTime: start,
    endTime: end || undefined,
    statusOverride: override || undefined,
  } as CommunityEvent;
  const lifecycle = lifecycleOf(event);
  const when = relativeDay(date as CommunityEvent['date']);
  const ahead = lifecycle === 'upcoming' || lifecycle === 'today';

  const label = root.querySelector<HTMLElement>('[data-clock-label]');
  if (label) {
    label.textContent = lifecycleLabel(lifecycle);
    if (label.classList.contains('pip')) label.className = `pip pip-${lifecycleTone(lifecycle)}`;
  }

  const day = root.querySelector<HTMLElement>('[data-clock-when]');
  if (day) {
    if (lifecycle === 'past' || labelSaysToday(lifecycle)) day.remove();
    else day.textContent = when;
  }

  const chip = root.querySelector<HTMLElement>('[data-clock-chip]');
  if (chip) {
    chip.textContent = ahead
      ? when.charAt(0).toUpperCase() + when.slice(1)
      : lifecycleLabel(lifecycle);
  }

  if (!isTakingRegistrations(event)) root.querySelector('[data-clock-register]')?.remove();
}
