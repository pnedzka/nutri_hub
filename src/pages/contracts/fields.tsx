import { useState } from 'react';
import { COUNTRIES } from '../../../shared/contractsApi.ts';
import { Select } from '../../components/Field';
import { Input } from '../../components/Input';

const numberValue = (n: number) => (Number.isFinite(n) ? String(n) : '');
const toNumber = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.').replace(/\s+/g, '')));
const sameNumber = (a: number, b: number) => a === b || (Number.isNaN(a) && Number.isNaN(b));

/**
 * A number field that keeps what the person types ("12," or "0,5") while the form holds the parsed number, so a
 * decimal comma or point is not lost halfway through typing. A new value from outside (a draft, a reset) replaces the text.
 */
export function NumberInput({ value, onValue, ...props }: Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange'> & { value: number; onValue: (n: number) => void }) {
  const [field, setField] = useState({ text: numberValue(value), value });
  let text = field.text;
  if (!sameNumber(field.value, value)) {
    text = numberValue(value);
    setField({ text, value });
  }
  return (
    <Input
      {...props}
      value={text}
      onChange={(e) => {
        const next = toNumber(e.target.value);
        setField({ text: e.target.value, value: next });
        onValue(next);
      }}
    />
  );
}

export function CountrySelect({ id, label, value, onChange, error }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <div>
      <Select id={id} label={label} value={value} onChange={(e) => onChange(e.target.value)} className="text-base sm:text-sm">
        <option value="">Choose…</option>
        {COUNTRIES.map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </Select>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}

