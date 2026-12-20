import { describe, expect, test } from 'bun:test';
import { dedupeCssText, splitCssStatements } from './dedupeCss';

describe('dedupeCss', () => {
  test('splits nested @media/@supports rules and respects strings and comments', () => {
    const css = [
      '@charset "UTF-8";',
      '/* comment with ; and { } */',
      '._a_1a2b3_1{content:"a;b{c}";color:red}',
      '@media (hover:hover){._a_1a2b3_1:hover{opacity:.8}}',
      '@supports (anchor-name:--a){._b_4c5d6_2{inset:auto}}',
    ].join('');

    expect(splitCssStatements(css)).toEqual([
      '@charset "UTF-8";',
      '/* comment with ; and { } */._a_1a2b3_1{content:"a;b{c}";color:red}',
      '@media (hover:hover){._a_1a2b3_1:hover{opacity:.8}}',
      '@supports (anchor-name:--a){._b_4c5d6_2{inset:auto}}',
    ]);
  });

  test('deduplicates repeated module-scoped rules by keeping the last occurrence and preserving global rules', () => {
    const css = [
      ':root{--x:1}',
      '._btn_3c5cd_1{padding:4px}',
      '._owner_9f8e7_2{padding:8px}',
      '._btn_3c5cd_1{padding:4px}',
      '@media (hover:hover){._btn_3c5cd_1:hover{opacity:.9}}',
      '@media (hover:hover){._btn_3c5cd_1:hover{opacity:.9}}',
      ':root{--x:1}',
    ].join('');

    expect(dedupeCssText(css)).toBe([
      ':root{--x:1}',
      '._owner_9f8e7_2{padding:8px}',
      '._btn_3c5cd_1{padding:4px}',
      '@media (hover:hover){._btn_3c5cd_1:hover{opacity:.9}}',
      ':root{--x:1}',
    ].join(''));
  });

  test('preserves responsive @media override order when an earlier composes copy hoists @media before the base rule', () => {
    const css = [
      '@media (width<768px){._header_fesp6_11{padding-left:46px}}',
      '._header_fesp6_11{padding:8px 0}',
      '@media (width<768px){._header_fesp6_11{padding-left:46px}}',
    ].join('');

    expect(dedupeCssText(css)).toBe([
      '._header_fesp6_11{padding:8px 0}',
      '@media (width<768px){._header_fesp6_11{padding-left:46px}}',
    ].join(''));
  });
});
