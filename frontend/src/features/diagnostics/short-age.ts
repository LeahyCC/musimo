import { DAY_MS, HOUR_MS, MINUTE_MS, SECOND_MS } from '../../lib/time'

const SECONDS_PER_MINUTE = MINUTE_MS / SECOND_MS
const MINUTES_PER_HOUR = HOUR_MS / MINUTE_MS
const HOURS_PER_DAY = DAY_MS / HOUR_MS
const DAYS_PER_WEEK = 7

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/**
 * How long ago, in the fewest characters: "NOW", "5M", "2H", "3D", then the date once it is a week
 * old ("OCT 12"). The Listening room's activity column is narrow and set in capitals. A clock that
 * ran backwards reads as now.
 */
export function shortAge(then: Date, now: Date): string {
  const seconds = Math.floor((now.getTime() - then.getTime()) / SECOND_MS)
  if (seconds < SECONDS_PER_MINUTE) return 'NOW'
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE)
  if (minutes < MINUTES_PER_HOUR) return `${minutes}M`
  const hours = Math.floor(minutes / MINUTES_PER_HOUR)
  if (hours < HOURS_PER_DAY) return `${hours}H`
  const days = Math.floor(hours / HOURS_PER_DAY)
  if (days < DAYS_PER_WEEK) return `${days}D`

  return `${MONTHS[then.getMonth()]} ${then.getDate()}`
}
