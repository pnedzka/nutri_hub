import { describe, expect, it } from 'vitest';
import { fillTemplate, mailHtml, missingBeforeSending, unfilledFields } from './recruitment';
import {
  averageScore,
  cleanAnswer,
  isInviteToken,
  cleanInterview,
  cleanScore,
  conflictText,
  interviewChanges,
  interviewDays,
  interviewFacts,
  interviewForm,
  interviewTitle,
  nextInterview,
  officePlace,
  overlaps,
} from './recruitmentInterviews';

const NOW = new Date('2026-12-14T08:00:00Z');
const PERSON = '00000000-0000-4000-8000-00000000a001';
const OFFICE = '00000000-0000-4000-8000-00000000b001';

describe('cleanInterview', () => {
  it('turns the Polish time into UTC and adds the length', () => {
    const i = cleanInterview({ date: '2026-12-17', time: '10:00', duration: 60, mode: 'online', meetingUrl: ' https://meet.google.com/abc ', people: [PERSON, PERSON] }, NOW);
    expect(i).toEqual({ startsAt: '2026-12-17T09:00:00.000Z', endsAt: '2026-12-17T10:00:00.000Z', mode: 'online', officeId: null, meetingUrl: 'https://meet.google.com/abc', people: [PERSON] });
  });
  it('uses summer time in summer', () => {
    expect(cleanInterview({ date: '2027-06-10', time: '10:00', duration: 30, mode: 'onsite', officeId: OFFICE, people: [PERSON] }, NOW).startsAt).toBe('2027-06-10T08:00:00.000Z');
  });
  it('asks for the office on site, a safe link online, people and a time in the future', () => {
    const base = { date: '2026-12-17', time: '10:00', duration: 60, people: [PERSON] };
    expect(() => cleanInterview({ ...base, mode: 'onsite' }, NOW)).toThrow('Choose the office.');
    expect(() => cleanInterview({ ...base, mode: 'online', meetingUrl: 'http://x.test' }, NOW)).toThrow(/https/);
    expect(() => cleanInterview({ ...base, mode: 'online', people: [] }, NOW)).toThrow('Choose who takes part in the interview.');
    expect(() => cleanInterview({ ...base, mode: 'online', date: '2026-12-01' }, NOW)).toThrow('The interview cannot start in the past.');
    // An interview that has begun can still be changed (people, link) while its time stays.
    expect(cleanInterview({ ...base, mode: 'online', date: '2026-12-01', time: '10:00' }, NOW, '2026-12-01T09:00:00.000Z').startsAt).toBe('2026-12-01T09:00:00.000Z');
    expect(() => cleanInterview({ ...base, mode: 'online', date: '2026-12-01', time: '11:00' }, NOW, '2026-12-01T09:00:00.000Z')).toThrow('The interview cannot start in the past.');
    expect(() => cleanInterview({ ...base, mode: 'online', duration: 5 }, NOW)).toThrow(/15 minutes/);
    expect(() => cleanInterview({ ...base, mode: 'phone' }, NOW)).toThrow('Choose online or on site.');
  });
});

describe('rules', () => {
  it('a range ending when another starts is not a clash', () => {
    expect(overlaps('2026-12-17T09:00:00Z', '2026-12-17T10:00:00Z', '2026-12-17T10:00:00Z', '2026-12-17T11:00:00Z')).toBe(false);
    expect(overlaps('2026-12-17T09:00:00Z', '2026-12-17T10:00:00Z', '2026-12-17T09:30:00Z', '2026-12-17T11:00:00Z')).toBe(true);
  });
  it('knows the days of an interview in Polish time', () => {
    expect(interviewDays('2026-12-17T23:30:00Z', '2026-12-18T00:30:00Z')).toEqual({ first: '2026-12-18', last: '2026-12-18' });
  });
  it('fills the template fields with the date, time and place', () => {
    const facts = interviewFacts({ startsAt: '2026-12-17T09:00:00Z', endsAt: '2026-12-17T10:00:00Z', mode: 'onsite', place: officePlace({ name: 'Lublin', address: 'Example Street 1, Lublin' }), meetingUrl: null });
    expect(facts).toEqual({ date: '17.12.2026', time: '10:00–11:00', place: 'Nutri Partners, Example Street 1, Lublin' });
    expect(interviewFacts({ startsAt: '2026-12-17T09:00:00Z', endsAt: '2026-12-17T10:00:00Z', mode: 'online', place: null, meetingUrl: 'https://meet.test/x' }).place).toBe('online: https://meet.test/x');
    const text = fillTemplate('Hi {first_name}, {interview_date} {interview_time} at {interview_place}', { fullName: 'Jan Test', position: null, sender: 'Rita', interview: facts });
    expect(text).toBe('Hi Jan, 17.12.2026 10:00–11:00 at Nutri Partners, Example Street 1, Lublin');
    expect(unfilledFields(fillTemplate('{interview_date}', { fullName: null, position: null, sender: 'R' }))).toEqual(['{interview_date}']);
  });
  it('picks the next interview that is not over or cancelled', () => {
    const list = [
      { id: 'a', status: 'scheduled' as const, startsAt: '2026-12-10T09:00:00Z', endsAt: '2026-12-10T10:00:00Z' },
      { id: 'b', status: 'cancelled' as const, startsAt: '2026-12-15T09:00:00Z', endsAt: '2026-12-15T10:00:00Z' },
      { id: 'c', status: 'scheduled' as const, startsAt: '2026-12-20T09:00:00Z', endsAt: '2026-12-20T10:00:00Z' },
    ];
    expect(nextInterview(list, NOW)?.id).toBe('c');
  });
  it('shows only the first name and the initial in the calendar', () => {
    expect(interviewTitle('Jan Maria Testowy')).toBe('Rozmowa rekrutacyjna: Jan T.');
    expect(interviewTitle(null)).toBe('Rozmowa rekrutacyjna');
  });
  it('rates 1–5 and averages the ratings', () => {
    expect(cleanScore({ rating: 4, note: ' good ' })).toEqual({ rating: 4, note: 'good' });
    expect(() => cleanScore({ rating: 6 })).toThrow(/1 to 5/);
    expect(averageScore([{ rating: 4 }, { rating: 5 }, { rating: null }])).toBe(4.5);
    expect(averageScore([{ rating: null }])).toBeNull();
  });
  it('tells what changed and fills the form again', () => {
    const before = { startsAt: '2026-12-17T09:00:00Z', endsAt: '2026-12-17T10:00:00Z', mode: 'online' as const, officeId: null, meetingUrl: null };
    expect(interviewChanges(before, { ...before })).toEqual([]);
    expect(interviewChanges(before, { ...before, mode: 'onsite', officeId: OFFICE, startsAt: '2026-12-17T10:00:00Z' })).toEqual(['when', 'where']);
    expect(interviewForm({ ...before, officeId: null, people: [{ id: PERSON }] as never })).toEqual({ date: '2026-12-17', time: '10:00', duration: 60, mode: 'online', officeId: '', meetingUrl: '', people: [PERSON] });
  });
  it('describes a clash', () => {
    expect(conflictText({ userId: PERSON, name: 'Anna', kind: 'event', title: 'Board', start: '2026-12-17T09:00:00Z', end: '2026-12-17T10:00:00Z', allDay: false })).toBe('Anna: Board, 10:00–11:00');
    expect(conflictText({ userId: null, name: null, kind: 'company', title: 'Christmas party', start: '', end: '', allDay: true })).toBe('Everyone: Christmas party, all day');
  });
});

describe('the candidate confirms the interview (stage 3b)', () => {

  it('accepts only the two answers and a short note', () => {
    expect(cleanAnswer({ answer: 'confirmed' })).toEqual({ answer: 'confirmed', note: null });
    expect(cleanAnswer({ answer: 'reschedule', note: '  Monday after 14:00  ' })).toEqual({ answer: 'reschedule', note: 'Monday after 14:00' });
    expect(() => cleanAnswer({ answer: 'maybe' })).toThrow('Choose an answer.');
    expect(() => cleanAnswer({ answer: 'reschedule', note: 'x'.repeat(1001) })).toThrow('1000');
  });

  it('knows a token by its shape', () => {
    expect(isInviteToken('a'.repeat(64))).toBe(true);
    expect(isInviteToken('A'.repeat(64))).toBe(false);
    expect(isInviteToken('a'.repeat(63))).toBe(false);
    expect(isInviteToken(null)).toBe(false);
  });

  it('fills the link and lets the server add it', () => {
    const facts = { fullName: 'Jan Test', position: null, sender: 'Rita', interview: { date: '15.12.2026', time: '10:00–11:00', place: 'online', link: 'https://example.com/interview/abc' } };
    expect(fillTemplate('Confirm here:\n{interview_confirm_link}', facts)).toBe('Confirm here:\nhttps://example.com/interview/abc');
    expect(unfilledFields('{interview_confirm_link} {interview_date}')).toEqual(['{interview_confirm_link}', '{interview_date}']);
    expect(missingBeforeSending('{interview_confirm_link} {interview_date}')).toEqual(['{interview_date}']);
  });

  it('turns links into buttons in the e-mail', () => {
    const html = mailHtml('Confirm here: https://example.com/interview/abc.', 'https://example.com/logo.png');
    expect(html).toContain('<a href="https://example.com/interview/abc" style="color:#cc1f1f;font-weight:bold">https://example.com/interview/abc</a>.');
  });
});
