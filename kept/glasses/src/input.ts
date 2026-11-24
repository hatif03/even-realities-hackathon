import { OsEventTypeList as E, type EvenHubEvent } from '@evenrealities/even_hub_sdk'

export type Intent =
  | { k: 'exit' }
  | { k: 'closed' }
  | { k: 'click'; index: number }
  | { k: 'scroll'; dir: 'up' | 'down' }
  | { k: 'long' }
  | { k: 'longEnd' }
  | { k: 'menu'; id: number }

// CLICK_EVENT is 0 and protobuf omits zero values, so a tap arrives with `eventType` undefined.
// The default is resolved per envelope (official template rule); an absent envelope is null.
export const typeOf = (e?: { eventType?: E }) => (e ? (e.eventType ?? E.CLICK_EVENT) : null)

// One gesture → one intent (PRD §5.4). Order: double → long press → menu → exit → scroll → click.
export function route(event: EvenHubEvent): (Intent & { source: number }) | null {
  const sys = typeOf(event.sysEvent)
  const txt = typeOf(event.textEvent)
  const lst = typeOf(event.listEvent)
  const source = event.sysEvent?.eventSource ?? 0
  const any = (t: E) => sys === t || txt === t || lst === t
  const out = (i: Intent) => ({ ...i, source })

  if (any(E.DOUBLE_CLICK_EVENT)) return out({ k: 'exit' })
  if (any(E.LONG_PRESS_EVENT)) return out({ k: 'long' })
  if (any(E.LONG_PRESS_RELEASE_EVENT)) return out({ k: 'longEnd' })
  if (event.menuItemClickEvent?.itemID) return out({ k: 'menu', id: event.menuItemClickEvent.itemID })
  if (sys === E.SYSTEM_EXIT_EVENT || sys === E.ABNORMAL_EXIT_EVENT) return out({ k: 'closed' })
  if (txt === E.SCROLL_TOP_EVENT) return out({ k: 'scroll', dir: 'up' })
  if (txt === E.SCROLL_BOTTOM_EVENT) return out({ k: 'scroll', dir: 'down' })
  // Index 0 is a zero value too, so an omitted index is the first row.
  if (lst === E.CLICK_EVENT) return out({ k: 'click', index: event.listEvent?.currentSelectItemIndex ?? 0 })
  if (sys === E.CLICK_EVENT || txt === E.CLICK_EVENT) return out({ k: 'click', index: 0 })
  return null // audio, IMU, foreground enter/exit, list scroll (native)
}
