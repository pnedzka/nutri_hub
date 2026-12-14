import { describe, expect, it } from 'vitest';
import { cleanCode, mfaProblem, mfaStep, tokenLevel } from './mfa';

const token = (payload: object) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.c2ln`;

describe('mfaStep', () => {
  it('lets an aal2 session through', () => {
    expect(mfaStep('admin', 'aal2', 'aal2')).toBeNull();
    expect(mfaStep('user', 'aal2', 'aal2')).toBeNull();
  });
  it('asks for a code when the account has an authenticator', () => {
    expect(mfaStep('admin', 'aal1', 'aal2')).toBe('verify');
    expect(mfaStep('user', 'aal1', 'aal2')).toBe('verify');
  });
  it('makes administrators set one up, and leaves it optional for users', () => {
    expect(mfaStep('admin', 'aal1', 'aal1')).toBe('enroll');
    expect(mfaStep('user', 'aal1', 'aal1')).toBeNull();
    expect(mfaStep('user', null, null)).toBeNull();
  });
});

describe('mfaProblem', () => {
  it('refuses administrators and people with an authenticator below aal2', () => {
    expect(mfaProblem('admin', 'aal1', false)).toMatch(/must set up/);
    expect(mfaProblem('admin', 'aal1', true)).toMatch(/code/);
    expect(mfaProblem('user', 'aal1', true)).toMatch(/code/);
    expect(mfaProblem('admin', null, false)).not.toBeNull();
  });
  it('accepts aal2, and users without an authenticator', () => {
    expect(mfaProblem('admin', 'aal2', true)).toBeNull();
    expect(mfaProblem('user', 'aal1', false)).toBeNull();
  });
});

describe('tokenLevel', () => {
  it('reads the aal claim of a token', () => {
    expect(tokenLevel(token({ sub: 'x', aal: 'aal2' }))).toBe('aal2');
    expect(tokenLevel(token({ sub: 'x', aal: 'aal1', name: 'Ann' }))).toBe('aal1');
  });
  it('gives null for anything else', () => {
    expect(tokenLevel(token({ sub: 'x' }))).toBeNull();
    expect(tokenLevel('not-a-token')).toBeNull();
    expect(tokenLevel('a.%%%.c')).toBeNull();
  });
});

describe('cleanCode', () => {
  it('accepts six digits, also with spaces', () => {
    expect(cleanCode('123456')).toBe('123456');
    expect(cleanCode(' 123 456 ')).toBe('123456');
  });
  it('refuses anything else', () => {
    expect(cleanCode('12345')).toBeNull();
    expect(cleanCode('12345a')).toBeNull();
    expect(cleanCode('')).toBeNull();
  });
});
