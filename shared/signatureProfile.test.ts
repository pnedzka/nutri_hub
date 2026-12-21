import { describe, expect, it } from 'vitest';
import { buildSignature, choicesToKeep, cleanSignatureChoices, signatureData, SignatureError, type SignaturePerson } from './signatureProfile';

const person: SignaturePerson = {
  name: 'Anna Example',
  email: 'A.Example@nutripartners.co',
  jobTitle: 'HR Specialist',
  department: 'Administration',
  phone: null,
  mobile: '+48 600 000 000',
  linkedin: null,
  officeAddress: 'Sample Street 2, Rzeszów, Poland',
  photoUrl: 'https://example.com/p.jpg',
};

describe('the signature of an account', () => {
  it('comes from the profile, with the generator defaults', () => {
    const data = signatureData(person);
    expect(data).toMatchObject({ fullName: 'Anna Example', position: 'HR Specialist', mobile: '+48 600 000 000', email: 'a.example@nutripartners.co', template: 'modern', showCerts: true });
    expect(data.linkedin).toContain('linkedin.com/company');
    expect(data.photoUrl).toBe('https://example.com/p.jpg');
  });
  it('takes the corrections and switches over the profile', () => {
    const data = signatureData(person, { position: 'Recruiter', mobile: '', template: 'banner', showPhoto: false, showCerts: false });
    expect(data).toMatchObject({ position: 'Recruiter', mobile: '', template: 'banner', photoUrl: '', showCerts: false });
  });
  it('builds HTML from the generator and a plain-text part', () => {
    const { html, text } = buildSignature({ ...person, name: 'Anna <b>' });
    expect(html).toContain('Anna &lt;b&gt;');
    expect(html).toContain('https://nutri-signatures.vercel.app/logo.png');
    expect(text.startsWith('--\nAnna <b>\nHR Specialist | Administration')).toBe(true);
  });
  it('accepts only known values', () => {
    expect(cleanSignatureChoices({ position: ' Lead ', accent: '#a50029', unknown: 1, showIcons: false })).toEqual({ position: 'Lead', accent: '#A50029', showIcons: false });
    expect(cleanSignatureChoices(null)).toEqual({});
    expect(() => cleanSignatureChoices({ template: 'fancy' })).toThrow(SignatureError);
    expect(() => cleanSignatureChoices({ accent: 'red' })).toThrow(SignatureError);
    expect(() => cleanSignatureChoices({ showLogo: 'yes' })).toThrow(SignatureError);
    expect(() => cleanSignatureChoices({ address: 'x'.repeat(201) })).toThrow(SignatureError);
  });
  it('keeps only what differs from the profile', () => {
    expect(choicesToKeep(person, { position: 'HR Specialist', mobile: '', template: 'minimal' })).toEqual({ mobile: '', template: 'minimal' });
  });
});
