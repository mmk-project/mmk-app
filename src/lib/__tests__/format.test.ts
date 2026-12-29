import { afterEach, describe, expect, it } from 'vitest'
import { compact, countdown, decimal, dur, fmt, pct, rate, units } from '@/lib/format'

afterEach(() => {
  units.value = 'cjk'
})

describe('format', () => {
  it('groups digits', () => {
    expect(fmt(1234567.4)).toBe('1,234,567')
  })

  it('shortens large numbers with 萬 and 億', () => {
    expect(compact(9999)).toBe('9,999')
    expect(compact(12345)).toBe('1.2萬')
    expect(compact(1234567)).toBe('123萬')
    expect(compact(2.5e8)).toBe('2.50億')
  })

  it('shortens large numbers with K, M and B', () => {
    units.value = 'en'
    expect(compact(9999)).toBe('9,999')
    expect(compact(12345)).toBe('12.3K')
    expect(compact(1.5e6)).toBe('1.50M')
    expect(compact(3e9)).toBe('3.00B')
  })

  it('keeps rates whole below a million', () => {
    expect(rate(999999)).toBe('999,999')
    expect(rate(1.5e6)).toBe('150.0萬')
    expect(rate(2e7)).toBe('2000萬')
    units.value = 'en'
    expect(rate(999999)).toBe('999,999')
    expect(rate(1.5e6)).toBe('1.50M')
  })

  it.each([
    [-1, '00'],
    [0, '00'],
    [0.1, '01'],
    [9, '09'],
    [59, '59'],
    [59.1, '01:00'],
    [69, '01:09'],
    [3599, '59:59'],
    [3600, '01:00:00'],
    [3609, '01:00:09'],
    [86_401, '24:00:01'],
  ] as const)('omits leading zero units for target effects at %s seconds', (seconds, expected) => {
    expect(countdown(seconds, 'compact')).toBe(expected)
  })

  it.each([
    [-1, '00:00:00'],
    [0, '00:00:00'],
    [0.1, '00:00:01'],
    [59.2, '00:01:00'],
    [3600, '01:00:00'],
    [39_232.7, '10:53:53'],
    [86_399, '23:59:59'],
    [86_400, '01:00:00:00'],
    [2 * 86_400 + 11_045, '02:03:04:05'],
    [100 * 86_400, '100:00:00:00'],
  ] as const)('formats %s seconds remaining', (seconds, expected) => {
    expect(countdown(seconds)).toBe(expected)
  })

  it('writes durations and shares', () => {
    expect(decimal(1.005)).toBe('1.01')
    expect(decimal(4.7367)).toBe('4.74')
    expect(decimal(0.2)).toBe('0.2')
    expect(dur(59.97)).toBe('1:00')
    expect(dur(65.37)).toBe('1:05')
    expect(dur(125.4)).toBe('2:05')
    expect(dur(-3)).toBe('0:00')
    expect(pct(0.1234)).toBe('12.3%')
  })
})
