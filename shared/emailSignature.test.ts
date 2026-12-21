// Copy of the signature generator's src/lib/signature.test.ts (pnedzka/nutri_signatures), for shared/emailSignature.ts.
import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  CERTIFICATES,
  COMPANY_SOCIAL,
  DEFAULT_DISCLAIMER,
  buildSignatureDocument,
  buildSignatureHtml,
  buildSignatureText,
  signatureFileName,
  toHttpUrl,
  type SignatureData,
  type SignatureTemplate,
} from './emailSignature';

// Synthetic person only (the repository is public).
function data(patch: Partial<SignatureData> = {}): SignatureData {
  return {
    fullName: 'Jan Kowalski',
    position: 'Key Account Manager',
    department: 'Sales',
    phone: '+48 81 000 00 00',
    mobile: '+48 500 000 000',
    email: 'j.kowalski@example.com',
    website: 'nutripartners.co',
    linkedin: COMPANY_SOCIAL.linkedin,
    instagram: COMPANY_SOCIAL.instagram,
    facebook: '',
    address: 'Example Street 1, 00-001 Warsaw, Poland',
    photoUrl: 'https://example.com/photo.jpg',
    template: 'modern',
    accent: ACCENT_PRESETS[0].value,
    showLogo: true,
    showDisclaimer: true,
    disclaimer: DEFAULT_DISCLAIMER,
    showEco: false,
    showIcons: true,
    showCerts: true,
    logoUrl: 'https://example.com/logo.png',
    ...patch,
  };
}

const TEMPLATES: SignatureTemplate[] = ['modern', 'minimal', 'banner'];

/** The table that holds the certificate pills: one row, one cell per pill. */
function badgeRow(html: string): string {
  const first = html.indexOf(CERTIFICATES[0].label);
  const start = html.lastIndexOf('<table cellpadding="0" cellspacing="0"><tr><td valign="middle" style="padding:3px 0 3px', first);
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf(CERTIFICATES[CERTIFICATES.length - 1].label, first));
}

describe('certificate badges', () => {
  it.each(TEMPLATES)('sit side by side in one table row (%s)', (template) => {
    const html = buildSignatureHtml(data({ template }));
    const row = badgeRow(html);
    // Every pill is a cell of the same row: no new row and no float between them.
    expect(row).not.toContain('</tr><tr>');
    expect(row).not.toContain('align="left"');
    for (const c of CERTIFICATES) expect(html).toContain(c.label);
  });

  it('keep the label on one line and the icon circle round', () => {
    const html = buildSignatureHtml(data());
    expect(html).toContain('font-weight:bold;white-space:nowrap;');
    expect(html).toMatch(/border-radius:50%;line-height:0;min-width:18px;/);
  });

  it('disappear with the switch', () => {
    const html = buildSignatureHtml(data({ showCerts: false }));
    for (const c of CERTIFICATES) expect(html).not.toContain(c.label);
    expect(buildSignatureText(data({ showCerts: false }))).not.toContain('Certificates:');
  });
});

describe('content', () => {
  it.each(TEMPLATES)('escapes what people type (%s)', (template) => {
    const html = buildSignatureHtml(data({ template, fullName: '<script>alert(1)</script>', position: 'R&D "Lab"' }));
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('R&amp;D &quot;Lab&quot;');
  });

  it.each(TEMPLATES)('shows the photo only when there is a link (%s)', (template) => {
    expect(buildSignatureHtml(data({ template }))).toContain('src="https://example.com/photo.jpg"');
    expect(buildSignatureHtml(data({ template, photoUrl: '' }))).not.toContain('photo.jpg');
  });

  it('keeps every template under the 10,000 characters Gmail and Outlook.com accept', () => {
    for (const template of TEMPLATES) {
      const html = buildSignatureHtml(data({ template, showEco: true }));
      expect(html.length).toBeLessThan(10_000);
    }
  });

  it('turns any link into http(s), never javascript:', () => {
    expect(toHttpUrl('javascript:alert(1)')).toBe('https://alert(1)');
    expect(toHttpUrl('linkedin.com/in/x')).toBe('https://linkedin.com/in/x');
    expect(toHttpUrl('http://example.com')).toBe('http://example.com');
    expect(toHttpUrl('  ')).toBe('');
  });

  it('builds the plain-text version', () => {
    const text = buildSignatureText(data());
    expect(text.split('\n').slice(0, 4)).toEqual(['--', 'Jan Kowalski', 'Key Account Manager | Sales', 'Nutri Partners']);
    expect(text).toContain(`Certificates: ${CERTIFICATES.map((c) => c.label).join(', ')}`);
    expect(text).toContain(DEFAULT_DISCLAIMER);
  });

  it('wraps the signature in a standalone document for Outlook', () => {
    const doc = buildSignatureDocument(data());
    expect(doc.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(doc).toContain('<title>Email signature – Jan Kowalski</title>');
  });

  it('names the file without Polish letters', () => {
    expect(signatureFileName(data({ fullName: 'Łukasz Żółć' }))).toBe('email-signature-nutri-partners-lukasz-zolc.htm');
    expect(signatureFileName(data({ fullName: '' }))).toBe('email-signature-nutri-partners.htm');
  });
});
