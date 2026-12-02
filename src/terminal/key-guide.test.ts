import { describe, expect, test } from 'vitest';
import { createKeyGuide } from './key-guide.ts';

const WIDE = 80;

describe('キー操作の案内', () => {
  test.each([
    { expected: '[space] pause   [s] skip   [q] quit   [m] mute', muted: false, paused: false },
    { expected: '[space] resume   [s] skip   [q] quit   [m] mute', muted: false, paused: true },
    { expected: '[space] pause   [s] skip   [q] quit   [m] unmute', muted: true, paused: false },
    { expected: '[space] resume   [s] skip   [q] quit   [m] unmute', muted: true, paused: true },
  ])(
    '標準の書式では一時停止中=$paused、ミュート中=$mutedに応じて次の動作を示す',
    ({ expected, muted, paused }) => {
      expect(createKeyGuide({ muted, paused }, 'full', WIDE)).toBe(expected);
    },
  );

  test.each([
    { expected: '[sp]pause [s]skip [q]quit [m]mute', muted: false, paused: false },
    { expected: '[sp]resume [s]skip [q]quit [m]unmute', muted: true, paused: true },
  ])(
    'コンパクトな書式では一時停止中=$paused、ミュート中=$mutedを短く示す',
    ({ expected, muted, paused }) => {
      expect(createKeyGuide({ muted, paused }, 'compact', WIDE)).toBe(expected);
    },
  );

  test('幅にちょうど収まる場合はミュートの案内を含める', () => {
    expect(createKeyGuide({ muted: false, paused: false }, 'compact', 33)).toBe(
      '[sp]pause [s]skip [q]quit [m]mute',
    );
  });

  test.each([
    { expected: '[space] resume   [s] skip   [q] quit', style: 'full', width: 48 },
    { expected: '[sp]resume [s]skip [q]quit', style: 'compact', width: 35 },
  ] as const)(
    '$style書式が$widthセルに収まらない場合はミュートの案内だけを省く',
    ({ expected, style, width }) => {
      expect(createKeyGuide({ muted: true, paused: true }, style, width)).toBe(expected);
    },
  );

  test('ミュートの案内を省いても収まらない場合は、そのまま返して呼び出し側に省略を任せる', () => {
    expect(createKeyGuide({ muted: false, paused: false }, 'compact', 10)).toBe(
      '[sp]pause [s]skip [q]quit',
    );
  });
});
